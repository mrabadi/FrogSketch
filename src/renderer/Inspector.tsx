import { useEffect, useState } from 'react';
import { pickerPalette, type ColorControlKind } from '../core/palette';
import { isClosedLine, type Head, type Kind, type Mode, type SceneElement, type Style } from '../core/scene';
import { ColorControl } from './ColorControl';
import type { Command } from './EditorMenus';
import type { Tool } from './tools';

const fontFamilies = ['Helvetica', 'Excalifont', 'Verdana', 'Ubuntu', 'Nunito', 'Comic Shanns', 'Cascadia Code', 'Liberation Sans', 'Virgil', 'Arial', 'Georgia', 'monospace'];
const arrowHeads: Head[] = ['none', 'arrow', 'triangle', 'triangle_outline', 'bar', 'dot', 'diamond', 'diamond_outline', 'circle', 'circle_outline', 'crowfoot_one', 'crowfoot_many', 'crowfoot_one_or_many'];
const headGlyphs: Record<Head, string> = {
  none: '', arrow: 'm14 6 5 4-5 4', triangle: 'm19 10-6 4V6z', triangle_outline: 'm19 10-6 4V6z',
  bar: 'M18 6v8', dot: 'M19 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0', circle: 'M19 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  circle_outline: 'M19 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0', diamond: 'm19 10-4 4-4-4 4-4z',
  diamond_outline: 'm19 10-4 4-4-4 4-4z', crowfoot_one: 'M17 6v8', crowfoot_many: 'm15 10 4-4m-4 4 4 4',
  crowfoot_one_or_many: 'M12 6v8m3-4 4-4m-4 4 4 4',
};
const closedShapes = new Set<Kind>(['rectangle', 'diamond', 'ellipse']);
const strokeKinds = new Set<Kind>([...closedShapes, 'line', 'arrow', 'freedraw', 'text']);
const textStyles = new Set<keyof Style>(['fontFamily', 'fontSize', 'textAlign']);
const arrowStyles = new Set<keyof Style>(['arrowStyle', 'startHead', 'endHead']);

export function creationKind(tool: Tool): Kind | undefined {
  if (['rectangle', 'diamond', 'ellipse', 'line', 'arrow', 'freedraw', 'text', 'frame', 'embeddable'].includes(tool)) return tool as Kind;
  return undefined;
}

export function supportsStyle(subject: Kind | SceneElement, property: keyof Style) {
  const kind = typeof subject === 'string' ? subject : subject.kind;
  if (property === 'opacity') return true;
  if (property === 'stroke') return strokeKinds.has(kind);
  if (property === 'fill' || property === 'fillStyle') {
    return closedShapes.has(kind) || (kind === 'line' && (typeof subject === 'string' || isClosedLine(subject)));
  }
  if (textStyles.has(property)) return kind === 'text';
  if (arrowStyles.has(property)) return kind === 'arrow';
  return strokeKinds.has(kind) && kind !== 'text' && (kind !== 'freedraw' || property === 'strokeWidth');
}

function readable(value: string) {
  return value.replace(/[-_]/g, ' ').replace(/^./, first => first.toUpperCase());
}

type VerticalAlign = 'top' | 'middle' | 'bottom';

type Props = {
  mode: Mode;
  activeTool?: Kind;
  style: Style;
  cornerRadius?: number;
  selected: readonly SceneElement[];
  elements: readonly SceneElement[];
  arrange: Command[];
  actions: Command[];
  background: string;
  canvasOnly?: boolean;
  editingText?: boolean;
  onStyle: (properties: Partial<Style>) => void;
  onElement: (properties: Partial<SceneElement>) => void;
  onEdges: (radius: number) => void;
  onVerticalAlign: (alignment: VerticalAlign) => void;
  onBackground: (value: string) => void;
  dismiss?: () => void;
};

function common<T extends string | number>(values: readonly T[]) {
  const initial = values[0];
  return values.every(value => value === initial) ? initial : undefined;
}

function usedColors(elements: readonly SceneElement[], mode: Mode, kind: 'stroke' | 'background') {
  const known = new Set(pickerPalette(mode, kind).families.flatMap(family => family.colors));
  const colors = new Map<string, number>();
  const key = kind === 'stroke' ? 'stroke' : 'fill';
  for (const element of elements) {
    if (!supportsStyle(element, key)) continue;
    const color = element.style[key].toLowerCase();
    if (/^#[a-f0-9]{6}$/.test(color) && !known.has(color)) colors.set(color, (colors.get(color) ?? 0) + 1);
  }
  return [...colors].sort((first, second) => second[1] - first[1]).slice(0, 5).map(([color]) => color);
}

function DecimalField({ name, value, change, min, max }: { name: string; value?: number; change: (value: number) => void; min?: number; max?: number }) {
  const format = (decimal?: number) => decimal === undefined ? '' : String(Math.round(decimal * 10) / 10);
  const [text, setText] = useState(format(value));
  useEffect(() => setText(format(value)), [value]);
  function submit() {
    const number = Number(text);
    if (text && Number.isFinite(number)) change(Math.max(min ?? -Infinity, Math.min(max ?? Infinity, number)));
    else setText(format(value));
  }
  return <label>{name}<input aria-label={name} type="number" value={text} placeholder={value === undefined ? 'Mixed' : undefined}
    min={min} max={max} onChange={event => setText(event.target.value)} onBlur={submit} onKeyDown={event => {
      if (event.key === 'Enter') event.currentTarget.blur();
    }} /></label>;
}

type Choice<T> = { value: T; label: string; glyph: string };
const widthChoices: Choice<number>[] = [
  { value: 1, label: 'Thin', glyph: 'thin' }, { value: 2, label: 'Medium', glyph: 'medium' }, { value: 4, label: 'Bold', glyph: 'bold' },
];
const styleChoices: Choice<Style['strokeStyle']>[] = [
  { value: 'solid', label: 'Solid', glyph: 'medium' }, { value: 'dashed', label: 'Dashed', glyph: 'dash' }, { value: 'dotted', label: 'Dotted', glyph: 'dot' },
];
const fillChoices: Choice<Style['fillStyle']>[] = [
  { value: 'hachure', label: 'Hachure', glyph: 'hachure' }, { value: 'cross-hatch', label: 'Cross-hatch', glyph: 'cross' },
  { value: 'solid', label: 'Solid', glyph: 'solid' }, { value: 'zigzag', label: 'Zigzag', glyph: 'zigzag' }, { value: 'dots', label: 'Dots', glyph: 'dots' },
];
const roughChoices: Choice<number>[] = [
  { value: 0, label: 'Architect', glyph: 'architect' }, { value: 1, label: 'Artist', glyph: 'artist' }, { value: 2, label: 'Cartoonist', glyph: 'cartoonist' },
];
const edgeChoices: Choice<number>[] = [{ value: 0, label: 'Sharp', glyph: 'sharp' }, { value: 12, label: 'Round', glyph: 'round' }];
const routeChoices: Choice<Style['arrowStyle']>[] = [
  { value: 'sharp', label: 'Sharp', glyph: 'angle-arrow' }, { value: 'round', label: 'Round', glyph: 'round-arrow' }, { value: 'elbow', label: 'Elbow', glyph: 'elbow-arrow' },
];
const textChoices: Choice<Style['textAlign']>[] = [
  { value: 'left', label: 'Align text left', glyph: 'text-left' }, { value: 'center', label: 'Center text', glyph: 'text-center' }, { value: 'right', label: 'Align text right', glyph: 'text-right' },
];
const verticalChoices: Choice<VerticalAlign>[] = [
  { value: 'top', label: 'Align text top', glyph: 'top' }, { value: 'middle', label: 'Align text vertically centered', glyph: 'mid-y' }, { value: 'bottom', label: 'Align text bottom', glyph: 'bottom' },
];

const glyphs: Record<string, string> = {
  thin: 'M6 10h8', medium: 'M6 10h8', bold: 'M6 10h8',
  dash: 'M4 10h3m2 0h2m2 0h3', dot: 'M4 10h.1m3 0h.1m3 0h.1m3 0h.1m3 0h.1',
  hachure: 'M4 4h12v12H4zM4 9l5-5m-5 11 11-11m-7 12 8-8m-2 8 2-2',
  cross: 'M4 4h12v12H4zM4 9l5-5m-5 11 11-11m-7 12 8-8m-2 8 2-2M4 10l6 6M4 5l11 11M8 4l8 8m-2-8 2 2',
  solid: 'M4 4h12v12H4z', zigzag: 'M4 4h12v12H4zM4 12l3-6 3 6 3-6 3 6',
  dots: 'M4 4h12v12H4zM7 7h.1m3 0h.1m3 0h.1M7 10h.1m3 0h.1m3 0h.1M7 13h.1m3 0h.1m3 0h.1',
  architect: 'm4 12 6-4 5 4', artist: 'm4 12 6-4 5 4m-10 1 5-4 4 3', cartoonist: 'm3 13 7-6 5 4-2 1-4-3-5 5 8-5 4 5',
  sharp: 'M5 14V6h8m-7 9h9V6', round: 'M5 14v-4a4 4 0 0 1 4-4h4m-7 9h9V6',
  'angle-arrow': 'm4 13 6-6 6 6m-1-4 1 4h-4', 'round-arrow': 'M4 13q5-11 12 0m-1-4 1 4h-4', 'elbow-arrow': 'M4 13h5V7h7m-3-3 3 3-3 3',
  'text-left': 'M4 5h12M4 8h8m-8 4h12M4 15h8', 'text-center': 'M4 5h12M6 8h8m-10 4h12M6 15h8', 'text-right': 'M4 5h12M8 8h8M4 12h12m-8 3h8',
  'send-back': 'M5 15h10M10 4v8m-3-3 3 3 3-3', 'send-down': 'M10 4v12m-3-3 3 3 3-3',
  'send-up': 'M10 16V4M7 7l3-3 3 3', 'send-front': 'M5 5h10M10 16V8m-3 3 3-3 3 3',
  left: 'M4 3v14m2-10h8v3H6m0 2h5v3H6', 'mid-x': 'M10 3v14M4 7h12v3H4m3 2h6v3H7',
  right: 'M16 3v14m-2-10H6v3h8m0 2H9v3h5', top: 'M3 4h14M7 6v8h3V6m2 0v5h3V6',
  'mid-y': 'M3 10h14M7 4v12h3V4m2 3v6h3V7', bottom: 'M3 16h14m-10-2V6h3v8m2 0V9h3v5',
  'dist-x': 'M3 4v12m14-12v12M5 7h3v6H5zm7 0h3v6h-3z', 'dist-y': 'M4 3h12M4 17h12M7 5h6v3H7zm0 7h6v3H7z',
  duplicate: 'M7 6V4h8v8h-2m-8-4h8v8H5z', delete: 'M4 6h12m-10 0 1 10h6l1-10m-6 0V4h4v2m-3 3v4m2-4v4',
  group: 'M3 3h14v14H3zM6 6h3v3H6zm5 5h3v3h-3z', ungroup: 'M3 3h5v5H3zm9 9h5v5h-5z',
  link: 'm9 12 2-2m-4 2-1 1a2 2 0 0 0 3 3l3-3a2 2 0 0 0 0-3m1-2 1-1a2 2 0 0 0-3-3L8 7a2 2 0 0 0 0 3',
  crop: 'M4 7h9v9m3-3H7V4', points: 'm5 14 10-8M4 13h3v3H4zm9-9h3v3h-3z',
};

function Glyph({ name }: { name: string }) {
  return <svg width="18" height="18" viewBox="0 0 20 20" fill={name === 'solid' ? 'currentColor' : 'none'} stroke="currentColor"
    strokeWidth={name === 'thin' ? 1 : name === 'medium' ? 2 : name === 'bold' ? 3.25 : 1.25}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={glyphs[name]} /></svg>;
}

function Options<T extends string | number>({ name, choices, value, pick }: { name: string; choices: readonly Choice<T>[]; value?: T; pick: (value: T) => void }) {
  return <fieldset className="style-control">
    <legend>{name}</legend>
    <div className="style-buttons" data-count={choices.length}>
      {choices.map(option => <button type="button" key={option.value} title={option.label} aria-label={option.label}
        aria-pressed={option.value === value} className="style-button" onClick={() => pick(option.value)}><Glyph name={option.glyph} /></button>)}
      {value === undefined && <span className="style-mixed" title="Mixed values" aria-label="Mixed values">—</span>}
    </div>
  </fieldset>;
}

const layerCommands = [['Send to back', 'send-back'], ['Send backward', 'send-down'], ['Bring forward', 'send-up'], ['Bring to front', 'send-front']];
const horizontalCommands = [['Align left', 'left'], ['Align centers horizontally', 'mid-x'], ['Align right', 'right'], ['Distribute horizontally', 'dist-x']];
const verticalCommands = [['Align top', 'top'], ['Align centers vertically', 'mid-y'], ['Align bottom', 'bottom'], ['Distribute vertically', 'dist-y']];
const objectCommands = [['Duplicate', 'duplicate'], ['Delete', 'delete'], ['Group', 'group'], ['Ungroup', 'ungroup'], ['Edit link', 'link'], ['Crop image', 'crop'], ['Edit line points', 'points']];

function CommandButtons({ commands, labels, hideDisabled = false }: { commands: Command[]; labels: string[][]; hideDisabled?: boolean }) {
  return <div className="style-buttons">
    {labels.map(([name, glyph]) => {
      const command = commands.find(command => command.name === name);
      if (!command || hideDisabled && command.disabled) return null;
      return <button type="button" key={name} title={name} aria-label={name} className="style-button"
        disabled={command.disabled} onClick={command.run}><Glyph name={glyph} /></button>;
    })}
  </div>;
}

function ArrowHeadField({ property, value, pick }: { property: 'startHead' | 'endHead'; value?: Head; pick: (value: Head) => void }) {
  const start = property === 'startHead';
  const label = start ? 'Start arrowhead' : 'End arrowhead';
  return <label className="arrowhead-field" title={label + ' · ' + (value ? readable(value) : 'Mixed')}>
    <svg width="21" height="21" viewBox="0 0 22 20" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {value ? <g transform={start ? 'translate(22 0) scale(-1 1)' : undefined}>
        <path d={value === 'none' ? 'M3 10h16' : 'M3 10h11'} />
        <path d={headGlyphs[value]} fill={['triangle', 'diamond', 'dot', 'circle'].includes(value) ? 'currentColor' : 'none'} />
      </g> : <path d="M8 10h6" />}
    </svg>
    <span aria-hidden="true">⌄</span>
    <select aria-label={label} value={value ?? ''} onChange={event => pick(event.target.value as Head)}>
      {value === undefined && <option value="" disabled>Mixed</option>}
      {arrowHeads.map(head => <option key={head} value={head}>{readable(head)}</option>)}
    </select>
  </label>;
}

export function Inspector({
  mode, activeTool, selected, style, cornerRadius, elements, arrange, actions, background, canvasOnly, editingText,
  onStyle, onElement, onEdges, onVerticalAlign, onBackground, dismiss,
}: Props) {
  const primary = selected.filter(element => !element.containerId || !selected.some(parent => parent.id === element.containerId));
  const element = primary.length === 1 ? primary[0] : undefined;
  const available = <K extends keyof Style,>(property: K) => activeTool ? supportsStyle(activeTool, property) : selected.some(item => supportsStyle(item, property));
  const value = <K extends keyof Style,>(property: K): Style[K] | undefined => activeTool ? style[property] : common(selected.filter(item => supportsStyle(item, property)).map(item => item.style[property]));
  const styleAction = <K extends keyof Style,>(property: K) => (value: Style[K]) => onStyle({ [property]: value });
  const styleTarget = activeTool ?? element?.kind;
  const title = canvasOnly ? 'Canvas background' : styleTarget === 'freedraw' ? 'Pen' : styleTarget ? readable(styleTarget) : 'Selection';
  const hasFill = activeTool ? style.fill !== 'transparent' : selected.some(item => supportsStyle(item, 'fill') && item.style.fill !== 'transparent');
  const edgeValues = selected.filter(item => item.kind === 'rectangle').map(item => item.cornerRadius ? 12 : 0);
  const edges = activeTool === 'rectangle' || edgeValues.length > 0;
  const verticallyAligned = selected.filter(item => item.kind === 'text' && item.containerId && elements.some(parent => parent.id === item.containerId && parent.kind !== 'arrow'));
  const color = (control: ColorControlKind, current: string | undefined, onChange: (next: string) => void) =>
    <ColorControl key={control} control={control} mode={mode} color={current} onChange={onChange}
      custom={control === 'canvas' ? undefined : usedColors(elements, mode, control)} />;

  return <aside className="inspector panel" aria-label="Properties">
    <h2 className={canvasOnly ? 'panel-heading' : 'visually-hidden'}>{title}</h2>
    {dismiss && <button className="icon-button canvas-style-close" type="button" aria-label="Close canvas background" onClick={dismiss}>×</button>}
    {canvasOnly ? color('canvas', background, onBackground) : <>
      {available('stroke') && color('stroke', value('stroke'), styleAction('stroke'))}
      {available('fill') && color('background', value('fill'), styleAction('fill'))}
      {available('fillStyle') && hasFill && <Options name="Fill" choices={fillChoices} value={value('fillStyle')} pick={styleAction('fillStyle')} />}
      {available('strokeWidth') && <Options name="Stroke width" choices={widthChoices} value={value('strokeWidth')} pick={styleAction('strokeWidth')} />}
      {available('strokeStyle') && <Options name="Stroke style" choices={styleChoices} value={value('strokeStyle')} pick={styleAction('strokeStyle')} />}
      {available('roughness') && <Options name="Sloppiness" choices={roughChoices} value={value('roughness')} pick={styleAction('roughness')} />}
      {edges && <Options name="Edges" choices={edgeChoices} value={activeTool === 'rectangle' ? cornerRadius ? 12 : 0 : common(edgeValues)} pick={onEdges} />}
      {available('fontFamily') && <>
        <div className="text-style-row">
          <label>Font<select aria-label="Font" value={value('fontFamily') ?? ''} onChange={event => styleAction('fontFamily')(event.target.value)}>
            {value('fontFamily') === undefined && <option value="" disabled>Mixed</option>}
            {[...new Set([value('fontFamily'), ...fontFamilies])].filter(Boolean).map(font => <option key={font} value={font}>{font}</option>)}
          </select></label>
          <DecimalField name="Font size" min={6} max={280} value={value('fontSize')} change={styleAction('fontSize')} />
        </div>
        <Options name="Text align" choices={textChoices} value={value('textAlign')} pick={styleAction('textAlign')} />
        {verticallyAligned.length > 0 && <Options name="Vertical text align" choices={verticalChoices}
          value={common(verticallyAligned.map(item => (item.verticalAlign ?? 'middle') as VerticalAlign))} pick={onVerticalAlign} />}
      </>}
      {available('arrowStyle') && <>
        <Options name="Arrow type" choices={routeChoices} value={value('arrowStyle')} pick={styleAction('arrowStyle')} />
        <fieldset className="style-control">
          <legend>Arrowheads</legend>
          <div className="style-buttons">{(['startHead', 'endHead'] as const).map(property =>
            <ArrowHeadField key={property} property={property} value={value(property)} pick={styleAction(property)} />)}</div>
        </fieldset>
      </>}
      {available('opacity') && <label className="style-control opacity-control">
        <span className="style-label">Opacity</span>
        <input type="range" aria-label="Opacity" min={0} max={100} value={value('opacity') ?? 50}
          aria-valuetext={value('opacity') === undefined ? 'Mixed' : String(value('opacity')) + '%'}
          onChange={event => styleAction('opacity')(event.target.valueAsNumber)} />
        <span className="opacity-labels" aria-hidden="true"><span>0</span><span>{value('opacity') === undefined ? 'Mixed' : ''}</span><span>100</span></span>
      </label>}
      {!editingText && <fieldset className="style-control">
        <legend>Layers</legend>
        <CommandButtons commands={arrange} labels={layerCommands} />
      </fieldset>}
      {!editingText && primary.length > 1 && <fieldset className="style-control">
        <legend>Align</legend>
        <CommandButtons commands={arrange} labels={horizontalCommands} hideDisabled />
        <CommandButtons commands={arrange} labels={verticalCommands} hideDisabled />
      </fieldset>}
      {!editingText && selected.length > 0 && <fieldset className="style-control">
        <legend>Actions</legend>
        <CommandButtons commands={actions} labels={objectCommands} hideDisabled />
      </fieldset>}
      {element && !editingText && <details className="geometry-details">
        <summary>Position and size</summary>
        <div className="properties-row">
          <DecimalField name="X" value={element.x} change={x => onElement({ x })} />
          <DecimalField name="Y" value={element.y} change={y => onElement({ y })} />
          <DecimalField name="Width" min={1} value={element.width} change={width => onElement({ width })} />
          <DecimalField name="Height" min={1} value={element.height} change={height => onElement({ height })} />
          <DecimalField name="Rotation (°)" value={element.angle * 180 / Math.PI} change={angle => onElement({ angle: angle * Math.PI / 180 })} />
          {element.kind === 'rectangle' && <DecimalField name="Corner radius" min={0} value={element.cornerRadius ?? 0} change={cornerRadius => onElement({ cornerRadius })} />}
          {element.kind === 'frame' && <label className="full-field">Frame name<input defaultValue={element.name ?? ''} key={element.id} onBlur={event => onElement({ name: event.target.value })} /></label>}
        </div>
      </details>}
    </>}
  </aside>;
}
