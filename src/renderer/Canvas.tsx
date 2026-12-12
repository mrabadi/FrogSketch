import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, WheelEvent } from 'react';
import { boundsOf, centerOf, elbowPoints, hitTest, isClosedLine, makeElement, modeStyle, moveElements, rotated, selectedElements } from '../core/scene';
import type { Bounds, Point, Scene, SceneElement, Style } from '../core/scene';
import { SceneArtwork } from './Diagram';
import { acceptsLabel } from './editorText';
import { resizeElements, rotateElements, withoutElements } from './editorActions';
import { positionLabel } from './editorText';
import type { Tool } from './tools';

export type Viewport = { x: number; y: number; zoom: number };
export const initialViewport: Viewport = { x: 0, y: 0, zoom: 1 };
export const limitZoom = (value: number) => Math.min(4, Math.max(0.15, value));

type Gesture =
  | { type: 'pan'; start: Point; viewport: Viewport }
  | { type: 'move'; start: Point; scene: Scene; ids: Set<string>; clickIds?: Set<string> }
  | { type: 'draw'; id: string; start: Point; points: Point[]; tool: Exclude<Tool, 'select' | 'hand' | 'text' | 'image' | 'eraser'> }
  | { type: 'marquee'; start: Point; existing: Set<string> }
  | { type: 'transform'; handle: string; start: Point; bounds: Bounds; scene: Scene; ids: ReadonlySet<string> }
  | { type: 'point'; index: number; start: Point; element: SceneElement; inserted?: boolean }
  | { type: 'text'; start: Point }
  | { type: 'erase'; ids: Set<string> };

type Props = {
  scene: Scene;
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
  styleOverrides?: Partial<Style>;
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

function withLinearPoints(element: SceneElement, points: Point[]): SceneElement {
  const box = pointExtent(points);
  const pivot = centerOf(box);
  const corrected = element.angle ? rotated(pivot, centerOf(element), element.angle) : pivot;
  return {
    ...element, ...box,
    x: box.x + corrected.x - pivot.x,
    y: box.y + corrected.y - pivot.y,
    points: points.map(point => ({ x: point.x - box.x, y: point.y - box.y })),
  };
}

function rectangle(first: Point, second: Point) {
  return { x: Math.min(first.x, second.x), y: Math.min(first.y, second.y), width: Math.abs(first.x - second.x), height: Math.abs(first.y - second.y) };
}

function selectionAt(scene: Scene, element: SceneElement, single: boolean) {
  const group = element.groupIds.at(-1);
  if (!group || single) {
    return new Set([element.id, ...scene.elements.filter(candidate => candidate.frameId === element.id || candidate.containerId === element.id).map(candidate => candidate.id)]);
  }
  return new Set(scene.elements.filter(candidate => candidate.groupIds.includes(group) && !candidate.locked).map(candidate => candidate.id));
}

export function Canvas({ scene, tool, temporaryPan, selection, onSelect, onCommit, onDrawComplete, viewport, onViewport, grid, snap, readOnly, styleOverrides, cornerRadius, objectSnap, pointEditor, onEditPoints, onCropImage, onText, editingTextId, onMenu }: Props) {
  const gesture = useRef<Gesture | null>(null);
  const connector = useRef<ConnectorDraft | null>(null);
  const [preview, setPreview] = useState<Scene | null>(null);
  const [marquee, setMarquee] = useState<ReturnType<typeof rectangle> | null>(null);
  const [selectedVertex, setSelectedVertex] = useState<number | null>(null);
  const shown = preview ?? scene;
  const editingLine = shown.elements.find(element => element.id === pointEditor && element.points?.length);
  const bounds = boundsOf(selectedElements(shown, selection));

  useEffect(() => {
    connector.current = null;
    setPreview(null);
  }, [scene.id, scene.mode, tool, readOnly]);

  useEffect(() => { setSelectedVertex(null); }, [pointEditor, scene.id]);

  function point(event: { clientX: number; clientY: number; currentTarget: SVGSVGElement }, screen = false): Point {
    const rect = event.currentTarget.getBoundingClientRect();
    const relative = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    if (screen) return relative;
    return { x: (relative.x - viewport.x) / viewport.zoom, y: (relative.y - viewport.y) / viewport.zoom };
  }

  function snapped(value: Point): Point {
    return snap ? { x: Math.round(value.x / 20) * 20, y: Math.round(value.y / 20) * 20 } : value;
  }

  function findElement(value: Point, includeLocked = false) {
    return hitTest(scene, value, 6 / viewport.zoom, includeLocked);
  }

  function port(element: SceneElement, other: Point): Point {
    const center = centerOf(element);
    const local = element.angle ? rotated(other, center, -element.angle) : other;
    const dx = local.x - center.x;
    const dy = local.y - center.y;
    const horizontal = Math.abs(dx) / Math.max(1, element.width) >= Math.abs(dy) / Math.max(1, element.height);
    const anchor = horizontal ? { x: center.x + Math.sign(dx || 1) * element.width / 2, y: center.y }
      : { x: center.x, y: center.y + Math.sign(dy || 1) * element.height / 2 };
    return element.angle ? rotated(anchor, center, element.angle) : anchor;
  }

  function frameFor(box: Bounds) {
    return scene.elements.findLast(element =>
      element.kind === 'frame' && box.x >= element.x && box.y >= element.y &&
      box.x + box.width <= element.x + element.width && box.y + box.height <= element.y + element.height);
  }

  function creationStyle(kind: Tool): Style {
    const defaults = modeStyle(scene.mode);
    return { ...defaults, ...styleOverrides, endHead: styleOverrides?.endHead ?? (kind === 'arrow' ? defaults.endHead : 'none') };
  }

  function connectorElement(active: ConnectorDraft) {
    const points = [...active.points];
    const last = points.length - 1;
    const arrow = active.tool === 'arrow';
    const startShape = arrow ? findElement(points[0]) : undefined;
    const endShape = arrow ? findElement(points[last]) : undefined;
    const startBinding = startShape && startShape.kind !== 'frame' ? { elementId: startShape.id } : undefined;
    const endBinding = endShape && endShape.id !== startShape?.id && endShape.kind !== 'frame' ? { elementId: endShape.id } : undefined;
    if (startShape && startBinding) points[0] = port(startShape, points[1]);
    if (endShape && endBinding) points[last] = port(endShape, points[last - 1]);

    const style = creationStyle(active.tool);
    const route = arrow && style.arrowStyle === 'elbow' ? elbowPoints(points) : points;
    const box = pointExtent(route);
    return makeElement(active.tool, scene.mode, box, {
      id: active.id, style, startBinding, endBinding, frameId: frameFor(box)?.id,
      points: route.map(point => ({ x: point.x - box.x, y: point.y - box.y })),
    });
  }

  function previewConnector(active: ConnectorDraft, extra?: Point) {
    const last = active.points.at(-1);
    const points = extra && last && !matches(last, extra) ? [...active.points, extra] : active.points;
    setPreview(points.length > 1 ? { ...scene, elements: [...scene.elements, connectorElement({ ...active, points })] } : null);
  }

  function finishConnector(apply: boolean) {
    const active = connector.current;
    connector.current = null;
    setPreview(null);
    if (!apply || !active || active.points.length < 2) return;
    const element = connectorElement(active);
    onCommit({ ...scene, elements: [...scene.elements, element] });
    onDrawComplete(element);
  }

  function draft(active: Extract<Gesture, { type: 'draw' }>, end: Point, square: boolean, allowClick = false) {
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
    if (isConnectorTool(active.tool)) return connectorElement({ id: active.id, tool: active.tool, points: [active.start, target] });
    if (allowClick && active.tool !== 'freedraw' && Math.hypot(target.x - active.start.x, target.y - active.start.y) < 3) {
      target = { x: active.start.x + 120, y: active.start.y + 76 };
    }
    const samples = active.tool === 'freedraw' ? [...active.points, end] : [];
    const box = samples.length ? pointExtent(samples) : rectangle(active.start, target);
    const points = samples.length ? samples.map(sample => ({ x: sample.x - box.x, y: sample.y - box.y })) : undefined;
    return makeElement(active.tool, scene.mode, box, {
      id: active.id, style: creationStyle(active.tool), points,
      frameId: active.tool === 'frame' ? undefined : frameFor(box)?.id,
      cornerRadius: active.tool === 'rectangle' ? cornerRadius : undefined,
    });
  }

  function transform(active: Extract<Gesture, { type: 'transform' }>, at: Point, constrain: boolean) {
    const box = active.bounds;
    if (active.handle === 'rotation') {
      const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const angle = Math.atan2(at.y - center.y, at.x - center.x) - Math.atan2(active.start.y - center.y, active.start.x - center.x);
      const rotation = constrain ? Math.round(angle / (Math.PI / 12)) * Math.PI / 12 : angle;
      return rotateElements(active.scene, active.ids, center, rotation);
    }
    const west = active.handle.includes('w');
    const north = active.handle.includes('n');
    const opposite = { x: west ? box.x + box.width : box.x, y: north ? box.y + box.height : box.y };
    let width = Math.max(3, west ? opposite.x - at.x : at.x - opposite.x);
    let height = Math.max(3, north ? opposite.y - at.y : at.y - opposite.y);
    if (constrain || selectedElements(active.scene, active.ids).every(element => element.kind === 'image')) {
      const aspect = Math.max(3, box.width) / Math.max(3, box.height);
      if (width / height > aspect) height = width / aspect;
      else width = height * aspect;
    }
    return resizeElements(active.scene, active.ids, box, { x: west ? opposite.x - width : opposite.x, y: north ? opposite.y - height : opposite.y, width, height });
  }

  function movement(active: Extract<Gesture, { type: 'move' }>, at: Point) {
    const delta = snapped({ x: at.x - active.start.x, y: at.y - active.start.y });
    if (!objectSnap) return delta;
    const moving = boundsOf(selectedElements(active.scene, active.ids));
    if (!moving) return delta;
    let dx = 7 / viewport.zoom;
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
    return { x: delta.x + correctionX, y: delta.y + correctionY };
  }

  function updateLine(element: SceneElement): Scene {
    return { ...scene, elements: scene.elements.map(item => item.id === element.id ? element :
      item.containerId === element.id && item.kind === 'text' ? positionLabel(item, element) : item) };
  }

  function moveLinePoint(active: Extract<Gesture, { type: 'point' }>, at: Point): Scene {
    const { element, index } = active;
    const points = absolutePoints(element);
    const position = element.angle ? rotated(at, centerOf(element), -element.angle) : at;
    const original = points[index];
    if (!original) return scene;
    const elbow = element.kind === 'arrow' && element.style.arrowStyle === 'elbow';
    if (elbow) {
      for (const adjacent of [index - 1, index + 1]) {
        if (adjacent <= 0 || adjacent >= points.length - 1) continue;
        const neighbor = points[adjacent];
        if (neighbor.x === original.x) neighbor.x = position.x;
        if (neighbor.y === original.y) neighbor.y = position.y;
      }
    }
    points[index] = position;
    if (isClosedLine(element) && (index === 0 || index === points.length - 1)) {
      points[0] = position;
      points[points.length - 1] = position;
    }
    const updated = {
      ...withLinearPoints(element, elbow ? elbowPoints(points) : points),
      startBinding: index === 0 ? undefined : element.startBinding,
      endBinding: index === points.length - 1 ? undefined : element.endBinding,
    };
    return updateLine(updated);
  }

  function removeLinePoint(index: number) {
    if (!editingLine || (editingLine.points?.length ?? 0) <= 2) return;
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
        const ids = selectionAt(scene, element, event.ctrlKey || event.metaKey);
        const updated = new Set(event.shiftKey || selection.has(element.id) ? selection : []);
        for (const id of ids) {
          if (event.shiftKey && updated.has(id)) updated.delete(id);
          else updated.add(id);
        }
        onSelect(updated);
        gesture.current = { type: 'move', start, scene, ids: updated, clickIds: event.shiftKey ? undefined : ids };
      } else {
        const existing = event.shiftKey ? new Set(selection) : new Set<string>();
        onSelect(existing);
        gesture.current = { type: 'marquee', start, existing };
      }
    } else if (tool === 'eraser') {
      const element = findElement(start);
      gesture.current = { type: 'erase', ids: new Set(element && !element.locked ? [element.id] : []) };
    } else if (tool !== 'image') {
      gesture.current = { type: 'draw', id: crypto.randomUUID(), start: snapped(start), points: [start], tool };
    }
    if (gesture.current) event.currentTarget.setPointerCapture(event.pointerId);
  }

  function pointerMove(event: ReactPointerEvent<SVGSVGElement>) {
    const active = gesture.current;
    const current = point(event);
    const provisional = connector.current;
    if (!active) {
      if (provisional && !temporaryPan) previewConnector(provisional, snapped(current));
      return;
    }
    if (active.type === 'pan') {
      const screen = point(event, true);
      onViewport({ ...active.viewport, x: active.viewport.x + screen.x - active.start.x, y: active.viewport.y + screen.y - active.start.y });
    } else if (active.type === 'move') {
      setPreview(moveElements(active.scene, active.ids, movement(active, current)));
    } else if (active.type === 'transform') {
      setPreview(transform(active, snapped(current), event.shiftKey));
    } else if (active.type === 'point') {
      setPreview(moveLinePoint(active, snapped(current)));
    } else if (active.type === 'draw') {
      if (provisional) previewConnector(provisional, snapped(current));
      else {
        if (active.tool === 'freedraw') active.points.push(current);
        setPreview({ ...scene, elements: [...scene.elements, draft(active, current, event.shiftKey)] });
      }
    } else if (active.type === 'marquee') {
      setMarquee(rectangle(active.start, current));
    } else if (active.type === 'erase') {
      const element = findElement(current);
      if (element && !element.locked) active.ids.add(element.id);
      setPreview({ ...scene, elements: scene.elements.filter(element => !active.ids.has(element.id)) });
    }
  }

  function pointerUp(event: ReactPointerEvent<SVGSVGElement>) {
    const active = gesture.current;
    gesture.current = null;
    setPreview(null);
    setMarquee(null);
    if (!active) return;
    const current = point(event);
    if (active.type === 'move') {
      const delta = movement(active, current);
      if (Math.hypot(current.x - active.start.x, current.y - active.start.y) < 3 / viewport.zoom) {
        if (active.clickIds) onSelect(active.clickIds);
      } else if (Math.hypot(delta.x, delta.y) > 1 && active.ids.size) {
        onCommit(moveElements(active.scene, active.ids, delta));
      }
    } else if (active.type === 'transform') {
      if (Math.hypot(current.x - active.start.x, current.y - active.start.y) > 1) onCommit(transform(active, snapped(current), event.shiftKey));
    } else if (active.type === 'point') {
      if (active.inserted || Math.hypot(current.x - active.start.x, current.y - active.start.y) > 1) {
        const next = moveLinePoint(active, snapped(current));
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
        const target = snapped(current);
        const first = pending.points[0];
        if (pending.tool === 'line' && pending.points.length >= 3 &&
          Math.hypot(target.x - first.x, target.y - first.y) < 10 / viewport.zoom) {
          pending.points.push(first);
          connector.current = pending;
          finishConnector(true);
          return;
        }
        const previous = pending.points.at(-1);
        if (!previous || Math.hypot(target.x - previous.x, target.y - previous.y) >= 2 / viewport.zoom) pending.points.push(target);
        connector.current = pending;
        previewConnector(pending);
        return;
      }
      const element = draft(active, current, event.shiftKey, true);
      onCommit({ ...scene, elements: [...scene.elements, element] });
      onDrawComplete(element);
    } else if (active.type === 'erase' && active.ids.size) {
      onCommit(withoutElements(scene, active.ids));
      onSelect(new Set([...selection].filter(id => !active.ids.has(id))));
    } else if (active.type === 'marquee') {
      const box = rectangle(active.start, current);
      const enclosed = scene.elements.filter(element =>
        !element.locked && element.x >= box.x && element.y >= box.y
        && element.x + element.width <= box.x + box.width && element.y + element.height <= box.y + box.height,
      );
      onSelect(new Set([...active.existing, ...enclosed.map(element => element.id)]));
    }
  }

  function cancelPointer() {
    gesture.current = null;
    setPreview(null);
    setMarquee(null);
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

  const gridGap = Math.max(5, 20 * viewport.zoom);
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
        backgroundPosition: grid ? viewport.x + 'px ' + viewport.y + 'px' : undefined,
      }}
      onPointerDown={pointerDown}
      onPointerMove={pointerMove}
      onPointerUp={pointerUp}
      onPointerCancel={cancelPointer}
      onKeyDown={event => {
        if (connector.current && ['Enter', 'Escape'].includes(event.key)) {
          event.preventDefault();
          finishConnector(event.key === 'Enter');
        } else if (!readOnly && editingLine && selectedVertex !== null && ['Delete', 'Backspace'].includes(event.key)) {
          event.preventDefault();
          removeLinePoint(selectedVertex);
        }
      }}
      onDoubleClick={event => {
        if (connector.current) {
          event.preventDefault();
          finishConnector(true);
          return;
        }
        if (readOnly || tool !== 'select') return;
        const at = point(event);
        const element = findElement(at, true);
        if (element?.locked) return;
        const modifier = event.ctrlKey || event.metaKey;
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
        <SceneArtwork scene={shown} elements={editingTextId ? shown.elements.filter(element => element.id !== editingTextId) : undefined} />
        {bounds && !readOnly && !editingLine && <>
          <rect className="selection-outline" x={bounds.x} y={bounds.y} width={bounds.width} height={bounds.height} />
          {tool === 'select' && <>
            {(['nw', 'ne', 'sw', 'se'] as const).map(handle => <rect key={handle} className="transform-handle" data-handle={handle}
              x={bounds.x + (handle.endsWith('e') ? bounds.width : 0) - 4 / viewport.zoom}
              y={bounds.y + (handle.startsWith('s') ? bounds.height : 0) - 4 / viewport.zoom}
              width={8 / viewport.zoom} height={8 / viewport.zoom} rx={1 / viewport.zoom} />)}
            <line className="selection-outline" x1={bounds.x + bounds.width / 2} x2={bounds.x + bounds.width / 2} y1={bounds.y} y2={bounds.y - 15 / viewport.zoom} />
            <circle className="transform-handle" data-handle="rotation" cx={bounds.x + bounds.width / 2} cy={bounds.y - 20 / viewport.zoom} r={4 / viewport.zoom} />
          </>}
        </>}
        {editingLine && !readOnly && (editingLine.kind !== 'arrow' || editingLine.style.arrowStyle !== 'elbow') && editingLine.points?.map((next, index, points) => {
          const previous = points[index - 1];
          if (!previous || Math.hypot(next.x - previous.x, next.y - previous.y) < 22 / viewport.zoom) return null;
          const unrotated = { x: editingLine.x + (next.x + previous.x) / 2, y: editingLine.y + (next.y + previous.y) / 2 };
          const at = editingLine.angle ? rotated(unrotated, centerOf(editingLine), editingLine.angle) : unrotated;
          return <circle className="transform-handle segment-handle" key={index} data-segment-index={index} cx={at.x} cy={at.y} r={4 / viewport.zoom} />;
        })}
        {editingLine && !readOnly && editingLine.points?.map((point, index) => {
          if (isClosedLine(editingLine) && index === editingLine.points!.length - 1) return null;
          const unrotated = { x: editingLine.x + point.x, y: editingLine.y + point.y };
          const at = editingLine.angle ? rotated(unrotated, centerOf(editingLine), editingLine.angle) : unrotated;
          return <circle className="transform-handle point-handle" key={index} data-point-index={index}
            data-active={selectedVertex === index} cx={at.x} cy={at.y} r={5 / viewport.zoom} />;
        })}
        {marquee && <rect className="selection-marquee" {...marquee} />}
      </g>
    </svg>
  );
}
