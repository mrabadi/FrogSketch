import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, WheelEvent } from 'react';
import { boundsOf, centerOf, connectorOutward, connectorPorts, elbowPoints, ExactSelection, findConnectorAnchor, hitTest, isClosedLine, makeElement, moveConnectorEnds, moveElements, rotated, routeBoundArrow, selectedElements } from '../core/scene';
import type { Bounds, ConnectorAnchor, Point, Scene, SceneElement, Style } from '../core/scene';
import { isPinnedElbowSegment, removeElbowWaypoints, simplifyElbowPath } from '../core/connectorRouting';
import { elbowSnapPixels, snapElbowEndpoint, snapElbowMovement } from '../core/elbowSnapping';
import { matchSpacingGaps, type GapGuide } from '../core/gapSnap';
import { SceneArtwork } from './Diagram';
import { acceptsLabel, positionLabel, resizeWithBoundText } from './editorText';
import { arrangementBounds, rotateElements, withoutElements } from './editorActions';
import type { Tool } from './tools';

export type Viewport = { x: number; y: number; zoom: number };
export const initialViewport: Viewport = { x: 0, y: 0, zoom: 1 };
export const limitZoom = (value: number) => Math.min(4, Math.max(0.15, value));
const gridStep = 20;
const elbowHandleRadius = 5;
const elbowHandleMinimumLength = 12;

type Gesture =
  | { type: 'pan'; start: Point; viewport: Viewport }
  | { type: 'move'; start: Point; scene: Scene; ids: Set<string>; clickIds?: Set<string> }
  | { type: 'draw'; id: string; start: Point; points: Point[]; tool: Exclude<Tool, 'select' | 'hand' | 'text' | 'image' | 'eraser'> }
  | { type: 'marquee'; start: Point; existing: Set<string> }
  | { type: 'transform'; handle: string; start: Point; bounds: Bounds; scene: Scene; ids: ReadonlySet<string> }
  | { type: 'point'; index: number; start: Point; element: SceneElement; inserted?: boolean }
  | { type: 'elbow-segment'; index: number; start: Point; element: SceneElement }
  | { type: 'text'; start: Point }
  | { type: 'erase'; previous: Point; ids: Set<string> };

type Props = {
  scene: Scene;
  codexPreview?: Scene;
  tool: Tool;
  temporaryPan?: boolean;
  selection: ReadonlySet<string>;
  onSelect(ids: Set<string>): void;
  onCommit(scene: Scene): void;
  onDrawComplete(element: SceneElement): void;
  viewport: Viewport;
  onViewport(viewport: Viewport): void;
  grid?: boolean;
  snap?: boolean;
  readOnly?: boolean;
  pointEditor?: string | null;
  onEditPoints?(id: string): void;
  onCropImage?(element: SceneElement): void;
  newElementStyle: Style;
  cornerRadius?: number;
  objectSnap?: boolean;
  onText?(point: Point, element?: SceneElement): void;
  editingTextId?: string;
  onMenu?(client: Point, point: Point, element?: SceneElement): void;
};

type ConnectorTool = 'line' | 'arrow';
type ConnectorDraft = { id: string; tool: ConnectorTool; points: Point[] };

function isConnectorTool(tool: Tool): tool is ConnectorTool {
  return tool === 'line' || tool === 'arrow';
}

function matches(first: Point, second: Point): boolean {
  return first.x === second.x && first.y === second.y;
}

function segmentAxis(first: Point, last: Point): 'x' | 'y' {
  return Math.abs(last.x - first.x) >= Math.abs(last.y - first.y) ? 'x' : 'y';
}

function pointExtent(points: Point[]): Bounds {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const point of points) {
    left = Math.min(left, point.x);
    top = Math.min(top, point.y);
    right = Math.max(right, point.x);
    bottom = Math.max(bottom, point.y);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function absolutePoints(element: SceneElement): Point[] {
  return (element.points ?? []).map(point => ({ x: element.x + point.x, y: element.y + point.y }));
}

function elbowMidpointAt(element: SceneElement, at: Point, zoom: number): number {
  const cursor = rotated(at, centerOf(element), -element.angle);
  const points = absolutePoints(element);
  let best = -1;
  let distance = (elbowHandleRadius + 1) / zoom;
  for (let index = 1; index < points.length; index++) {
    const start = points[index - 1];
    const end = points[index];
    if (Math.hypot(end.x - start.x, end.y - start.y) < elbowHandleMinimumLength / zoom) continue;
    const gap = Math.hypot(cursor.x - (start.x + end.x) / 2, cursor.y - (start.y + end.y) / 2);
    if (gap > distance) continue;
    distance = gap;
    best = index - 1;
  }
  return best;
}

function absoluteElbowWaypoints(element: SceneElement): Point[] {
  return (element.elbowWaypoints ?? []).map(point => ({ x: element.x + point.x, y: element.y + point.y }));
}

function withLinearPoints(element: SceneElement, points: Point[], waypoints = absoluteElbowWaypoints(element)): SceneElement {
  const box = pointExtent(points);
  const pivot = centerOf(box);
  const corrected = element.angle ? rotated(pivot, centerOf(element), element.angle) : pivot;
  const relative = (point: Point) => ({ x: point.x - box.x, y: point.y - box.y });
  return {
    ...element, ...box,
    x: box.x + corrected.x - pivot.x,
    y: box.y + corrected.y - pivot.y,
    points: points.map(relative),
    elbowWaypoints: waypoints.length ? waypoints.map(relative) : undefined,
  };
}

function bindingAt(anchor: ConnectorAnchor | undefined, elbow: boolean, previous?: SceneElement['startBinding']): SceneElement['startBinding'] {
  if (!anchor) return;
  const shape = anchor.element;
  const prior = previous?.elementId === shape.id ? previous : undefined;
  if (!elbow) return prior ?? { elementId: shape.id };
  const local = rotated(anchor.point, centerOf(shape), -shape.angle);
  const ratio = (offset: number, size: number) => {
    const value = offset / Math.max(size, 1);
    return Math.abs(value - 0.5) < 0.0001 ? 0.5001 : value;
  };
  return {
    ...prior,
    elementId: shape.id,
    focus: 0,
    gap: 0,
    fixedPoint: [ratio(local.x - shape.x, shape.width), ratio(local.y - shape.y, shape.height)],
  };
}

function rectangle(first: Point, second: Point) {
  return { x: Math.min(first.x, second.x), y: Math.min(first.y, second.y), width: Math.abs(first.x - second.x), height: Math.abs(first.y - second.y) };
}

function AnchorHint({ anchor, zoom }: { anchor: ConnectorAnchor; zoom: number }) {
  const { element, contact } = anchor;
  const center = centerOf(element);
  const width = element.width / 2;
  const height = element.height / 2;
  const padding = 5 + 4 / Math.min(zoom, 1);
  const diamondSize = Math.hypot(width, height);
  const diamondWidth = width + padding * diamondSize / Math.max(1, height);
  const diamondHeight = height + padding * diamondSize / Math.max(1, width);
  return <g data-binding-target={element.id} pointerEvents="none" aria-hidden="true">
    <g className="binding-target-halo" transform={'translate(' + center.x + ' ' + center.y + ') rotate(' + element.angle * 180 / Math.PI + ')'}>
      {element.kind === 'ellipse' ? <ellipse rx={width + padding} ry={height + padding} /> :
        element.kind === 'diamond' ? <path d={'M0,' + -diamondHeight + 'L' + diamondWidth + ',0 0,' + diamondHeight + ' ' + -diamondWidth + ',0Z'} /> :
          <rect x={-width - padding} y={-height - padding} width={element.width + 2 * padding} height={element.height + 2 * padding}
            rx={(element.cornerRadius ?? 0) + padding / 2} />}
    </g>
    {connectorPorts(element).map(port => {
      const active = port.side === anchor.side;
      return <circle key={port.side} className={active ? 'binding-anchor' : 'binding-port-preview'}
        data-anchor-port={port.side} data-active={active} data-binding-port={active ? '' : undefined}
        cx={port.contact.x} cy={port.contact.y} r={(active ? 5 : 3.5) / zoom} />;
    })}
    {!anchor.side && <circle className="binding-anchor" data-binding-port cx={contact.x} cy={contact.y} r={4.5 / zoom} />}
  </g>;
}

function selectionAt(scene: Scene, element: SceneElement, single: boolean) {
  const group = element.groupIds.at(-1);
  if (!group || single) {
    const ids = [element.id, ...scene.elements.filter(candidate => candidate.containerId === element.id).map(candidate => candidate.id)];
    return single && group ? new ExactSelection(ids) : new Set(ids);
  }
  return new Set(scene.elements.filter(candidate => candidate.groupIds.includes(group) && !candidate.locked).map(candidate => candidate.id));
}

function gapGuidePath({ axis, from, to, cross }: GapGuide, zoom: number): string {
  const point = (along: number, across: number) => axis === 'x' ? along + ' ' + across : across + ' ' + along;
  const middle = (from + to) / 2;
  const separation = Math.min((to - from) / 5, 2 / zoom);
  const tickSize = 4 / zoom;
  const ticks = [middle - separation, middle + separation]
    .map(mark => 'M' + point(mark, cross - tickSize) + 'L' + point(mark, cross + tickSize));
  return 'M' + point(from, cross) + 'L' + point(to, cross) + ticks.join('');
}

export function Canvas({ scene, codexPreview, tool, temporaryPan, selection, onSelect, onCommit, onDrawComplete, viewport, onViewport, grid, snap, readOnly, newElementStyle, cornerRadius, objectSnap, pointEditor, onEditPoints, onCropImage, onText, editingTextId, onMenu }: Props) {
  const gesture = useRef<Gesture | null>(null);
  const connector = useRef<ConnectorDraft | null>(null);
  const [preview, setPreview] = useState<Scene | null>(null);
  const [gapGuides, setGapGuides] = useState<GapGuide[]>([]);
  const [marquee, setMarquee] = useState<ReturnType<typeof rectangle> | null>(null);
  const [selectedVertex, setSelectedVertex] = useState<number | null>(null);
  const [anchorHint, setAnchorHint] = useState<ConnectorAnchor>();
  const shown = preview ?? scene;
  const staged = preview || editingTextId ? undefined : codexPreview;
  const selected = selectedElements(shown, selection);
  const selectedArrow = selected.find(element => element.kind === 'arrow' && element.style.arrowStyle === 'elbow' &&
    !element.locked && element.points && element.points.length >= 2);
  const editingLine = shown.elements.find(element => element.id === pointEditor && !element.locked && element.points?.length) ??
    (tool === 'select' && selectedArrow && selected.every(element => element.id === selectedArrow.id || element.containerId === selectedArrow.id)
      ? selectedArrow : undefined);
  const editingElbow = editingLine?.kind === 'arrow' && editingLine.style.arrowStyle === 'elbow';
  const bounds = boundsOf(selected);
  const selectionPadding = 5 / viewport.zoom + selected.reduce((halfStroke, element) =>
    Math.max(halfStroke, element.style.strokeWidth / 2), 0);
  const selectionFrame = bounds && {
    x: bounds.x - selectionPadding,
    y: bounds.y - selectionPadding,
    width: bounds.width + 2 * selectionPadding,
    height: bounds.height + 2 * selectionPadding,
  };

  useEffect(() => {
    connector.current = null;
    setPreview(null);
    setAnchorHint(undefined);
  }, [scene.id, scene.mode, tool, readOnly]);

  useEffect(() => {
    if (temporaryPan) setAnchorHint(undefined);
  }, [temporaryPan]);

  useEffect(() => { setSelectedVertex(null); }, [editingLine?.id, scene.id]);

  function point(event: { clientX: number; clientY: number; currentTarget: SVGSVGElement }, screen = false): Point {
    const rect = event.currentTarget.getBoundingClientRect();
    const relative = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    if (screen) return relative;
    return { x: (relative.x - viewport.x) / viewport.zoom, y: (relative.y - viewport.y) / viewport.zoom };
  }

  function snapped(value: Point): Point {
    return snap ? {
      x: Math.round(value.x / gridStep) * gridStep,
      y: Math.round(value.y / gridStep) * gridStep,
    } : value;
  }

  function findElement(value: Point, includeLocked = false) {
    return hitTest(scene, value, 6 / viewport.zoom, includeLocked);
  }

  function eraseThrough(active: Extract<Gesture, { type: 'erase' }>, current: Point): boolean {
    const { previous, ids } = active;
    const dx = current.x - previous.x;
    const dy = current.y - previous.y;
    const steps = Math.ceil(Math.hypot(dx, dy) * viewport.zoom / 6);
    const count = ids.size;
    for (let step = 1; step <= steps; step++) {
      const progress = step / steps;
      const hit = findElement({ x: previous.x + dx * progress, y: previous.y + dy * progress });
      if (hit) ids.add(hit.id);
    }
    active.previous = current;
    return ids.size !== count;
  }

  function creationStyle(kind: Tool): Style {
    return kind === 'arrow' ? newElementStyle : { ...newElementStyle, endHead: 'none' };
  }

  function connectorElement(active: ConnectorDraft, bind = true, startProbe = active.points[0], endProbe = active.points.at(-1)!) {
    const points = [...active.points];
    const last = points.length - 1;
    const arrow = active.tool === 'arrow';
    const style = creationStyle(active.tool);
    const probe = { arrowStyle: style.arrowStyle };
    const start = arrow && bind ? findConnectorAnchor(scene, startProbe, viewport.zoom, points[1], undefined, probe) : undefined;
    const target = arrow && bind ? findConnectorAnchor(scene, endProbe, viewport.zoom, points[last - 1], start?.element.id, probe) : undefined;
    if (start) points[0] = start.point;
    if (target) points[last] = target.point;

    const elbow = arrow && style.arrowStyle === 'elbow';
    if (elbow && last === 1 && !target) points[last] = snapElbowEndpoint(points[last], points[0], elbowSnapPixels / viewport.zoom, undefined, start?.outward);
    const box = pointExtent(points);
    const relative = ({ x, y }: Point) => ({ x: x - box.x, y: y - box.y });
    const element = makeElement(active.tool, scene.mode, box, {
      id: active.id, style,
      startBinding: bindingAt(start, elbow),
      endBinding: bindingAt(target, elbow),
      points: points.map(relative),
      elbowWaypoints: elbow && last > 1 ? points.slice(1, -1).map(relative) : undefined,
    });
    const routed = elbow ? withLinearPoints(element, absolutePoints({ ...element, points: routeBoundArrow(scene, element) })) : element;
    return { element: routed, target };
  }

  function previewConnector(active: ConnectorDraft, extra?: Point, bind = true) {
    const last = active.points.at(-1);
    const points = extra && last && !matches(last, extra) ? [...active.points, extra] : active.points;
    if (points.length < 2) {
      setPreview(null);
      setAnchorHint(active.tool === 'arrow' && bind && last
        ? findConnectorAnchor(scene, last, viewport.zoom, undefined, undefined, { arrowStyle: creationStyle('arrow').arrowStyle }) : undefined);
      return;
    }
    const { element, target } = connectorElement({ ...active, points: points.map(snapped) }, bind, points[0], points.at(-1)!);
    setPreview({ ...scene, elements: [...scene.elements, element] });
    setAnchorHint(target);
  }

  function finishConnector(apply: boolean, bind = true) {
    const active = connector.current;
    connector.current = null;
    setPreview(null);
    setAnchorHint(undefined);
    if (!apply || !active || active.points.length < 2) return;
    const { element } = connectorElement({ ...active, points: active.points.map(snapped) }, bind, active.points[0], active.points.at(-1)!);
    onCommit({ ...scene, elements: [...scene.elements, element] });
    onDrawComplete(element);
  }

  function draft(active: Extract<Gesture, { type: 'draw' }>, end: Point, square: boolean, allowClick = false, bind = true) {
    let target = snapped(end);
    const linear = isConnectorTool(active.tool);
    if (square) {
      const dx = target.x - active.start.x;
      const dy = target.y - active.start.y;
      if (linear) {
        const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
        target = { x: active.start.x + Math.cos(angle) * Math.hypot(dx, dy), y: active.start.y + Math.sin(angle) * Math.hypot(dx, dy) };
      } else {
        const side = Math.max(Math.abs(dx), Math.abs(dy));
        target = { x: active.start.x + Math.sign(dx || 1) * side, y: active.start.y + Math.sign(dy || 1) * side };
      }
    }
    if (isConnectorTool(active.tool)) {
      return connectorElement({ id: active.id, tool: active.tool, points: [active.start, target] }, bind, active.points[0], end);
    }
    if (allowClick && active.tool !== 'freedraw' && Math.hypot(target.x - active.start.x, target.y - active.start.y) < 3) {
      target = { x: active.start.x + 120, y: active.start.y + 76 };
    }
    const samples = active.tool === 'freedraw' ? [...active.points, end] : [];
    const box = samples.length ? pointExtent(samples) : rectangle(active.start, target);
    const points = samples.length ? samples.map(sample => ({ x: sample.x - box.x, y: sample.y - box.y })) : undefined;
    const element = makeElement(active.tool, scene.mode, box, {
      id: active.id, style: creationStyle(active.tool), points,
      cornerRadius: active.tool === 'rectangle' ? cornerRadius : undefined,
    });
    return { element, target: undefined };
  }

  function transform(active: Extract<Gesture, { type: 'transform' }>, at: Point, constrain: boolean) {
    const box = active.bounds;
    if (active.handle === 'rotation') {
      const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const target = snapped(at);
      const angle = Math.atan2(target.y - center.y, target.x - center.x) - Math.atan2(active.start.y - center.y, active.start.x - center.x);
      const rotation = constrain ? Math.round(angle / (Math.PI / 12)) * Math.PI / 12 : angle;
      return rotateElements(active.scene, active.ids, center, rotation);
    }
    const west = active.handle.includes('w');
    const north = active.handle.includes('n');
    const opposite = { x: west ? box.x + box.width : box.x, y: north ? box.y + box.height : box.y };
    const corner = snapped({
      x: (west ? box.x : box.x + box.width) + at.x - active.start.x,
      y: (north ? box.y : box.y + box.height) + at.y - active.start.y,
    });
    let width = Math.max(3, west ? opposite.x - corner.x : corner.x - opposite.x);
    let height = Math.max(3, north ? opposite.y - corner.y : corner.y - opposite.y);
    if (constrain || selectedElements(active.scene, active.ids).every(element => element.kind === 'image')) {
      const aspect = Math.max(3, box.width) / Math.max(3, box.height);
      if (width / height > aspect) height = width / aspect;
      else width = height * aspect;
    }
    return resizeWithBoundText(active.scene, active.ids, box, { x: west ? opposite.x - width : opposite.x, y: north ? opposite.y - height : opposite.y, width, height });
  }

  function movement(active: Extract<Gesture, { type: 'move' }>, at: Point): { delta: Point; guides: GapGuide[] } {
    const delta = snapped({ x: at.x - active.start.x, y: at.y - active.start.y });
    const guides: GapGuide[] = [];
    const alignArrows = (offset: Point) => snapElbowMovement(active.scene, active.ids, offset, elbowSnapPixels / viewport.zoom);
    if (!objectSnap) return { delta: alignArrows(delta), guides };
    const chosen = selectedElements(active.scene, active.ids);
    const moving = boundsOf(chosen);
    if (!moving) return { delta, guides };
    const tolerance = 7 / viewport.zoom;
    let dx = tolerance;
    let dy = dx;
    let correctionX = 0;
    let correctionY = 0;
    const offsets = [0, 0.5, 1];
    for (const element of active.scene.elements) {
      if (active.ids.has(element.id)) continue;
      for (const current of offsets) {
        for (const target of offsets) {
          const x = element.x + element.width * target - (moving.x + moving.width * current + delta.x);
          const y = element.y + element.height * target - (moving.y + moving.height * current + delta.y);
          if (Math.abs(x) < dx) { dx = Math.abs(x); correctionX = x; }
          if (Math.abs(y) < dy) { dy = Math.abs(y); correctionY = y; }
        }
      }
    }
    const looseObjects = chosen.filter(item => !item.locked && !item.containerId);
    if (looseObjects.length && looseObjects.every(item => item.kind !== 'arrow' && item.kind !== 'line')) {
      const selected = new Set(chosen.map(item => item.id));
      const anchors = active.scene.elements.filter(item => !selected.has(item.id) && !item.containerId &&
        item.kind !== 'arrow' && item.kind !== 'line');
      const fixed = arrangementBounds({ ...active.scene, elements: anchors }, new Set(anchors.map(item => item.id)));
      const outline = boundsOf(looseObjects)!;
      const matches = matchSpacingGaps({ ...outline, x: outline.x + delta.x, y: outline.y + delta.y }, fixed, tolerance);
      if (matches.x && Math.abs(matches.x.offset) <= dx) {
        correctionX = matches.x.offset;
        guides.push(...matches.x.guides);
      }
      if (matches.y && Math.abs(matches.y.offset) <= dy) {
        correctionY = matches.y.offset;
        guides.push(...matches.y.guides);
      }
    }
    return { delta: alignArrows({ x: delta.x + correctionX, y: delta.y + correctionY }), guides };
  }

  function updateLine(element: SceneElement): Scene {
    return { ...scene, elements: scene.elements.map(item => item.id === element.id ? element :
      item.containerId === element.id && item.kind === 'text' ? positionLabel(item, element) : item) };
  }

  function moveElbowSegment(active: Extract<Gesture, { type: 'elbow-segment' }>, at: Point): Scene {
    const { element, index, start } = active;
    const points = absolutePoints(element);
    const first = points[index];
    const last = points[index + 1];
    const forward = segmentAxis(first, last);
    const across = forward === 'x' ? 'y' : 'x';
    const delta = rotated({ x: at.x - start.x, y: at.y - start.y }, { x: 0, y: 0 }, -element.angle);
    const proposed = snapped({ ...first, [across]: first[across] + delta[across] })[across];
    const adjacent = [(points[index - 1] ?? first)[across], (points[index + 2] ?? last)[across]];
    const nearest = Math.abs(adjacent[0] - proposed) <= Math.abs(adjacent[1] - proposed) ? adjacent[0] : adjacent[1];
    const track = Math.abs(proposed - nearest) <= elbowSnapPixels / viewport.zoom ? nearest : proposed;
    if (track === first[across] && track === last[across]) return scene;
    const movedFirst = { ...first, [across]: track };
    const movedLast = { ...last, [across]: track };
    const before = points.slice(0, index);
    const after = points.slice(index + 2);
    const length = last[forward] - first[forward];
    const lead = Math.sign(length) * Math.min(24, Math.abs(length) / (points.length === 2 ? 3 : 2));
    // Bound endpoints need an outward approach. Free endpoints can reach the track directly.
    if (!before.length) {
      before.push(first);
      if (element.startBinding) {
        movedFirst[forward] += lead;
        before.push({ ...first, [forward]: movedFirst[forward] });
      }
    }
    if (!after.length) {
      if (element.endBinding) {
        movedLast[forward] -= lead;
        after.push({ ...last, [forward]: movedLast[forward] });
      }
      after.push(last);
    }
    const route = simplifyElbowPath(elbowPoints([...before, movedFirst, movedLast, ...after]));
    const retained = absoluteElbowWaypoints(element).filter(point => !matches(point, first) && !matches(point, last));
    const pins = [...retained, movedFirst, movedLast];
    const waypoints = route.slice(1, -1).filter(point => pins.some(pin => matches(point, pin)));
    return updateLine(withLinearPoints(element, route, waypoints));
  }

  function releaseElbowSegment(element: SceneElement, segment: number) {
    const { points, elbowWaypoints } = element;
    if (!points || !elbowWaypoints?.length) return;
    const remaining = removeElbowWaypoints(points, elbowWaypoints, segment);
    if (remaining === elbowWaypoints) return;
    const updated = { ...element, elbowWaypoints: remaining.length ? [...remaining] : undefined };
    const route = routeBoundArrow(scene, updated);
    onCommit(updateLine(withLinearPoints(updated, absolutePoints({ ...updated, points: route }))));
  }

  function moveLinePoint(active: Extract<Gesture, { type: 'point' }>, at: Point, bind = true) {
    const { element, index } = active;
    const points = absolutePoints(element);
    const last = points.length - 1;
    const endpoint = index === 0 || index === last;
    const arrow = element.kind === 'arrow';
    const existingOpposite = index === 0 ? element.endBinding : element.startBinding;
    const neighbor = points[index === 0 ? 1 : last - 1];
    const toward = neighbor && rotated(neighbor, centerOf(element), element.angle);
    const anchor = arrow && bind && endpoint
      ? findConnectorAnchor(scene, at, viewport.zoom, toward, existingOpposite?.elementId, { arrowStyle: element.style.arrowStyle }) : undefined;
    const target = anchor?.point ?? snapped(at);
    const local = element.angle ? rotated(target, centerOf(element), -element.angle) : target;
    const original = points[index];
    if (!original) return { next: scene, anchor: undefined };
    const elbow = arrow && element.style.arrowStyle === 'elbow';
    let position = local;
    if (elbow && endpoint && !anchor && !element.elbowWaypoints?.length) {
      const opposite = points[index === 0 ? last : 0];
      const shape = existingOpposite && scene.elements.find(item => item.id === existingOpposite.elementId);
      const normal = shape && connectorOutward(shape, rotated(opposite, centerOf(element), element.angle));
      const outward = normal && rotated(normal, { x: 0, y: 0 }, -element.angle);
      position = snapElbowEndpoint(local, opposite, elbowSnapPixels / viewport.zoom, undefined, outward);
    }
    if (arrow && endpoint) {
      const route = elbow ? [
        index === 0 ? position : points[0], ...absoluteElbowWaypoints(element), index === last ? position : points[last],
      ] : moveConnectorEnds(points, index === 0 ? position : undefined, index === last ? position : undefined);
      const updated = {
        ...withLinearPoints(element, route),
        startBinding: index === 0 ? bindingAt(anchor, elbow, element.startBinding) : element.startBinding,
        endBinding: index === last ? bindingAt(anchor, elbow, element.endBinding) : element.endBinding,
      };
      const rerouted = elbow ? withLinearPoints(updated, absolutePoints({ ...updated, points: routeBoundArrow(scene, updated) })) : updated;
      return { next: updateLine(rerouted), anchor };
    }
    points[index] = position;
    if (isClosedLine(element) && (index === 0 || index === points.length - 1)) {
      points[0] = position;
      points[points.length - 1] = position;
    }
    const updated = {
      ...withLinearPoints(element, points),
      startBinding: index === 0 ? undefined : element.startBinding,
      endBinding: index === points.length - 1 ? undefined : element.endBinding,
    };
    return { next: updateLine(updated), anchor: undefined };
  }

  function removeLinePoint(index: number) {
    if (!editingLine || editingElbow || (editingLine.points?.length ?? 0) <= 2) return;
    const points = absolutePoints(editingLine);
    if (!points[index]) return;
    if (isClosedLine(editingLine)) {
      if (points.length <= 4) return;
      const vertex = index === points.length - 1 ? 0 : index;
      points.pop();
      points.splice(vertex, 1);
      points.push(points[0]);
    } else points.splice(index, 1);
    onCommit(updateLine({
      ...withLinearPoints(editingLine, points),
      startBinding: index === 0 ? undefined : editingLine.startBinding,
      endBinding: index === points.length ? undefined : editingLine.endBinding,
    }));
    setSelectedVertex(null);
  }

  function pointerDown(event: ReactPointerEvent<SVGSVGElement>) {
    if (event.button !== 0 && event.button !== 1) return;
    event.currentTarget.focus();
    const start = point(event);
    if (event.button === 1 || temporaryPan || tool === 'hand' || readOnly) {
      gesture.current = { type: 'pan', start: point(event, true), viewport };
    } else if (tool === 'text') {
      event.preventDefault();
      gesture.current = { type: 'text', start: snapped(start) };
    } else if (tool === 'select') {
      const targetData = event.target instanceof SVGElement ? event.target.dataset : undefined;
      const bend = targetData?.elbowSegment;
      if (editingLine && editingElbow && bend !== undefined) {
        gesture.current = { type: 'elbow-segment', index: Number(bend), start, element: editingLine };
        setSelectedVertex(null);
        event.currentTarget.setPointerCapture(event.pointerId);
        return;
      }
      const segment = targetData?.segmentIndex;
      if (editingLine && segment !== undefined) {
        const index = Number(segment);
        const points = [...(editingLine.points ?? [])];
        const previous = points[index - 1];
        const next = points[index];
        if (!previous || !next) return;
        points.splice(index, 0, { x: (previous.x + next.x) / 2, y: (previous.y + next.y) / 2 });
        gesture.current = { type: 'point', index, start, element: { ...editingLine, points }, inserted: true };
        setSelectedVertex(index);
        event.currentTarget.setPointerCapture(event.pointerId);
        return;
      }
      const index = targetData?.pointIndex;
      if (editingLine && index !== undefined) {
        gesture.current = { type: 'point', index: Number(index), start, element: editingLine };
        setSelectedVertex(Number(index));
        event.currentTarget.setPointerCapture(event.pointerId);
        return;
      }
      const handle = event.target instanceof SVGElement ? event.target.dataset.handle : undefined;
      if (handle && bounds) {
        gesture.current = { type: 'transform', handle, start, bounds, scene, ids: selection };
        event.currentTarget.setPointerCapture(event.pointerId);
        return;
      }
      const element = findElement(start);
      if (element && !element.locked) {
        const isolate = event.ctrlKey || event.metaKey;
        const selectedIndividually = selection instanceof ExactSelection && selection.has(element.id);
        const ids = selectionAt(scene, element, isolate || selectedIndividually);
        const preserve = event.shiftKey || (!isolate && selection.has(element.id));
        const existing = preserve ? selectedElements(scene, selection).map(item => item.id) : [];
        const exact = ids instanceof ExactSelection || (preserve && selection instanceof ExactSelection);
        const updated = exact ? new ExactSelection(existing) : new Set(existing);
        const picked = exact && !(ids instanceof ExactSelection)
          ? selectedElements(scene, ids).map(item => item.id) : ids;
        for (const id of picked) {
          if (event.shiftKey && updated.has(id)) updated.delete(id);
          else updated.add(id);
        }
        onSelect(updated);
        gesture.current = { type: 'move', start, scene, ids: updated, clickIds: event.shiftKey ? undefined : ids };
      } else {
        const existing = event.shiftKey && selection instanceof ExactSelection
          ? new ExactSelection(selection) : new Set(event.shiftKey ? selection : []);
        onSelect(existing);
        gesture.current = { type: 'marquee', start, existing };
      }
    } else if (tool === 'eraser') {
      const element = findElement(start);
      const ids = new Set(element ? [element.id] : []);
      gesture.current = { type: 'erase', previous: start, ids };
      if (element) setPreview(withoutElements(scene, ids));
    } else if (tool !== 'image') {
      gesture.current = { type: 'draw', id: crypto.randomUUID(), start: snapped(start), points: [start], tool };
    }
    if (gesture.current) event.currentTarget.setPointerCapture(event.pointerId);
  }

  function pointerMove(event: ReactPointerEvent<SVGSVGElement>) {
    const active = gesture.current;
    const current = point(event);
    const provisional = connector.current;
    const bind = !event.ctrlKey && !event.metaKey;
    if (!active) {
      if (provisional && !temporaryPan) previewConnector(provisional, current, bind);
      else if (tool === 'arrow' && bind && !temporaryPan && !readOnly) {
        setAnchorHint(findConnectorAnchor(scene, current, viewport.zoom, undefined, undefined, {
          arrowStyle: creationStyle('arrow').arrowStyle, hover: true,
        }));
      }
      else setAnchorHint(undefined);
      return;
    }
    if (active.type === 'pan') {
      const screen = point(event, true);
      onViewport({ ...active.viewport, x: active.viewport.x + screen.x - active.start.x, y: active.viewport.y + screen.y - active.start.y });
    } else if (active.type === 'move') {
      const { delta, guides } = movement(active, current);
      setGapGuides(guides);
      setPreview(moveElements(active.scene, active.ids, delta));
    } else if (active.type === 'transform') {
      setPreview(transform(active, current, event.shiftKey));
    } else if (active.type === 'elbow-segment') {
      setPreview(moveElbowSegment(active, current));
    } else if (active.type === 'point') {
      const { next, anchor } = moveLinePoint(active, current, bind);
      setPreview(next);
      setAnchorHint(anchor);
    } else if (active.type === 'draw') {
      if (provisional) previewConnector(provisional, current, bind);
      else {
        if (active.tool === 'freedraw') active.points.push(current);
        const { element, target } = draft(active, current, event.shiftKey, false, bind);
        setPreview({ ...scene, elements: [...scene.elements, element] });
        setAnchorHint(target);
      }
    } else if (active.type === 'marquee') {
      setMarquee(rectangle(active.start, current));
    } else if (active.type === 'erase' && eraseThrough(active, current)) {
      setPreview(withoutElements(scene, active.ids));
    }
  }

  function pointerUp(event: ReactPointerEvent<SVGSVGElement>) {
    const active = gesture.current;
    gesture.current = null;
    setPreview(null);
    setMarquee(null);
    setGapGuides([]);
    setAnchorHint(undefined);
    if (!active) return;
    const current = point(event);
    const bind = !event.ctrlKey && !event.metaKey;
    if (active.type === 'move') {
      const { delta } = movement(active, current);
      if (Math.hypot(current.x - active.start.x, current.y - active.start.y) < 3 / viewport.zoom) {
        if (active.clickIds) onSelect(active.clickIds);
      } else if (Math.hypot(delta.x, delta.y) > 1 && active.ids.size) {
        onCommit(moveElements(active.scene, active.ids, delta));
      }
    } else if (active.type === 'transform') {
      if (Math.hypot(current.x - active.start.x, current.y - active.start.y) > 1) onCommit(transform(active, current, event.shiftKey));
    } else if (active.type === 'elbow-segment') {
      const next = moveElbowSegment(active, current);
      if (next !== scene) onCommit(next);
    } else if (active.type === 'point') {
      if (active.inserted || Math.hypot(current.x - active.start.x, current.y - active.start.y) > 1) {
        const { next } = moveLinePoint(active, current, bind);
        onCommit(next);
        if (active.index === (active.element.points?.length ?? 0) - 1) {
          const path = next.elements.find(element => element.id === active.element.id)?.points;
          if (path) setSelectedVertex(path.length - 1);
        }
      }
    } else if (active.type === 'text') {
      onText?.(active.start);
    } else if (active.type === 'draw') {
      if (isConnectorTool(active.tool) && (connector.current || Math.hypot(current.x - active.points[0].x, current.y - active.points[0].y) < 5 / viewport.zoom)) {
        const pending = connector.current ?? { id: active.id, tool: active.tool, points: [] };
        const target = current;
        const first = pending.points[0];
        if (pending.tool === 'line' && pending.points.length >= 3 &&
          Math.hypot(snapped(target).x - snapped(first).x, snapped(target).y - snapped(first).y) < 10 / viewport.zoom) {
          pending.points.push(first);
          connector.current = pending;
          finishConnector(true);
          return;
        }
        const previous = pending.points.at(-1);
        if (!previous || Math.hypot(target.x - previous.x, target.y - previous.y) >= 2 / viewport.zoom) pending.points.push(target);
        connector.current = pending;
        previewConnector(pending, undefined, bind);
        return;
      }
      const { element } = draft(active, current, event.shiftKey, true, bind);
      onCommit({ ...scene, elements: [...scene.elements, element] });
      onDrawComplete(element);
    } else if (active.type === 'erase') {
      eraseThrough(active, current);
      if (active.ids.size) {
        onCommit(withoutElements(scene, active.ids));
        onSelect(new Set([...selection].filter(id => !active.ids.has(id))));
      }
    } else if (active.type === 'marquee') {
      const box = rectangle(active.start, current);
      const enclosed = scene.elements.filter(element => {
        if (element.locked) return false;
        const bounds = boundsOf([element])!;
        return bounds.x >= box.x && bounds.y >= box.y &&
          bounds.x + bounds.width <= box.x + box.width && bounds.y + bounds.height <= box.y + box.height;
      });
      const hits = new Set(enclosed.map(element => element.id));
      onSelect(active.existing instanceof ExactSelection
        ? new ExactSelection([...active.existing, ...selectedElements(scene, hits).map(element => element.id)])
        : new Set([...active.existing, ...hits]));
    }
  }

  function cancelPointer() {
    gesture.current = null;
    setPreview(null);
    setMarquee(null);
    setGapGuides([]);
    setAnchorHint(undefined);
  }

  function wheel(event: WheelEvent<SVGSVGElement>) {
    if (!event.ctrlKey && !event.metaKey) {
      onViewport({ ...viewport, x: viewport.x - event.deltaX, y: viewport.y - event.deltaY });
      return;
    }
    const pointer = point(event, true);
    const local = point(event);
    const zoom = limitZoom(viewport.zoom * Math.exp(-event.deltaY / 500));
    onViewport({ zoom, x: pointer.x - local.x * zoom, y: pointer.y - local.y * zoom });
  }

  const screenGridStep = gridStep * viewport.zoom;
  const gridGap = Math.ceil(5 / screenGridStep) * screenGridStep;
  return (
    <svg
      className="drawing-canvas"
      aria-label="Drawing canvas"
      role="application"
      data-tool={temporaryPan ? 'hand' : tool}
      tabIndex={0}
      style={{
        backgroundColor: shown.background,
        backgroundImage: grid ? 'radial-gradient(circle, #a9b5a666 1px, transparent 1px)' : undefined,
        backgroundSize: grid ? gridGap + 'px ' + gridGap + 'px' : undefined,
        backgroundPosition: grid ? `${viewport.x - gridGap / 2}px ${viewport.y - gridGap / 2}px` : undefined,
      }}
      onPointerDown={pointerDown}
      onPointerMove={pointerMove}
      onPointerUp={pointerUp}
      onPointerCancel={cancelPointer}
      onPointerLeave={() => { if (!gesture.current) setAnchorHint(undefined); }}
      onKeyDown={event => {
        if (connector.current && ['Enter', 'Escape'].includes(event.key)) {
          event.preventDefault();
          finishConnector(event.key === 'Enter', !event.ctrlKey && !event.metaKey);
        } else if (!readOnly && editingLine && !editingElbow && selectedVertex !== null && ['Delete', 'Backspace'].includes(event.key)) {
          event.preventDefault();
          removeLinePoint(selectedVertex);
        }
      }}
      onDoubleClick={event => {
        if (connector.current) {
          event.preventDefault();
          finishConnector(true, !event.ctrlKey && !event.metaKey);
          return;
        }
        if (readOnly || tool !== 'select') return;
        const at = point(event);
        const modifier = event.ctrlKey || event.metaKey;
        if (editingElbow && editingLine && !modifier && !event.altKey) {
          const segment = elbowMidpointAt(editingLine, at, viewport.zoom);
          if (segment >= 0) {
            event.preventDefault();
            releaseElbowSegment(editingLine, segment);
            return;
          }
        }
        const element = findElement(at, true);
        if (element?.locked) return;
        if (element?.kind === 'image') {
          onCropImage?.(element);
        } else if (element?.kind === 'line' || (element?.kind === 'arrow' && modifier)) {
          onEditPoints?.(element.id);
        } else if (!modifier && (!element || element.kind === 'text' || acceptsLabel(element))) {
          onText?.(at, event.altKey && element && acceptsLabel(element) ? undefined : element);
        }
      }}
      onWheel={wheel}
      onContextMenu={event => {
        event.preventDefault();
        if (connector.current) finishConnector(false);
        const at = point(event);
        onMenu?.({ x: event.clientX, y: event.clientY }, at, findElement(at, true));
      }}
    >
      <g transform={'translate(' + viewport.x + ' ' + viewport.y + ') scale(' + viewport.zoom + ')'}>
        {staged ? (
          <g data-codex-preview="" pointerEvents="none" aria-hidden="true">
            <SceneArtwork scene={staged} />
          </g>
        ) : <SceneArtwork scene={shown} elements={editingTextId ? shown.elements.filter(element => element.id !== editingTextId) : undefined} />}
        {gapGuides.map((guide, index) => <path key={guide.axis + index} data-gap-guide={guide.axis}
          d={gapGuidePath(guide, viewport.zoom)} fill="none" stroke="#ff5d6e" strokeWidth="1"
          vectorEffect="non-scaling-stroke" pointerEvents="none" />)}
        {selectionFrame && !readOnly && !editingLine && <>
          <rect className="selection-outline" {...selectionFrame} />
          {tool === 'select' && <>
            {(['nw', 'ne', 'sw', 'se'] as const).map(handle => <rect key={handle} className="transform-handle" data-handle={handle}
              x={selectionFrame.x + (handle.endsWith('e') ? selectionFrame.width : 0) - 4 / viewport.zoom}
              y={selectionFrame.y + (handle.startsWith('s') ? selectionFrame.height : 0) - 4 / viewport.zoom}
              width={8 / viewport.zoom} height={8 / viewport.zoom} rx={1 / viewport.zoom} />)}
            <line className="selection-outline" x1={selectionFrame.x + selectionFrame.width / 2} x2={selectionFrame.x + selectionFrame.width / 2}
              y1={selectionFrame.y} y2={selectionFrame.y - 15 / viewport.zoom} />
            <circle className="transform-handle" data-handle="rotation" cx={selectionFrame.x + selectionFrame.width / 2}
              cy={selectionFrame.y - 20 / viewport.zoom} r={4 / viewport.zoom} />
          </>}
        </>}
        {editingLine && !readOnly && editingLine.points?.map((next, index, points) => {
          const previous = points[index - 1];
          const minimum = editingElbow ? elbowHandleMinimumLength : 22;
          if (!previous || Math.hypot(next.x - previous.x, next.y - previous.y) < minimum / viewport.zoom) return null;
          const unrotated = { x: editingLine.x + (next.x + previous.x) / 2, y: editingLine.y + (next.y + previous.y) / 2 };
          const at = editingLine.angle ? rotated(unrotated, centerOf(editingLine), editingLine.angle) : unrotated;
          if (editingElbow) {
            const screenEnd = rotated(next, previous, editingLine.angle);
            const axis = segmentAxis(previous, screenEnd);
            const pinned = isPinnedElbowSegment(points, editingLine.elbowWaypoints ?? [], index - 1);
            return <circle key={index} className="transform-handle elbow-segment-handle" data-elbow-segment={index - 1}
              data-axis={axis} data-pinned={pinned} cx={at.x} cy={at.y} r={elbowHandleRadius / viewport.zoom}>
              <title>{pinned ? 'Drag to move this bend. Double-click to remove it.' : 'Drag to add or move a bend.'}</title>
            </circle>;
          }
          return <circle className="transform-handle segment-handle" key={index} data-segment-index={index} cx={at.x} cy={at.y} r={4 / viewport.zoom} />;
        })}
        {editingLine && !readOnly && editingLine.points?.map((point, index) => {
          if (editingElbow && index !== 0 && index !== editingLine.points!.length - 1) return null;
          if (isClosedLine(editingLine) && index === editingLine.points!.length - 1) return null;
          const unrotated = { x: editingLine.x + point.x, y: editingLine.y + point.y };
          const at = editingLine.angle ? rotated(unrotated, centerOf(editingLine), editingLine.angle) : unrotated;
          return <circle className="transform-handle point-handle" key={index} data-point-index={index}
            data-active={selectedVertex === index} cx={at.x} cy={at.y} r={5 / viewport.zoom} />;
        })}
        {anchorHint && <AnchorHint anchor={anchorHint} zoom={viewport.zoom} />}
        {marquee && <rect className="selection-marquee" {...marquee} />}
      </g>
    </svg>
  );
}
