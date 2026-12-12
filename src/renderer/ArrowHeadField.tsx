import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Head } from '../core/scene';

const choices: { value: Head; label: string; key: string }[] = [
  { value: 'none', label: 'None', key: 'q' },
  { value: 'arrow', label: 'Arrow', key: 'w' },
  { value: 'triangle', label: 'Triangle', key: 'e' },
  { value: 'triangle_outline', label: 'Triangle (outline)', key: 'r' },
  { value: 'circle', label: 'Circle', key: 'a' },
  { value: 'circle_outline', label: 'Circle (outline)', key: 's' },
  { value: 'diamond', label: 'Diamond', key: 'd' },
  { value: 'diamond_outline', label: 'Diamond (outline)', key: 'f' },
  { value: 'bar', label: 'Bar', key: 'z' },
  { value: 'crowfoot_one', label: "Crow's foot (one)", key: 'c' },
  { value: 'crowfoot_many', label: "Crow's foot (many)", key: 'x' },
  { value: 'crowfoot_one_or_many', label: "Crow's foot (one or many)", key: 'v' },
];

const primary = choices.slice(0, 4);
const advanced = choices.slice(4);
const glyphs: Record<Head, string> = {
  none: 'm15 6 7 8m0-8-7 8',
  arrow: 'm16 6 5 4-5 4',
  triangle: 'm22 10-7 4V6z',
  triangle_outline: 'm22 10-7 4V6z',
  bar: 'M20 6v8',
  dot: 'M20 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  circle: 'M22 10a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  circle_outline: 'M22 10a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  diamond: 'm23 10-5 4-5-4 5-4z',
  diamond_outline: 'm23 10-5 4-5-4 5-4z',
  crowfoot_one: 'M20 6v8',
  crowfoot_many: 'm16 10 6-5m-6 5 6 5m-6-5h6',
  crowfoot_one_or_many: 'M13 5v10m3-5 6-5m-6 5 6 5m-6-5h6',
};
const solidHeads = new Set<Head>(['triangle', 'diamond', 'dot', 'circle']);

function HeadGlyph({ start, value }: { start: boolean; value?: Head }) {
  const line = value === 'none' ? 'M3 10h11' : value === 'arrow' || value === 'bar' ? 'M3 10h17' : 'M3 10h12';
  return <svg width="22" height="18" viewBox="0 0 24 20" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {value ? <g transform={start ? 'translate(24 0) scale(-1 1)' : undefined}>
      <path d={line} />
      <path d={glyphs[value]} fill={solidHeads.has(value) ? 'currentColor' : 'none'} opacity={value === 'none' ? .45 : 1} />
    </g> : <path d="M8 10h8" />}
  </svg>;
}

export function ArrowHeadField({ property, value, pick }: { property: 'startHead' | 'endHead'; value?: Head; pick: (value: Head) => void }) {
  const start = property === 'startHead';
  const label = start ? 'Start arrowhead' : 'End arrowhead';
  const current = choices.find(option => option.value === value);
  const description = current?.label ?? (value === 'dot' ? 'Dot (imported)' : 'Mixed');
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  const visible = more ? choices : primary;

  function close(returnFocus = true) {
    setOpen(false);
    if (returnFocus) trigger.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    const field = trigger.current;
    const popup = picker.current;
    if (!open || !field || !popup) return;
    function position() {
      if (!field || !popup) return;
      const box = field.getBoundingClientRect();
      const height = popup.offsetHeight;
      const top = box.bottom + 8 + height <= window.innerHeight - 8 ? box.bottom + 8 : box.top - height - 8;
      popup.style.top = Math.max(8, top) + 'px';
      popup.style.left = Math.max(8, Math.min(box.left, window.innerWidth - popup.offsetWidth - 8)) + 'px';
    }
    function outside(event: PointerEvent) {
      if (!(event.target instanceof Node) || popup?.contains(event.target) || field?.contains(event.target)) return;
      close(false);
    }
    const observer = new ResizeObserver(position);
    observer.observe(popup);
    position();
    const active = popup.querySelector<HTMLButtonElement>('button[aria-pressed=true]') ?? popup.querySelector('button');
    active?.focus({ preventScroll: true });
    window.addEventListener('pointerdown', outside);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('pointerdown', outside);
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [open]);

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key.toLowerCase();
    event.stopPropagation();
    if (key === 'escape' || key === 'enter' && event.target instanceof HTMLElement && event.target.hasAttribute('data-arrowhead')) {
      event.preventDefault();
      close();
      return;
    }
    const spacing: Record<string, number> = { arrowleft: -1, arrowright: 1, arrowup: -4, arrowdown: 4 };
    const index = Math.max(0, visible.findIndex(option => option.value === value));
    const option = key in spacing ? visible[(index + spacing[key] + visible.length) % visible.length] : visible.find(item => item.key === key);
    if (option) {
      event.preventDefault();
      pick(option.value);
      picker.current?.querySelector<HTMLButtonElement>('[data-arrowhead="' + option.value + '"]')?.focus({ preventScroll: true });
    }
  }

  function options(group: typeof choices, name: string) {
    return <div className="arrowhead-options" role="group" aria-label={name}>{group.map(option =>
      <button type="button" className="style-button arrowhead-option" key={option.value} data-arrowhead={option.value}
        aria-label={option.label} aria-pressed={value === option.value} aria-keyshortcuts={option.key}
        title={option.label + ' (' + option.key.toUpperCase() + ')'} onClick={() => pick(option.value)}>
        <HeadGlyph start={start} value={option.value} /><kbd aria-hidden="true">{option.key}</kbd>
      </button>)}</div>;
  }

  const dark = trigger.current?.closest('.appearance-dark');
  return <>
    <button className="style-button arrowhead-trigger" type="button" ref={trigger} title={label + ' · ' + description}
      data-arrowhead={value ?? 'mixed'} aria-label={label} aria-haspopup="dialog" aria-expanded={open}
      onClick={() => {
        if (open) close();
        else {
          if (advanced.some(option => option.value === value)) setMore(true);
          setOpen(true);
        }
      }}>
      <HeadGlyph start={start} value={value} />
    </button>
    {open && createPortal(<div className={'arrowhead-picker' + (dark ? ' appearance-dark' : '')}
      role="dialog" aria-label={label} ref={picker} onKeyDown={keyDown}>
      {options(primary, 'Standard arrowheads')}
      <button type="button" className="arrowhead-more" aria-expanded={more} onClick={() => setMore(previous => !previous)}>
        More options<span aria-hidden="true">{more ? '⌃' : '⌄'}</span>
      </button>
      {more && options(advanced, 'Additional arrowheads')}
    </div>, document.body)}
  </>;
}
