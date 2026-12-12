import { convertColor, convertFillColor, type Mode } from './palette';
import { routeAnchoredElbow, stretchElbowWaypoints } from './connectorRouting';

export { paletteColors } from './palette';
export type { Mode } from './palette';

export type Kind = 'rectangle' | 'diamond' | 'ellipse' | 'arrow' | 'line' | 'freedraw' |
  'text' | 'image' | 'embeddable' | 'unknown';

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

type ElementBinding = { elementId: string; focus?: number; gap?: number; fixedPoint?: [number, number] };

export type SceneElement = Bounds & {
  id: string;
  kind: Kind;
  angle: number;
  style: Style;
  groupIds: string[];
  locked?: boolean;
  text?: string;
  originalText?: string;
  textFollowsStroke?: boolean;
  verticalAlign?: 'top' | 'middle' | 'bottom';
  points?: Point[];
  elbowWaypoints?: Point[];
  pressures?: number[];
  fileId?: string;
  crop?: Bounds & { naturalWidth: number; naturalHeight: number };
  imageScale?: [number, number];
  startBinding?: ElementBinding;
  endBinding?: ElementBinding;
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
    fill: convertFillColor(element.style.fill, target),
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

type OutlinePoint = { point: Point; outward: Point; inside: boolean; distance: number };
export type ConnectorSide = 'top' | 'right' | 'bottom' | 'left';
type ConnectorPort = { side: ConnectorSide; contact: Point; outward: Point };
export type ConnectorAnchor = { element: SceneElement; point: Point; contact: Point; outward: Point; side?: ConnectorSide };
type ConnectorProbe = { arrowStyle?: Style['arrowStyle']; hover?: boolean };
export const connectorBindingGap = 5;
const portSnapPixels = 10;
const bindableKinds = new Set<Kind>(['rectangle', 'diamond', 'ellipse', 'image', 'text', 'embeddable']);

export function connectorPorts(element: SceneElement): ConnectorPort[] {
  const center = centerOf(element);
  const directions: [ConnectorSide, number, number][] = [['top', 0, -1], ['right', 1, 0], ['bottom', 0, 1], ['left', -1, 0]];
  return directions.map(([side, x, y]) => ({
    side,
    contact: rotated({ x: center.x + x * element.width / 2, y: center.y + y * element.height / 2 }, center, element.angle),
    outward: rotated({ x, y }, { x: 0, y: 0 }, element.angle),
  }));
}

function nearestConnectorPort(element: SceneElement, contact: Point, zoom: number) {
  let distance = Infinity;
  let nearest: ConnectorPort | undefined;
  for (const port of connectorPorts(element)) {
    const span = port.side === 'top' || port.side === 'bottom' ? element.width : element.height;
    const tolerance = Math.max(portSnapPixels / zoom, Math.min(80, .05 * span));
    const gap = Math.hypot(port.contact.x - contact.x, port.contact.y - contact.y);
    if (gap >= tolerance || gap >= distance) continue;
    distance = gap;
    nearest = port;
  }
  return nearest;
}

function rectangleOutline(at: Point, width: number, height: number, radius: number) {
  const clamp = (value: number, size: number) => Math.min(size, Math.max(-size, value));
  const inner = { x: clamp(at.x, width - radius), y: clamp(at.y, height - radius) };
  const delta = { x: at.x - inner.x, y: at.y - inner.y };
  const length = Math.hypot(delta.x, delta.y);
  if (!length) {
    const horizontal = width - Math.abs(at.x) < height - Math.abs(at.y);
    const outward = horizontal ? { x: Math.sign(at.x) || 1, y: 0 } : { x: 0, y: Math.sign(at.y) || 1 };
    const point = horizontal ? { x: outward.x * width, y: at.y } : { x: at.x, y: outward.y * height };
    return { point, outward, inside: true };
  }
  const outward = { x: delta.x / length, y: delta.y / length };
  return {
    point: { x: inner.x + outward.x * radius, y: inner.y + outward.y * radius },
    outward, inside: length <= radius,
  };
}

function diamondOutline(at: Point, width: number, height: number) {
  const vertices = [{ x: 0, y: -height }, { x: width, y: 0 }, { x: 0, y: height }, { x: -width, y: 0 }];
  const edges = vertices.map((first, index) => {
    const last = vertices[(index + 1) % vertices.length];
    const vector = { x: last.x - first.x, y: last.y - first.y };
    const length = Math.hypot(vector.x, vector.y);
    const relative = ((at.x - first.x) * vector.x + (at.y - first.y) * vector.y) / (length * length);
    const fraction = Math.min(1, Math.max(0, relative));
    const point = { x: first.x + fraction * vector.x, y: first.y + fraction * vector.y };
    return { point, outward: { x: vector.y / length, y: -vector.x / length } };
  });
  const closest = edges.reduce((best, edge) =>
    Math.hypot(at.x - edge.point.x, at.y - edge.point.y) < Math.hypot(at.x - best.point.x, at.y - best.point.y) ? edge : best);
  return { ...closest, inside: Math.abs(at.x) / width + Math.abs(at.y) / height <= 1 };
}

function ellipseOutline(at: Point, width: number, height: number) {
  const radius = Math.hypot(at.x / width, at.y / height);
  let point = radius ? { x: at.x / radius, y: at.y / radius } : { x: 0, y: height };
  if (radius > 1) {
    // Solve for the nearest point on the ellipse to an exterior point.
    let low = 0;
    let high = Math.max(width, height) * Math.hypot(at.x, at.y);
    for (let iteration = 0; iteration < 18; iteration++) {
      const mid = (low + high) / 2;
      if (Math.hypot(width * at.x / (mid + width * width), height * at.y / (mid + height * height)) > 1) low = mid;
      else high = mid;
    }
    point = { x: width * width * at.x / (high + width * width), y: height * height * at.y / (high + height * height) };
  }
  const normal = { x: point.x / (width * width), y: point.y / (height * height) };
  const length = Math.hypot(normal.x, normal.y);
  return { point, outward: { x: normal.x / length, y: normal.y / length }, inside: radius <= 1 };
}

function outlineAt(element: SceneElement, world: Point): OutlinePoint {
  const center = centerOf(element);
  const unrotated = rotated(world, center, -element.angle);
  const local = { x: unrotated.x - center.x, y: unrotated.y - center.y };
  const width = Math.max(.5, element.width / 2);
  const height = Math.max(.5, element.height / 2);
  const shape = element.kind === 'ellipse' ? ellipseOutline(local, width, height) : element.kind === 'diamond' ?
    diamondOutline(local, width, height) : rectangleOutline(local, width, height, Math.min(width, height, element.cornerRadius ?? 0));
  const point = rotated({ x: center.x + shape.point.x, y: center.y + shape.point.y }, center, element.angle);
  const outward = rotated(shape.outward, { x: 0, y: 0 }, element.angle);
  return { point, outward, inside: shape.inside, distance: Math.hypot(point.x - world.x, point.y - world.y) };
}

function bindingRadius(element: SceneElement, zoom: number) {
  const scale = element.kind === 'diamond' ? 1 / Math.SQRT2 : 1;
  const dimension = scale * Math.min(element.width, element.height);
  return Math.max(16, Math.min(.25 * dimension, 32), 10 / Math.min(zoom, 1) + 4);
}

export function nearConnectorOutline(element: SceneElement, point: Point) {
  return outlineAt(element, point).distance < bindingRadius(element, 1);
}

export function connectorFixedPoint(element: SceneElement, point: Point): [number, number] {
  const local = rotated(point, centerOf(element), -element.angle);
  const ratio = (offset: number, size: number) => {
    const value = offset / Math.max(size, 1);
    return Math.abs(value - .5) < .0001 ? .5001 : value;
  };
  return [ratio(local.x - element.x, element.width), ratio(local.y - element.y, element.height)];
}

function hasSolidBindingInterior(element: SceneElement) {
  const fill = element.style.fill.toLowerCase();
  return element.style.fillStyle === 'solid' && !['transparent', 'none'].includes(fill) &&
    !/^#(?:[\da-f]{3}0|[\da-f]{6}00)$/.test(fill);
}

function interiorPort(element: SceneElement, local: Point, toward?: Point) {
  const center = centerOf(element);
  const dx = (local.x - center.x) / Math.max(1, element.width / 2);
  const dy = (local.y - center.y) / Math.max(1, element.height / 2);
  const radius = element.kind === 'diamond' ? Math.abs(dx) + Math.abs(dy) :
    element.kind === 'ellipse' ? Math.hypot(dx, dy) : Math.max(Math.abs(dx), Math.abs(dy));
  if (radius > .9) return;
  const facing = radius < .001 && toward ? rotated(toward, center, -element.angle) : local;
  const x = facing.x - center.x;
  const y = facing.y - center.y;
  const side = Math.abs(x) >= Math.abs(y) ? (x < 0 ? 'left' : 'right') : (y < 0 ? 'top' : 'bottom');
  return connectorPorts(element).find(port => port.side === side);
}

export function findConnectorAnchor(
  scene: Scene, at: Point, zoom: number, toward?: Point, exclude?: string, { arrowStyle, hover }: ConnectorProbe = {},
): ConnectorAnchor | undefined {
  const elbow = (arrowStyle ?? modeStyle(scene.mode).arrowStyle) === 'elbow';
  let closest = Infinity;
  let anchor: ConnectorAnchor | undefined;
  for (let index = scene.elements.length - 1; index >= 0; index--) {
    const element = scene.elements[index];
    if (!bindableKinds.has(element.kind) || element.locked || element.id === exclude || (element.kind === 'text' && element.containerId)) continue;
    const radius = bindingRadius(element, zoom);
    const center = centerOf(element);
    const local = rotated(at, center, -element.angle);
    const offsetX = Math.abs(local.x - center.x);
    const offsetY = Math.abs(local.y - center.y);
    if (offsetX > element.width / 2 + radius || offsetY > element.height / 2 + radius) continue;
    const outline = outlineAt(element, at);
    const nearOutline = outline.distance < radius;
    const fullShape = (elbow && !hover) || hasSolidBindingInterior(element);
    if (!nearOutline && !(fullShape && offsetX <= element.width / 2 && offsetY <= element.height / 2)) continue;
    const priority = nearOutline ? outline.distance : radius;
    if (priority >= closest) continue;
    const facingPort = elbow && !hover && outline.inside ? interiorPort(element, local, toward) : undefined;
    const port = facingPort ?? (nearOutline ? nearestConnectorPort(element, outline.point, zoom) : undefined);
    const contact = port?.contact ?? outline.point;
    const outward = port?.outward ?? outline.outward;
    const pushOut = port || (elbow && outline.distance > 1e-6 && (outline.inside || outline.distance < connectorBindingGap));
    closest = priority;
    anchor = {
      element, contact, outward, side: port?.side,
      point: pushOut ? { x: contact.x + connectorBindingGap * outward.x, y: contact.y + connectorBindingGap * outward.y } : at,
    };
  }
  return anchor;
}

export function moveConnectorEnds(points: Point[], start: Point | undefined, end: Point | undefined) {
  if (points.length < 2 || (!start && !end)) return points;
  const route = [...points];
  if (start) route[0] = start;
  if (end) route[route.length - 1] = end;
  return route;
}

function localToWorld(element: SceneElement, point: Point) {
  return rotated({ x: element.x + point.x, y: element.y + point.y }, centerOf(element), element.angle);
}

function worldToLocal(element: SceneElement, point: Point) {
  const local = rotated(point, centerOf(element), -element.angle);
  return { x: local.x - element.x, y: local.y - element.y };
}

export function connectorOutward(element: SceneElement, worldEndpoint: Point): Point {
  const outline = outlineAt(element, worldEndpoint);
  const port = connectorPorts(element).find(({ contact }) => Math.hypot(contact.x - outline.point.x, contact.y - outline.point.y) < .001);
  return port?.outward ?? outline.outward;
}

function rotatedShapeBounds(element: SceneElement, center: Point, angle: number): Bounds {
  const cos = Math.abs(Math.cos(angle));
  const sin = Math.abs(Math.sin(angle));
  const extent = (a: number, b: number) => element.kind === 'diamond' ? Math.max(a, b) :
    element.kind === 'ellipse' ? Math.hypot(a, b) : a + b;
  const width = extent(element.width * cos, element.height * sin);
  const height = extent(element.width * sin, element.height * cos);
  return { x: center.x - width / 2, y: center.y - height / 2, width, height };
}

function connectorObstacle(arrow: SceneElement, element: SceneElement): Bounds {
  return rotatedShapeBounds(element, worldToLocal(arrow, centerOf(element)), element.angle - arrow.angle);
}

function routeBoundArrowGeometry(scene: Scene, arrow: SceneElement, targets?: ReadonlyMap<string, SceneElement>, previous?: SceneElement) {
  const points = arrow.points ?? [];
  if (points.length < 2) return { points, elbowWaypoints: arrow.elbowWaypoints };
  const attachment = (binding: SceneElement['startBinding'], endpoint: Point) => {
    if (!binding) return;
    const element = targets ? targets.get(binding.elementId) : scene.elements.find(item => item.id === binding.elementId);
    if (!element) return;
    return {
      normal: rotated(connectorOutward(element, localToWorld(arrow, endpoint)), { x: 0, y: 0 }, -arrow.angle),
      bounds: connectorObstacle(arrow, element),
    };
  };
  const first = points[0];
  const last = points.at(-1)!;
  const start = attachment(arrow.startBinding, first);
  const end = attachment(arrow.endBinding, last);
  const elbowWaypoints = previous?.points && previous.elbowWaypoints && arrow.elbowWaypoints
    ? stretchElbowWaypoints({ points: previous.points, pins: previous.elbowWaypoints }, { points, pins: arrow.elbowWaypoints },
      start?.normal, end?.normal) : arrow.elbowWaypoints;
  return {
    points: routeAnchoredElbow([first, ...(elbowWaypoints ?? []), last], start?.normal, end?.normal,
      { startBounds: start?.bounds, endBounds: end?.bounds }),
    elbowWaypoints,
  };
}

export function routeBoundArrow(scene: Scene, arrow: SceneElement, targets?: ReadonlyMap<string, SceneElement>): Point[] {
  return routeBoundArrowGeometry(scene, arrow, targets).points;
}

function transformAttachment(point: Point, from: SceneElement, to: SceneElement, reflection?: 'x' | 'y'): Point {
  const before = centerOf(from);
  const after = centerOf(to);
  const resized = from.width !== to.width || from.height !== to.height;
  const oldContact = resized ? outlineAt(from, point).point : point;
  const local = rotated(oldContact, before, -from.angle);
  const candidate = rotated({
    x: after.x + (local.x - before.x) * to.width / Math.max(1, from.width) * (reflection === 'x' ? -1 : 1),
    y: after.y + (local.y - before.y) * to.height / Math.max(1, from.height) * (reflection === 'y' ? -1 : 1),
  }, after, to.angle);
  if (!resized) return candidate;
  const contact = outlineAt(to, candidate).point;
  const gap = rotated({ x: point.x - oldContact.x, y: point.y - oldContact.y }, { x: 0, y: 0 }, to.angle - from.angle);
  return { x: contact.x + gap.x, y: contact.y + gap.y };
}

export function reflowArrowBindings(before: Scene, after: Scene, reflected?: { axis: 'x' | 'y'; ids: ReadonlySet<string> }): Scene {
  const original = new Map(before.elements.map(element => [element.id, element]));
  const current = new Map(after.elements.map(element => [element.id, element]));
  const elements = after.elements.map(element => {
    const previous = original.get(element.id);
    const points = element.points;
    if (element.kind !== 'arrow' || !points?.length || !previous?.points?.length) return element;
    const previousPoints = previous.points;
    const attached = (binding: SceneElement['startBinding'], oldEndpoint: Point, currentEndpoint: Point) => {
      if (!binding) return;
      const oldTarget = original.get(binding.elementId);
      const target = current.get(binding.elementId);
      if (!oldTarget || !target) return;
      if (oldTarget === target && previous === element) return;
      const axis = reflected?.ids.has(binding.elementId) ? reflected.axis : undefined;
      const anchored = transformAttachment(localToWorld(previous, oldEndpoint), oldTarget, target, axis);
      const actual = localToWorld(element, currentEndpoint);
      if (Math.hypot(anchored.x - actual.x, anchored.y - actual.y) < 1e-5) return;
      return worldToLocal(element, anchored);
    };
    const start = attached(element.startBinding, previousPoints[0], points[0]);
    const end = attached(element.endBinding, previousPoints.at(-1)!, points.at(-1)!);
    const elbow = element.style.arrowStyle === 'elbow';
    const route = moveConnectorEnds(points, start, end);
    const geometryChanged = (binding: SceneElement['startBinding']) => {
      if (!binding) return false;
      const old = original.get(binding.elementId);
      const next = current.get(binding.elementId);
      return old && next && (old.x !== next.x || old.y !== next.y || old.width !== next.width ||
        old.height !== next.height || old.angle !== next.angle);
    };
    const updateBinding = (binding: ElementBinding | undefined, endpoint: Point): ElementBinding | undefined => {
      if (!binding?.fixedPoint) return binding;
      const old = original.get(binding.elementId);
      const target = current.get(binding.elementId);
      if (old && target && (old.width !== target.width || old.height !== target.height)) {
        return { ...binding, fixedPoint: connectorFixedPoint(target, localToWorld(element, endpoint)) };
      }
      if (!reflected?.ids.has(binding.elementId)) return binding;
      const [x, y] = binding.fixedPoint;
      return { ...binding, fixedPoint: reflected.axis === 'x' ? [1 - x, y] : [x, 1 - y] };
    };
    const startBinding = updateBinding(element.startBinding, route[0]);
    const endBinding = updateBinding(element.endBinding, route.at(-1)!);
    const reroute = route !== points || (elbow && (geometryChanged(startBinding) || geometryChanged(endBinding)));
    if (!reroute && startBinding === element.startBinding && endBinding === element.endBinding) return element;
    const updated = { ...element, points: route, startBinding, endBinding };
    return elbow && reroute ? { ...updated, ...routeBoundArrowGeometry(after, updated, current, previous) } : updated;
  });
  return elements.some((element, index) => element !== after.elements[index]) ? { ...after, elements } : after;
}

export function boundsOf(elements: readonly SceneElement[]): Bounds | null {
  if (!elements.length) return null;

  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  const include = (minX: number, minY: number, maxX: number, maxY: number) => {
    left = Math.min(left, minX);
    top = Math.min(top, minY);
    right = Math.max(right, maxX);
    bottom = Math.max(bottom, maxY);
  };
  for (const element of elements) {
    const center = centerOf(element);
    if (!element.points?.length) {
      const box = rotatedShapeBounds(element, center, element.angle);
      include(box.x, box.y, box.x + box.width, box.y + box.height);
      continue;
    }
    for (const point of element.points) {
      const absolute = { x: element.x + point.x, y: element.y + point.y };
      const position = element.angle ? rotated(absolute, center, element.angle) : absolute;
      include(position.x, position.y, position.x, position.y);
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
  return candidates.at(-1);
}

/** Select group members independently while keeping their bound labels. */
export class ExactSelection extends Set<string> {}

export function selectedElements(scene: Scene, ids: ReadonlySet<string>): SceneElement[] {
  const selected = new Set(ids);
  const groups = new Set<string>();
  const expandGroups = !(ids instanceof ExactSelection);
  let changed = true;
  while (changed) {
    changed = false;
    if (expandGroups) {
      for (const element of scene.elements) {
        if (!selected.has(element.id)) continue;
        for (const group of element.groupIds) groups.add(group);
      }
    }
    for (const element of scene.elements) {
      if (selected.has(element.id)) continue;
      if (element.groupIds.some((id) => groups.has(id)) ||
        (element.containerId && selected.has(element.containerId))) {
        selected.add(element.id);
        changed = true;
      }
    }
  }
  return scene.elements.filter((element) => selected.has(element.id));
}

export function editableSelection(scene: Scene, selection: ReadonlySet<string>): SceneElement[] {
  const locked = new Set(scene.elements.filter(element => element.locked).map(element => element.id));
  return selectedElements(scene, selection).filter(element =>
    !element.locked && !(element.containerId && locked.has(element.containerId)));
}

export function moveElements(scene: Scene, ids: ReadonlySet<string>, delta: Point): Scene {
  if (!delta.x && !delta.y) return scene;
  const moving = new Set(editableSelection(scene, ids).map(element => element.id));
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
    const shift = (point: Point, amount: number) => ({ x: point.x + amount * localDelta.x, y: point.y + amount * localDelta.y });
    const shiftWholeRoute = shiftedStart !== 0 && shiftedStart === shiftedEnd;
    const points = shiftWholeRoute
      ? element.points.map(point => shift(point, shiftedStart))
      : moveConnectorEnds(
        element.points,
        shiftedStart ? shift(element.points[0], shiftedStart) : undefined,
        shiftedEnd ? shift(element.points.at(-1)!, shiftedEnd) : undefined,
      );
    const elbowWaypoints = element.elbowWaypoints;
    return shiftWholeRoute && elbowWaypoints ? { ...result, points,
      elbowWaypoints: elbowWaypoints.map(point => shift(point, shiftedStart)) } : { ...result, points };
  });
  const moved = { ...scene, elements };
  const changedElbow = (element: SceneElement, index: number) => element.kind === 'arrow' && element.style.arrowStyle === 'elbow' &&
    element.points !== scene.elements[index].points;
  if (!elements.some(changedElbow)) return moved;
  const targets = new Map(elements.map(element => [element.id, element]));
  return { ...moved, elements: elements.map((element, index) => changedElbow(element, index)
    ? { ...element, ...routeBoundArrowGeometry(moved, element, targets, scene.elements[index]) } : element) };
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
