import { centerOf, rotated } from '../core/scene';
import type { Bounds, Point, Scene, SceneElement, Style } from '../core/scene';
import { resizeElements, textElement, textMeasure } from './editorActions';

export type TextDraft = {
  sceneId: string;
  at: Point;
  value: string;
  id?: string;
  containerId?: string;
  textFollowsStroke?: boolean;
  style: Style;
};

export function acceptsLabel(element: SceneElement): boolean {
  return ['rectangle', 'diamond', 'ellipse', 'arrow'].includes(element.kind);
}

export function boundLabel(scene: Scene, id: string): SceneElement | undefined {
  return scene.elements.find(element => element.kind === 'text' && element.containerId === id);
}

export function authoredText(element?: SceneElement): string {
  return element?.originalText ?? element?.text ?? '';
}

export function startTextDraft(scene: Scene, at: Point, style: Style, target?: SceneElement): TextDraft | null {
  if (target?.locked || (target && target.kind !== 'text' && !acceptsLabel(target))) return null;
  const label = target?.kind === 'text' ? target : target ? boundLabel(scene, target.id) : undefined;
  const container = label?.containerId
    ? scene.elements.find(element => element.id === label.containerId)
    : target && acceptsLabel(target) ? target : undefined;
  if (label?.locked || container?.locked) return null;
  const stroke = container?.style.stroke;
  const labelStroke = stroke && stroke !== 'transparent' && stroke !== 'none' ? stroke : style.stroke;
  return {
    sceneId: scene.id,
    at: label ?? (container ? textAnchor(container) : at),
    value: authoredText(label),
    id: label?.id,
    containerId: container?.id,
    textFollowsStroke: label ? label.textFollowsStroke : container ? true : undefined,
    style: label?.style ?? (container ? { ...style, stroke: labelStroke, textAlign: 'center' } : style),
  };
}

function textAnchor(container: SceneElement): Point {
  const points = container.kind === 'arrow' ? container.points : undefined;
  const center = centerOf(container);
  if (!points || points.length < 2) return center;
  const lengths = points.slice(1).map((point, index) => Math.hypot(point.x - points[index].x, point.y - points[index].y));
  let remaining = lengths.reduce((sum, length) => sum + length, 0) / 2;
  for (const [index, length] of lengths.entries()) {
    if (remaining > length) { remaining -= length; continue; }
    const start = points[index];
    const end = points[index + 1];
    const progress = length ? remaining / length : 0;
    return rotated({
      x: container.x + start.x + (end.x - start.x) * progress,
      y: container.y + start.y + (end.y - start.y) * progress,
    }, center, container.angle);
  }
  return center;
}

export function positionLabel(label: SceneElement, container: SceneElement): SceneElement {
  const anchor = textAnchor(container);
  const arrow = container.kind === 'arrow';
  const angle = arrow ? 0 : container.angle;
  const inset = Math.max(0, (container.height - label.height) / 2 - 6);
  const offset = arrow ? -label.height / 2 - 5
    : label.verticalAlign === 'top' ? -inset : label.verticalAlign === 'bottom' ? inset : 0;
  const center = rotated({ x: anchor.x, y: anchor.y + offset }, anchor, angle);
  return {
    ...label,
    x: center.x - label.width / 2,
    y: center.y - label.height / 2,
    angle,
    containerId: container.id,
  };
}

function labelWidth(container: SceneElement): number {
  if (container.kind === 'arrow') return Math.min(320, Math.max(100, Math.hypot(container.width, container.height) / 2));
  const scale = container.kind === 'diamond' ? 0.5 : container.kind === 'ellipse' ? Math.SQRT1_2 : 1;
  return Math.max(12, container.width * scale - 12);
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function wrapLabel(value: string, width: number, measure: (text: string) => number): string {
  const lines: string[] = [];
  for (const paragraph of value.split(/\r?\n/)) {
    let line = '';
    let gap = '';
    for (const word of paragraph.match(/\s+|\S+/gu) ?? []) {
      if (/^\s+$/u.test(word)) {
        gap += word;
        continue;
      }
      const candidate = line + gap + word;
      if (measure(candidate) <= width) {
        line = candidate;
        gap = '';
        continue;
      }
      if (line) lines.push(line);
      line = '';
      gap = '';
      if (measure(word) <= width) {
        line = word;
        continue;
      }
      for (const { segment } of graphemes.segment(word)) {
        if (line && measure(line + segment) > width) { lines.push(line); line = ''; }
        line += segment;
      }
    }
    lines.push(line + gap);
  }
  return lines.join('\n');
}

export function draftTextElement(scene: Scene, draft: TextDraft, original?: SceneElement): SceneElement {
  const container = scene.elements.find(element => element.id === draft.containerId);
  const style = draft.style;
  const rendered = container ? wrapLabel(draft.value, labelWidth(container), textMeasure(style)) : draft.value;
  const label = {
    ...textElement(scene.mode, rendered, draft.at, style, original && { ...original, style }),
    originalText: draft.value === rendered ? undefined : draft.value,
    textFollowsStroke: draft.textFollowsStroke,
  };
  if (!container) return label;
  return positionLabel(original ? label : { ...label, groupIds: [...container.groupIds] }, container);
}

export function autoSizeText(scene: Scene, label: SceneElement): SceneElement {
  const draft = startTextDraft(scene, label, label.style, label);
  return draft ? draftTextElement(scene, draft, label) : label;
}

export function resizeWithBoundText(scene: Scene, selection: ReadonlySet<string>, original: Bounds, resized: Bounds): Scene {
  const next = resizeElements(scene, selection, original, resized);
  if (next === scene) return scene;
  const previous = new Map(scene.elements.map(element => [element.id, element]));
  const resizedContainers = new Set(next.elements.filter(element => {
    const before = previous.get(element.id);
    return acceptsLabel(element) && before && (before.width !== element.width || before.height !== element.height);
  }).map(element => element.id));
  if (!resizedContainers.size) return next;
  return { ...next, elements: next.elements.map(element => element.kind === 'text'
    && element.containerId && resizedContainers.has(element.containerId) ? autoSizeText(next, element) : element) };
}
