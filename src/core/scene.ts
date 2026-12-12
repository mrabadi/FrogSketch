import { convertColor, type Mode } from './palette';

export { paletteColors } from './palette';
export type { Mode } from './palette';

export type Kind = 'rectangle' | 'diamond' | 'ellipse' | 'arrow' | 'line' | 'freedraw' |
  'text' | 'image' | 'frame' | 'embeddable' | 'unknown';

export type Point = { x: number; y: number };
export type Bounds = Point & { width: number; height: number };
export type Head = 'none' | 'arrow' | 'triangle' | 'triangle_outline' | 'bar' | 'dot' |
  'diamond' | 'diamond_outline' | 'circle' | 'circle_outline' | 'crowfoot_one' |
  'crowfoot_many' | 'crowfoot_one_or_many';

export type Style = {
  stroke: string;
  fill: string;
  fillStyle: 'solid' | 'hachure' | 'cross-hatch' | 'dots' | 'zigzag';
  strokeStyle: 'solid' | 'dashed' | 'dotted';
  strokeWidth: number;
  roughness: number;
  opacity: number;
  fontFamily: string;
  fontSize: number;
  textAlign: 'left' | 'center' | 'right';
  arrowStyle: 'elbow' | 'round' | 'sharp';
  startHead: Head;
  endHead: Head;
};

export type SceneElement = Bounds & {
  id: string;
  kind: Kind;
  angle: number;
  style: Style;
  groupIds: string[];
  frameId?: string;
  locked?: boolean;
  text?: string;
  originalText?: string;
  verticalAlign?: 'top' | 'middle' | 'bottom';
  points?: Point[];
  pressures?: number[];
  fileId?: string;
  crop?: Bounds & { naturalWidth: number; naturalHeight: number };
  imageScale?: [number, number];
  startBinding?: { elementId: string };
  endBinding?: { elementId: string };
  containerId?: string;
  link?: string;
  name?: string;
  cornerRadius?: number;
  lineHeight?: number;
  legacy?: Record<string, unknown>;
};

export type SceneFile = { dataURL: string; mimeType: string; legacy?: Record<string, unknown> };

export type Scene = {
  id: string;
  mode: Mode;
  background: string;
  elements: SceneElement[];
  files: Record<string, SceneFile>;
  legacy?: Record<string, unknown>;
};

export function isClosedLine(element: SceneElement): boolean {
  const points = element.points;
  if (element.kind !== 'line' || !points || points.length < 4) return false;
  const first = points[0];
  const last = points[points.length - 1];
  return first.x === last.x && first.y === last.y;
}

export function elbowPoints(points: Point[]): Point[] {
  if (points.length < 2) return points;
  const route = [points[0]];
  for (let index = 1; index < points.length; index++) {
    const start = points[index - 1];
    const end = points[index];
    if (start.x !== end.x && start.y !== end.y) {
      if (Math.abs(end.x - start.x) >= Math.abs(end.y - start.y)) {
        const x = (start.x + end.x) / 2;
        route.push({ x, y: start.y }, { x, y: end.y });
      } else {
        const y = (start.y + end.y) / 2;
        route.push({ x: start.x, y }, { x: end.x, y });
      }
    }
    route.push(end);
  }
  return route;
}

export function modeStyle(mode: Mode): Style {
  const professional = mode === 'professional';
  return {
    stroke: professional ? '#222624' : '#1e1e1e',
    fill: 'transparent',
    fillStyle: professional ? 'solid' : 'hachure',
    strokeStyle: 'solid',
    strokeWidth: 2,
    roughness: professional ? 0 : 1,
    opacity: 100,
    fontFamily: professional ? 'Helvetica' : 'Excalifont',
    fontSize: 20,
    textAlign: 'left',
    arrowStyle: professional ? 'elbow' : 'round',
    startHead: 'none',
    endHead: professional ? 'triangle' : 'arrow',
  };
}

export function emptyScene(mode: Mode = 'professional'): Scene {
  return { id: crypto.randomUUID(), mode, background: '#ffffff', elements: [], files: {} };
}

export function makeElement(kind: Kind, mode: Mode, geometry: Bounds, overrides: Partial<SceneElement> = {}): SceneElement {
  const style = modeStyle(mode);
  if (kind !== 'arrow') style.endHead = 'none';
  return { id: crypto.randomUUID(), kind, ...geometry, angle: 0, groupIds: [], style, ...overrides };
}

function convertElement(element: SceneElement, target: Mode, defaults: Style): SceneElement {
  if (element.kind === 'image' || element.kind === 'embeddable' || element.kind === 'unknown') return element;
  const style: Style = {
    ...element.style,
    stroke: convertColor(element.style.stroke, target),
    fill: convertColor(element.style.fill, target),
    fillStyle: defaults.fillStyle,
    strokeStyle: defaults.strokeStyle,
    strokeWidth: defaults.strokeWidth,
    roughness: defaults.roughness,
    fontFamily: defaults.fontFamily,
    arrowStyle: defaults.arrowStyle,
    startHead: element.style.startHead === 'none' ? 'none' : defaults.endHead,
    endHead: element.style.endHead === 'none' ? 'none' : defaults.endHead,
  };
  return { ...element, style };
}

export function convertScene(scene: Scene, target: Mode, ids?: ReadonlySet<string>): Scene {
  const defaults = modeStyle(target);
  const scope = ids ? new Set(selectedElements(scene, ids)) : null;
  if (scope?.size === 0) return scene;
  const elements = scene.elements.map((element) =>
    !scope || scope.has(element) ? convertElement(element, target, defaults) : element);
  if (ids) return { ...scene, elements };
  const background = scene.background.toLowerCase() === '#ffffff' ? scene.background : convertColor(scene.background, target);
  return { ...scene, mode: target, background, elements };
}

export type History = { past: Scene[]; present: Scene; future: Scene[] };

export function createHistory(present: Scene): History {
  return { past: [], present, future: [] };
}

export function commit(history: History, present: Scene): History {
  if (history.present === present) return history;
  return { past: [...history.past.slice(-99), history.present], present, future: [] };
}

export function undo(history: History): History {
  const previous = history.past.at(-1);
  if (!previous) return history;
  return { past: history.past.slice(0, -1), present: previous, future: [history.present, ...history.future] };
}

export function redo(history: History): History {
  const [present, ...future] = history.future;
  if (!present) return history;
  return { past: [...history.past, history.present], present, future };
}

export function rotated(point: Point, origin: Point, angle: number): Point {
  const x = point.x - origin.x;
  const y = point.y - origin.y;
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  return { x: origin.x + x * cos - y * sin, y: origin.y + x * sin + y * cos };
}

export function centerOf(element: Bounds): Point {
  return { x: element.x + element.width / 2, y: element.y + element.height / 2 };
}

export function boundsOf(elements: readonly SceneElement[]): Bounds | null {
  if (!elements.length) return null;

  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const element of elements) {
    const { x, y, width, height } = element;
    const basePoints = element.points?.length
      ? element.points.map((point) => ({ x: x + point.x, y: y + point.y }))
      : [{ x, y }, { x: x + width, y }, { x, y: y + height }, { x: x + width, y: y + height }];
    for (const point of basePoints) {
      const position = element.angle ? rotated(point, centerOf(element), element.angle) : point;
      left = Math.min(left, position.x);
      right = Math.max(right, position.x);
      top = Math.min(top, position.y);
      bottom = Math.max(bottom, position.y);
    }
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function distanceToEdge(point: Point, start: Point, end: Point): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = dx * dx + dy * dy;
  const projection = length ? ((point.x - start.x) * dx + (point.y - start.y) * dy) / length : 0;
  const position = Math.min(1, Math.max(0, projection));
  return Math.hypot(point.x - (start.x + position * dx), point.y - (start.y + position * dy));
}

function insidePolygon(x: number, y: number, points: Point[]): boolean {
  let inside = false;
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1];
    const b = points[index];
    if ((a.y > y) !== (b.y > y) && x < a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y)) {
      inside = !inside;
    }
  }
  return inside;
}

function intersects(element: SceneElement, point: Point, tolerance: number): boolean {
  const local = element.angle ? rotated(point, centerOf(element), -element.angle) : point;
  const x = local.x - element.x;
  const y = local.y - element.y;
  const horizontal = element.width / 2;
  const vertical = element.height / 2;
  const strokeTolerance = Math.max(tolerance, element.style.strokeWidth / 2 + 2);
  if (element.points?.length) {
    if (isClosedLine(element) && !['transparent', 'none'].includes(element.style.fill.toLowerCase()) &&
      insidePolygon(x, y, element.points)) return true;
    return element.points.some((start, index, points) =>
      distanceToEdge({ x, y }, start, points[index + 1] ?? start) <= strokeTolerance);
  }
  if (element.kind === 'ellipse') {
    return Math.hypot((x - horizontal) / (horizontal + tolerance), (y - vertical) / (vertical + tolerance)) <= 1;
  }
  if (element.kind === 'diamond') {
    return Math.abs(x - horizontal) / (horizontal + tolerance) + Math.abs(y - vertical) / (vertical + tolerance) <= 1;
  }
  return x >= -tolerance && y >= -tolerance && x <= element.width + tolerance && y <= element.height + tolerance;
}

export function hitTest(scene: Scene, point: Point, tolerance = 5, includeLocked = false): SceneElement | undefined {
  const candidates = scene.elements.filter((element) => (includeLocked || !element.locked) && intersects(element, point, tolerance));
  return candidates.findLast((element) => element.kind !== 'frame') ?? candidates.at(-1);
}

export function selectedElements(scene: Scene, ids: ReadonlySet<string>): SceneElement[] {
  const selected = new Set(ids);
  const groups = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const element of scene.elements) {
      if (!selected.has(element.id)) continue;
      for (const group of element.groupIds) groups.add(group);
    }
    for (const element of scene.elements) {
      if (selected.has(element.id)) continue;
      if (element.groupIds.some((id) => groups.has(id)) ||
        (element.frameId && selected.has(element.frameId)) ||
        (element.containerId && selected.has(element.containerId))) {
        selected.add(element.id);
        changed = true;
      }
    }
  }
  return scene.elements.filter((element) => selected.has(element.id));
}

export function moveElements(scene: Scene, ids: ReadonlySet<string>, delta: Point): Scene {
  if (!delta.x && !delta.y) return scene;
  const moving = new Set(selectedElements(scene, ids).filter((element) => !element.locked).map((element) => element.id));
  if (!moving.size) return scene;
  const elements = scene.elements.map((element) => {
    const moves = moving.has(element.id);
    const result = moves ? { ...element, x: element.x + delta.x, y: element.y + delta.y } : element;
    if (element.kind !== 'arrow' || !element.points?.length) return result;
    const startMoves = element.startBinding && moving.has(element.startBinding.elementId);
    const endMoves = element.endBinding && moving.has(element.endBinding.elementId);
    const shiftedStart = element.startBinding ? Number(startMoves) - Number(moves) : 0;
    const shiftedEnd = element.endBinding ? Number(endMoves) - Number(moves) : 0;
    if (!shiftedStart && !shiftedEnd) return result;

    const localDelta = rotated(delta, { x: 0, y: 0 }, -element.angle);
    const points = element.points.map((point, index, points) => {
      const shift = index === 0 ? shiftedStart : index === points.length - 1 ? shiftedEnd : 0;
      return { x: point.x + shift * localDelta.x, y: point.y + shift * localDelta.y };
    });
    return { ...result, points };
  });
  return { ...scene, elements };
}

export function duplicateElements(scene: Scene, ids: ReadonlySet<string>, delta: Point = { x: 20, y: 20 }): Scene {
  const originals = selectedElements(scene, ids);
  if (!originals.length) return scene;
  const elementIds = new Map(originals.map((element) => [element.id, crypto.randomUUID()]));
  const groupIds = new Map(originals.flatMap((element) => element.groupIds).map((id) => [id, crypto.randomUUID()]));
  const copies = originals.map((original) => {
    const element = structuredClone(original);
    return {
      ...element,
      id: elementIds.get(element.id)!,
      x: element.x + delta.x,
      y: element.y + delta.y,
      groupIds: element.groupIds.map((id) => groupIds.get(id)!),
      frameId: element.frameId ? elementIds.get(element.frameId) : undefined,
      containerId: element.containerId ? elementIds.get(element.containerId) : undefined,
      startBinding: duplicateBinding(element.startBinding),
      endBinding: duplicateBinding(element.endBinding),
    };
  });
  function duplicateBinding(binding: SceneElement['startBinding']) {
    const elementId = binding && elementIds.get(binding.elementId);
    return elementId ? { ...binding, elementId } : undefined;
  }
  return { ...scene, elements: [...scene.elements, ...copies] };
}
