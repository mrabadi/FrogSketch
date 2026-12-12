import { useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, WheelEvent } from 'react';
import { boundsOf, centerOf, hitTest, makeElement, modeStyle, moveElements, rotated, selectedElements } from '../core/scene';
import type { Bounds, Point, Scene, SceneElement, Style } from '../core/scene';
import { SceneArtwork } from './Diagram';
import { resizeElements, rotateElements, withoutElements } from './editorActions';
import type { Tool } from './tools';

export type Viewport = { x: number; y: number; zoom: number };
export const initialViewport: Viewport = { x: 0, y: 0, zoom: 1 };
export const limitZoom = (value: number) => Math.min(4, Math.max(0.15, value));

type Gesture =
  | { type: 'pan'; start: Point; viewport: Viewport }
  | { type: 'move'; start: Point; scene: Scene; ids: Set<string> }
  | { type: 'draw'; start: Point; points: Point[]; tool: Exclude<Tool, 'select' | 'hand' | 'text' | 'image' | 'eraser'> }
  | { type: 'marquee'; start: Point; existing: Set<string> }
  | { type: 'transform'; handle: string; start: Point; bounds: Bounds; scene: Scene; ids: ReadonlySet<string> }
  | { type: 'point'; index: number; start: Point; element: SceneElement }
  | { type: 'text'; start: Point }
  | { type: 'erase'; ids: Set<string> };

type Props = {
  scene: Scene;
  tool: Tool;
  selection: ReadonlySet<string>;
  onSelect(ids: Set<string>): void;
  onCommit(scene: Scene): void;
  viewport: Viewport;
  onViewport(viewport: Viewport): void;
  grid?: boolean;
  snap?: boolean;
  readOnly?: boolean;
  pointEditor?: string | null;
  onEditPoints?(id: string): void;
  styleOverrides?: Partial<Style>;
  objectSnap?: boolean;
  onText?(point: Point, element?: SceneElement): void;
  onMenu?(client: Point, point: Point, element?: SceneElement): void;
};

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

export function Canvas({ scene, tool, selection, onSelect, onCommit, viewport, onViewport, grid, snap, readOnly, styleOverrides, objectSnap, pointEditor, onEditPoints, onText, onMenu }: Props) {
  const gesture = useRef<Gesture | null>(null);
  const [preview, setPreview] = useState<Scene | null>(null);
  const [marquee, setMarquee] = useState<ReturnType<typeof rectangle> | null>(null);
  const shown = preview ?? scene;
  const editingLine = shown.elements.find(element => element.id === pointEditor && element.points?.length);
  const bounds = boundsOf(selectedElements(shown, selection));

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
    const center = { x: element.x + element.width / 2, y: element.y + element.height / 2 };
    const dx = other.x - center.x;
    const dy = other.y - center.y;
    if (Math.abs(dx) / Math.max(1, element.width) >= Math.abs(dy) / Math.max(1, element.height)) {
      return { x: center.x + Math.sign(dx || 1) * element.width / 2, y: center.y };
    }
    return { x: center.x, y: center.y + Math.sign(dy || 1) * element.height / 2 };
  }

  function draft(active: Extract<Gesture, { type: 'draw' }>, end: Point, square: boolean, allowClick = false) {
    let target = snapped(end);
    const linear = active.tool === 'line' || active.tool === 'arrow';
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
    if (allowClick && active.tool !== 'freedraw' && Math.hypot(target.x - active.start.x, target.y - active.start.y) < 3) {
      target = { x: active.start.x + 120, y: active.start.y + (linear ? 0 : 76) };
    }
    const arrow = active.tool === 'arrow';
    const defaults = modeStyle(scene.mode);
    const style = { ...defaults, ...styleOverrides, endHead: arrow ? (styleOverrides?.endHead ?? defaults.endHead) : (styleOverrides?.endHead ?? 'none') } as Style;
    let start = active.start;
    const startShape = arrow ? findElement(start) : undefined;
    const endShape = arrow ? findElement(target) : undefined;
    const startBinding = startShape && startShape.kind !== 'frame' ? { elementId: startShape.id } : undefined;
    const endBinding = endShape && endShape.id !== startShape?.id && endShape.kind !== 'frame' ? { elementId: endShape.id } : undefined;
    if (startShape && startBinding) start = port(startShape, target);
    if (endShape && endBinding) target = port(endShape, start);
    const samples = active.tool === 'freedraw' ? [...active.points, end] : [start, target];
    if (arrow && style.arrowStyle === 'elbow' && start.x !== target.x && start.y !== target.y) {
      if (Math.abs(target.x - start.x) >= Math.abs(target.y - start.y)) {
        const middle = (start.x + target.x) / 2;
        samples.splice(1, 0, { x: middle, y: start.y }, { x: middle, y: target.y });
      } else {
        const middle = (start.y + target.y) / 2;
        samples.splice(1, 0, { x: start.x, y: middle }, { x: target.x, y: middle });
      }
    }
    const box = active.tool === 'freedraw' ? {
      x: Math.min(...samples.map(sample => sample.x)),
      y: Math.min(...samples.map(sample => sample.y)),
      width: Math.max(...samples.map(sample => sample.x)) - Math.min(...samples.map(sample => sample.x)),
      height: Math.max(...samples.map(sample => sample.y)) - Math.min(...samples.map(sample => sample.y)),
    } : rectangle(start, target);
    const frame = scene.elements.findLast(element =>
      element.kind === 'frame' && box.x >= element.x && box.y >= element.y
      && box.x + box.width <= element.x + element.width && box.y + box.height <= element.y + element.height,
    );
    const points = linear || active.tool === 'freedraw' ? samples.map(sample => ({ x: sample.x - box.x, y: sample.y - box.y })) : undefined;
    return makeElement(active.tool, scene.mode, box, {
      style, points, startBinding, endBinding, frameId: active.tool === 'frame' ? undefined : frame?.id,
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

  function moveLinePoint(active: Extract<Gesture, { type: 'point' }>, at: Point): Scene {
    const { element, index } = active;
    const points = element.points?.map(point => ({ x: element.x + point.x, y: element.y + point.y })) ?? [];
    const position = element.angle ? rotated(at, centerOf(element), -element.angle) : at;
    const original = points[index];
    if (!original) return scene;
    if (element.kind === 'arrow' && element.style.arrowStyle === 'elbow') {
      for (const neighbor of [points[index - 1], points[index + 1]]) {
        if (!neighbor) continue;
        if (neighbor.x === original.x) neighbor.x = position.x;
        if (neighbor.y === original.y) neighbor.y = position.y;
      }
    }
    points[index] = position;
    const x = Math.min(...points.map(point => point.x));
    const y = Math.min(...points.map(point => point.y));
    const width = Math.max(...points.map(point => point.x)) - x;
    const height = Math.max(...points.map(point => point.y)) - y;
    const updated = {
      ...element, x, y, width, height,
      points: points.map(point => ({ x: point.x - x, y: point.y - y })),
      startBinding: index === 0 ? undefined : element.startBinding,
      endBinding: index === points.length - 1 ? undefined : element.endBinding,
    };
    return { ...scene, elements: scene.elements.map(item => item.id === element.id ? updated : item) };
  }

  function pointerDown(event: ReactPointerEvent<SVGSVGElement>) {
    if (event.button !== 0 && event.button !== 1) return;
    event.currentTarget.focus();
    const start = point(event);
    if (event.button === 1 || tool === 'hand' || readOnly) {
      gesture.current = { type: 'pan', start: point(event, true), viewport };
    } else if (tool === 'text') {
      event.preventDefault();
      gesture.current = { type: 'text', start: snapped(start) };
    } else if (tool === 'select') {
      const index = event.target instanceof SVGElement ? event.target.dataset.pointIndex : undefined;
      if (editingLine && index !== undefined) {
        gesture.current = { type: 'point', index: Number(index), start, element: editingLine };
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
        gesture.current = { type: 'move', start, scene, ids: updated };
      } else {
        const existing = event.shiftKey ? new Set(selection) : new Set<string>();
        onSelect(existing);
        gesture.current = { type: 'marquee', start, existing };
      }
    } else if (tool === 'eraser') {
      const element = findElement(start);
      gesture.current = { type: 'erase', ids: new Set(element && !element.locked ? [element.id] : []) };
    } else if (tool !== 'image') {
      gesture.current = { type: 'draw', start: snapped(start), points: [start], tool };
    }
    if (gesture.current) event.currentTarget.setPointerCapture(event.pointerId);
  }

  function pointerMove(event: ReactPointerEvent<SVGSVGElement>) {
    const active = gesture.current;
    if (!active) return;
    const current = point(event);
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
      if (active.tool === 'freedraw') active.points.push(current);
      setPreview({ ...scene, elements: [...scene.elements, draft(active, current, event.shiftKey)] });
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
      if (Math.hypot(delta.x, delta.y) > 1 && active.ids.size) onCommit(moveElements(active.scene, active.ids, delta));
    } else if (active.type === 'transform') {
      if (Math.hypot(current.x - active.start.x, current.y - active.start.y) > 1) onCommit(transform(active, snapped(current), event.shiftKey));
    } else if (active.type === 'point') {
      if (Math.hypot(current.x - active.start.x, current.y - active.start.y) > 1) onCommit(moveLinePoint(active, snapped(current)));
    } else if (active.type === 'text') {
      onText?.(active.start);
    } else if (active.type === 'draw') {
      const element = draft(active, current, event.shiftKey, true);
      onCommit({ ...scene, elements: [...scene.elements, element] });
      onSelect(new Set([element.id]));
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
      data-tool={tool}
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
      onDoubleClick={event => {
        const at = point(event);
        if (readOnly || tool !== 'select') return;
        const element = findElement(at);
        if (!element || element.kind === 'text') onText?.(at, element);
        else if (element.kind === 'line' || element.kind === 'arrow') onEditPoints?.(element.id);
      }}
      onWheel={wheel}
      onContextMenu={event => {
        event.preventDefault();
        const at = point(event);
        onMenu?.({ x: event.clientX, y: event.clientY }, at, findElement(at, true));
      }}
    >
      <g transform={'translate(' + viewport.x + ' ' + viewport.y + ') scale(' + viewport.zoom + ')'}>
        <SceneArtwork scene={shown} />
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
        {editingLine && !readOnly && editingLine.points?.map((point, index) => {
          const unrotated = { x: editingLine.x + point.x, y: editingLine.y + point.y };
          const at = editingLine.angle ? rotated(unrotated, centerOf(editingLine), editingLine.angle) : unrotated;
          return <circle className="transform-handle point-handle" key={index} data-point-index={index} cx={at.x} cy={at.y} r={5 / viewport.zoom} />;
        })}
        {marquee && <rect className="selection-marquee" {...marquee} />}
      </g>
    </svg>
  );
}
