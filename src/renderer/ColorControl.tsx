import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { pickerPalette, type ColorControlKind } from '../core/palette';
import type { Mode } from '../core/scene';

const hotkeys = 'qwertasdfgzxcvb';
const kinds = { stroke: 'Stroke', background: 'Background', canvas: 'Canvas background' } as const;
type EyeDropper = new () => { open(): Promise<{ sRGBHex: string }> };

function cleanHex(input: string) {
  const hex = input.trim().replace(/^#/, '').toLowerCase();
  if (/^[a-f0-9]{3}$/.test(hex)) return '#' + [...hex].map(character => character.repeat(2)).join('');
  if (/^[a-f0-9]{6}$/.test(hex)) return '#' + hex;
  return null;
}

function swatchStyle(color?: string): CSSProperties {
  return { '--swatch-color': color } as CSSProperties;
}

function swatchKind(color?: string) {
  return color === 'transparent' ? ' is-transparent' : color ? '' : ' is-mixed';
}

function lightColor(color: string) {
  const hex = cleanHex(color);
  if (!hex) return true;
  const [red, green, blue] = [1, 3, 5].map(index => Number.parseInt(hex.slice(index, index + 2), 16));
  return red * .299 + green * .587 + blue * .114 > 148;
}

async function sampleColor(target: SVGSVGElement, clientX: number, clientY: number) {
  const rect = target.getBoundingClientRect();
  const svg = target.cloneNode(true) as SVGSVGElement;
  svg.removeAttribute('class');
  svg.removeAttribute('style');
  svg.setAttribute('width', String(rect.width));
  svg.setAttribute('height', String(rect.height));
  svg.querySelectorAll('.selection-outline, .selection-marquee, .transform-handle').forEach(element => element.remove());
  const text = new XMLSerializer().serializeToString(svg);
  const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.fillStyle = getComputedStyle(target).backgroundColor;
    context.fillRect(0, 0, 1, 1);
    context.drawImage(image, rect.left - clientX, rect.top - clientY);
    const rgba = context.getImageData(0, 0, 1, 1).data;
    return '#' + [rgba[0], rgba[1], rgba[2]].map(channel => channel.toString(16).padStart(2, '0')).join('');
  } finally {
    URL.revokeObjectURL(url);
  }
}

type Props = {
  control: ColorControlKind;
  mode: Mode;
  color?: string;
  custom?: string[];
  onChange: (color: string) => void;
};

export function ColorControl({ control, mode, color, custom, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const label = kinds[control];
  const { quick } = pickerPalette(mode, control);

  function close(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) trigger.current?.focus({ preventScroll: true });
  }

  return <section className="style-control">
    <div className="style-label">{label}</div>
    <div className="quick-colors" role="group" aria-label={label + ' quick colors'}>
      {quick.map(quickColor => <button
        type="button" className={'color-swatch' + swatchKind(quickColor)} key={quickColor}
        aria-label={label + ' ' + quickColor} aria-pressed={color === quickColor}
        title={quickColor} style={swatchStyle(quickColor)}
        onClick={() => onChange(quickColor)}
      />)}
    </div>
    <span className="swatch-divider" aria-hidden="true" />
    <button type="button" ref={trigger} className={'color-swatch active-swatch' + swatchKind(color)}
      data-color={color ?? 'mixed'} aria-label={label} title={color ? 'Show ' + label.toLowerCase() + ' color picker' : 'Mixed colors'}
      aria-haspopup="dialog" aria-expanded={open} style={swatchStyle(color)} onClick={() => open ? close(true) : setOpen(true)}
    />
    {open && <ColorPopover control={control} mode={mode} color={color} custom={custom} onChange={onChange} trigger={trigger} close={close} />}
  </section>;
}

function ColorPopover({ control, mode, color, custom = [], onChange, trigger, close }: Props & {
  trigger: RefObject<HTMLButtonElement | null>;
  close: (returnFocus: boolean) => void;
}) {
  const popup = useRef<HTMLDivElement>(null);
  const { families, shade: defaultShade } = pickerPalette(mode, control);
  const normalized = color?.toLowerCase();
  const exactFamily = families.findIndex(family => family.colors.length === 1 && family.colors[0] === normalized);
  const familyIndex = exactFamily >= 0 ? exactFamily : families.findIndex(family => !!normalized && family.colors.includes(normalized));
  const family = families[familyIndex];
  const currentShade = family?.colors.length > 1 && normalized ? family.colors.indexOf(normalized) : -1;
  const rememberedShade = useRef(defaultShade);
  const changed = useRef(onChange);
  changed.current = onChange;
  const [hex, setHex] = useState(normalized?.replace(/^#/, '') ?? '');
  const [badHex, setBadHex] = useState(false);
  const [sampling, setSampling] = useState(false);
  const [sampleError, setSampleError] = useState('');
  const label = kinds[control];

  useEffect(() => {
    if (currentShade >= 0) rememberedShade.current = currentShade;
    setHex(normalized?.startsWith('#') ? normalized.slice(1) : '');
    setBadHex(false);
  }, [normalized, currentShade]);

  useEffect(() => {
    const frame = popup.current;
    const button = trigger.current;
    if (!frame || !button) return;
    function position() {
      if (!frame || !button) return;
      const anchor = button.getBoundingClientRect();
      const panel = button.closest('.inspector')?.getBoundingClientRect() ?? anchor;
      const left = panel.right + 16;
      frame.style.left = Math.max(8, Math.min(left, window.innerWidth - frame.offsetWidth - 8)) + 'px';
      frame.style.top = Math.max(8, Math.min(anchor.top - 14, window.innerHeight - frame.offsetHeight - 8)) + 'px';
    }
    function outside(event: PointerEvent) {
      if (!(event.target instanceof Node) || frame?.contains(event.target) || button?.contains(event.target)) return;
      if (event.target instanceof Element && event.target.closest('.is-sampling-color')) return;
      close(false);
    }
    const resizeObserver = new ResizeObserver(position);
    resizeObserver.observe(frame);
    position();
    frame.querySelector<HTMLElement>('[aria-pressed=true], input')?.focus({ preventScroll: true });
    if (!frame.contains(document.activeElement)) frame.focus({ preventScroll: true });
    window.addEventListener('pointerdown', outside);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      resizeObserver.disconnect();
      window.removeEventListener('pointerdown', outside);
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [trigger]);

  useEffect(() => {
    if (!sampling) return;
    const canvas = document.querySelector<SVGSVGElement>('.drawing-canvas');
    if (!canvas) return;
    canvas.classList.add('is-sampling-color');
    function choose(event: PointerEvent) {
      if (!canvas || !(event.target instanceof Node) || !canvas.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      setSampling(false);
      void sampleColor(canvas, event.clientX, event.clientY).then(value => {
        if (value) changed.current(value);
        close(true);
      }).catch(() => setSampleError('Could not sample that color.'));
    }
    function escape(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setSampling(false);
    }
    document.addEventListener('pointerdown', choose, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      canvas.classList.remove('is-sampling-color');
      document.removeEventListener('pointerdown', choose, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [sampling]);

  async function eyedropper() {
    setSampleError('');
    const Picker = (window as Window & { EyeDropper?: EyeDropper }).EyeDropper;
    if (!Picker) {
      setSampling(true);
      return;
    }
    try {
      const result = await new Picker().open();
      chooseColor(result.sRGBHex);
      close(true);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setSampling(true);
    }
  }

  function chooseColor(value: string) {
    setHex(value.startsWith('#') ? value.slice(1) : '');
    setBadHex(false);
    onChange(value);
  }

  function chooseFamily(index: number) {
    const next = families[index];
    const shade = currentShade >= 0 ? currentShade : rememberedShade.current;
    if (!next) return;
    chooseColor(next.colors[next.colors.length > 1 ? shade : 0]);
    popup.current?.querySelector<HTMLButtonElement>('[data-color-family="' + next.id + '"]')?.focus({ preventScroll: true });
  }

  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key === 'Tab') {
      const sections = Array.from(popup.current?.querySelectorAll<HTMLElement>('[data-picker-section]') ?? []);
      const active = event.target instanceof Element ? event.target.closest('[data-picker-section]') : null;
      const index = sections.findIndex(section => section === active);
      const next = index < 0 ? sections[0] : sections[(index + (event.shiftKey ? -1 : 1) + sections.length) % sections.length];
      if (next) {
        event.preventDefault();
        event.stopPropagation();
        const field = next.querySelector<HTMLElement>('[aria-pressed=true]') ?? next.querySelector<HTMLElement>('input, button');
        field?.focus({ preventScroll: true });
      }
      return;
    }
    if (event.target instanceof HTMLInputElement || event.ctrlKey || event.metaKey) return;
    const keys = /^[a-z]$/i.test(event.key);
    const familyHotkey = hotkeys.indexOf(event.key.toLowerCase());
    if (keys && familyHotkey >= 0 && families[familyHotkey]) {
      event.preventDefault();
      event.stopPropagation();
      chooseFamily(familyHotkey);
    } else if (event.key.toLowerCase() === 'i') {
      event.preventDefault();
      event.stopPropagation();
      void eyedropper();
    } else if (event.shiftKey && /^Digit[1-5]$/.test(event.code) && family?.colors.length === 5) {
      event.preventDefault();
      event.stopPropagation();
      const index = Number(event.code.slice(-1)) - 1;
      chooseColor(family.colors[index]);
      popup.current?.querySelector<HTMLButtonElement>('[data-shade="' + index + '"]')?.focus();
    } else if (!event.shiftKey && /^[1-5]$/.test(event.key) && custom[Number(event.key) - 1]) {
      event.preventDefault();
      event.stopPropagation();
      chooseColor(custom[Number(event.key) - 1]);
    } else if (['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      const target = event.target instanceof HTMLButtonElement ? event.target : null;
      const right = event.key === 'ArrowRight' ? 1 : -1;
      if (target?.dataset.shade !== undefined && family) {
        const index = (Number(target.dataset.shade) + right + family.colors.length) % family.colors.length;
        chooseColor(family.colors[index]);
        popup.current?.querySelector<HTMLButtonElement>('[data-shade="' + index + '"]')?.focus();
        return;
      }
      const length = families.length;
      const offset = event.key === 'ArrowDown' ? 5 : event.key === 'ArrowUp' ? -5 : right;
      chooseFamily((Math.max(familyIndex, 0) + offset + length) % length);
    } else {
      event.stopPropagation();
    }
  }

  function submitHex() {
    const value = cleanHex(hex);
    if (!value) {
      setBadHex(true);
      return;
    }
    chooseColor(value);
    close(true);
  }

  const dark = trigger.current?.closest('.appearance-dark');
  const button = (choice: { color: string; name: string; key?: string; selected: boolean; familyId?: string; shade?: number; choose: () => void }) =>
    <button type="button" key={choice.name} className={'color-swatch picker-swatch' + swatchKind(choice.color)}
      data-color-family={choice.familyId} data-shade={choice.shade}
      aria-label={choice.name} aria-pressed={choice.selected} title={choice.name + ' ' + choice.color}
      style={swatchStyle(choice.color)} onClick={choice.choose}
    >{choice.key && <span aria-hidden="true" className={lightColor(choice.color) ? 'key-dark' : 'key-light'}>{choice.key}</span>}</button>;

  return createPortal(<div className={'color-popover' + (dark ? ' appearance-dark' : '') + (sampling ? ' sampling-color' : '')} role="dialog"
    aria-label={label + ' colors'} tabIndex={-1} ref={popup} onKeyDown={handleKey}>
    {custom.length > 0 && <section className="color-popover-section" data-picker-section>
      <div className="style-label">Custom colors</div>
      <div className="color-grid" role="group" aria-label="Custom colors">{custom.map((value, index) => button({
        color: value, name: 'Custom ' + value, key: String(index + 1), selected: value === normalized, choose: () => chooseColor(value),
      }))}</div>
    </section>}
    <section className="color-popover-section" data-picker-section>
      <div className="style-label">Colors</div>
      <div className="color-grid" role="group" aria-label="Colors">{families.map((item, index) => button({
        color: item.colors[item.colors.length > 1 ? currentShade >= 0 ? currentShade : rememberedShade.current : 0],
        name: item.label, key: hotkeys[index], selected: index === familyIndex, familyId: item.id, choose: () => chooseFamily(index),
      }))}</div>
    </section>
    <section className="color-popover-section" data-picker-section={family && family.colors.length > 1 ? '' : undefined}>
      <div className="style-label">Shades</div>
      {family && family.colors.length > 1
        ? <div className="color-grid" role="group" aria-label="Shades">{family.colors.map((shade, index) => button({
          color: shade, name: family.label + ' shade ' + (index + 1), key: String(index + 1), selected: index === currentShade,
          shade: index, choose: () => chooseColor(shade),
        }))}</div>
        : <div className="no-shades">No shades available for this color</div>}
    </section>
    <form className="color-popover-section" data-picker-section onSubmit={event => { event.preventDefault(); submitHex(); }}>
      <label htmlFor={'hex-' + control} className="style-label">Hex code</label>
      <div className="hex-entry">
        <span aria-hidden="true">#</span>
        <input id={'hex-' + control} type="text" autoComplete="off" spellCheck={false} maxLength={7} placeholder="000000" aria-invalid={badHex}
          value={hex} onChange={event => {
            const entered = event.target.value;
            setHex(entered);
            setBadHex(false);
            if (/^#?[a-f0-9]{6}$/i.test(entered)) {
              const value = cleanHex(entered);
              if (value && value !== normalized) onChange(value);
            }
          }} />
        <button type="button" title="Pick color from canvas (I)" aria-label="Pick color from canvas" onClick={() => void eyedropper()}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m14 6 4 4m-6 0 4 4M4 20l1-4 7-7 3 3-7 7-4 1Zm7-12 5-5a2 2 0 0 1 3 0l2 2a2 2 0 0 1 0 3l-5 5" />
          </svg>
        </button>
      </div>
      {badHex && <p className="picker-status" role="alert">Enter a three- or six-digit hex color.</p>}
      {sampling && <p className="picker-status" role="status">Click a color on the canvas.</p>}
      {sampleError && <p className="picker-status" role="alert">{sampleError}</p>}
    </form>
  </div>, document.body);
}
