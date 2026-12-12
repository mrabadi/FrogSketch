import { useEffect, useState } from 'react';
import { modeStyle, paletteColors } from '../core/scene';
import type { Head, Mode, SceneElement, Style } from '../core/scene';

const fontFamilies = ['Helvetica', 'Excalifont', 'Verdana', 'Ubuntu', 'Nunito', 'Comic Shanns', 'Cascadia Code', 'Liberation Sans', 'Virgil', 'Arial', 'Georgia', 'monospace'];
const arrowHeads: Head[] = ['none', 'arrow', 'triangle', 'triangle_outline', 'bar', 'dot', 'diamond', 'diamond_outline', 'circle', 'circle_outline', 'crowfoot_one', 'crowfoot_many', 'crowfoot_one_or_many'];

function label(value: string) {
  return value.replace(/[-_]/g, ' ').replace(/^./, first => first.toUpperCase());
}

type Props = {
  mode: Mode;
  style?: Style;
  selected: SceneElement[];
  onStyle: (properties: Partial<Style>) => void;
  onElement: (properties: Partial<SceneElement>) => void;
  onBackground: (value: string) => void;
  background: string;
  dismiss: () => void;
};

function ColorField({ name, value, onChange, transparent = false }: { name: string; value: string; onChange: (value: string) => void; transparent?: boolean }) {
  const valid = /^#[0-9a-f]{6}$/i.test(value);
  return <div className="color-field">
    <label>{name}<input type="color" value={valid ? value : '#ffffff'} onChange={event => onChange(event.target.value)} /></label>
    {transparent && <button type="button" className="field-button" aria-pressed={value === 'transparent'} onClick={() => onChange('transparent')}>None</button>}
  </div>;
}

function DecimalField({ name, value, change, min, max }: { name: string; value: number; change: (value: number) => void; min?: number; max?: number }) {
  const [text, setText] = useState(String(Math.round(value * 10) / 10));
  useEffect(() => {
    setText(String(Math.round(value * 10) / 10));
  }, [value]);

  function submit() {
    const number = Number(text);
    if (text && Number.isFinite(number)) change(Math.max(min ?? -Infinity, Math.min(max ?? Infinity, number)));
    else setText(String(value));
  }

  return <label>{name}<input type="number" value={text} min={min} max={max} onChange={event => setText(event.target.value)} onBlur={submit} onKeyDown={event => {
    if (event.key === 'Enter') event.currentTarget.blur();
  }} /></label>;
}

export function Inspector({ mode, style, selected, onStyle, onElement, onBackground, background, dismiss }: Props) {
  const element = selected.length === 1 ? selected[0] : undefined;
  const active = element?.style ?? style ?? modeStyle(mode);
  const palette = paletteColors(mode);

  return <aside className="inspector panel" aria-label="Properties">
    <div className="panel-title"><h2>{element ? label(element.kind) : selected.length ? 'Selection' : 'Drawing style'}</h2><button className="icon-button" type="button" aria-label="Close properties" onClick={dismiss}>×</button></div>
    <div className="panel-fields">
      <div className="style-colors">
        <ColorField name="Stroke" value={active.stroke} onChange={stroke => onStyle({ stroke })} />
        <ColorField name="Fill" value={active.fill} onChange={fill => onStyle({ fill })} transparent />
      </div>
      <div role="group" aria-label="Stroke palette" className="palette">
        {palette.map(color => <button aria-label={'Stroke ' + color} aria-pressed={color.toLowerCase() === active.stroke.toLowerCase()} title={color} type="button" key={color} style={{ background: color }} onClick={() => onStyle({ stroke: color })} />)}
      </div>
      <div className="properties-row">
        <DecimalField name="Stroke width" min={0.5} max={48} value={active.strokeWidth} change={strokeWidth => onStyle({ strokeWidth })} />
        <label>Stroke style<select value={active.strokeStyle} onChange={event => onStyle({ strokeStyle: event.target.value as Style['strokeStyle'] })}>{['solid', 'dashed', 'dotted'].map(value => <option key={value} value={value}>{label(value)}</option>)}</select></label>
        <label>Fill style<select value={active.fillStyle} onChange={event => onStyle({ fillStyle: event.target.value as Style['fillStyle'] })}>{['solid', 'hachure', 'cross-hatch', 'dots', 'zigzag'].map(value => <option key={value} value={value}>{label(value)}</option>)}</select></label>
        <DecimalField name="Opacity (%)" min={0} max={100} value={active.opacity} change={opacity => onStyle({ opacity })} />
        <label>Stroke roughness<select value={active.roughness} onChange={event => onStyle({ roughness: Number(event.target.value) })}><option value={0}>Architect</option><option value={1}>Sketch</option><option value={2}>Rough</option></select></label>
      </div>
      {(!element || element.kind === 'text') && <div className="properties-row">
        <label className="full-field">Font<select value={active.fontFamily} onChange={event => onStyle({ fontFamily: event.target.value })}>{[...new Set([active.fontFamily, ...fontFamilies])].map(font => <option key={font} value={font}>{font}</option>)}</select></label>
        <DecimalField name="Font size" min={6} max={280} value={active.fontSize} change={fontSize => onStyle({ fontSize })} />
        <label>Align text<select value={active.textAlign} onChange={event => onStyle({ textAlign: event.target.value as Style['textAlign'] })}>{['left', 'center', 'right'].map(value => <option key={value} value={value}>{label(value)}</option>)}</select></label>
      </div>}
      {(!element || element.kind === 'arrow' || element.kind === 'line') && <div className="properties-row">
        <label>Line shape<select value={active.arrowStyle} onChange={event => onStyle({ arrowStyle: event.target.value as Style['arrowStyle'] })}>{['round', 'elbow', 'sharp'].map(value => <option value={value} key={value}>{label(value)}</option>)}</select></label>
        <label>Start arrowhead<select value={active.startHead} onChange={event => onStyle({ startHead: event.target.value as Head })}>{arrowHeads.map(value => <option value={value} key={value}>{label(value)}</option>)}</select></label>
        <label>End arrowhead<select value={active.endHead} onChange={event => onStyle({ endHead: event.target.value as Head })}>{arrowHeads.map(value => <option value={value} key={value}>{label(value)}</option>)}</select></label>
      </div>}
      {element && <div className="properties-row">
        <DecimalField name="X" value={element.x} change={x => onElement({ x })} />
        <DecimalField name="Y" value={element.y} change={y => onElement({ y })} />
        <DecimalField name="Width" min={1} value={element.width} change={width => onElement({ width })} />
        <DecimalField name="Height" min={1} value={element.height} change={height => onElement({ height })} />
        <DecimalField name="Rotation (°)" value={element.angle * 180 / Math.PI} change={angle => onElement({ angle: angle * Math.PI / 180 })} />
        {element.kind === 'rectangle' && <DecimalField name="Corner radius" min={0} value={element.cornerRadius ?? 0} change={cornerRadius => onElement({ cornerRadius })} />}
        {element.kind === 'frame' && <label className="full-field">Frame name<input defaultValue={element.name ?? ''} key={element.id} onBlur={event => onElement({ name: event.target.value })} /></label>}
      </div>}
      {!selected.length && <ColorField name="Canvas color" value={background} onChange={onBackground} />}
    </div>
  </aside>;
}
