import { centerOf, connectorOutward, rotated, selectedElements, type Point, type Scene } from './scene';

export const elbowSnapPixels = 6;
const origin = { x: 0, y: 0 };

function mainAxis(point: Point) {
  return Math.abs(point.x) >= Math.abs(point.y) ? 'x' : 'y';
}

export function snapElbowEndpoint(moving: Point, fixed: Point, tolerance: number, movingOutward?: Point, fixedOutward?: Point): Point {
  const separation = { x: moving.x - fixed.x, y: moving.y - fixed.y };
  const along = mainAxis(separation);
  const across = along === 'x' ? 'y' : 'x';
  if (Math.abs(separation[across]) > tolerance || Math.abs(separation[along]) <= tolerance) return moving;
  if (movingOutward && (mainAxis(movingOutward) !== along || movingOutward[along] * separation[along] >= 0)) return moving;
  if (fixedOutward && (mainAxis(fixedOutward) !== along || fixedOutward[along] * separation[along] <= 0)) return moving;
  return { ...moving, [across]: fixed[across] };
}

export function snapElbowMovement(scene: Scene, ids: ReadonlySet<string>, delta: Point, tolerance: number): Point {
  if (!delta.x && !delta.y) return delta;
  const moving = new Set(selectedElements(scene, ids).filter(element => !element.locked).map(element => element.id));
  const targets = new Map(scene.elements.map(element => [element.id, element]));
  let result = delta;
  let closest = tolerance + Number.EPSILON;
  for (const arrow of scene.elements) {
    const points = arrow.points;
    if (arrow.kind !== 'arrow' || arrow.style.arrowStyle !== 'elbow' || arrow.elbowWaypoints?.length || !points || points.length < 2) continue;
    const source = arrow.startBinding && targets.get(arrow.startBinding.elementId);
    const destination = arrow.endBinding && targets.get(arrow.endBinding.elementId);
    const movesStart = moving.has(source?.id ?? arrow.id);
    const movesEnd = moving.has(destination?.id ?? arrow.id);
    if (movesStart === movesEnd) continue;

    const start = points[0];
    const end = points.at(-1)!;
    const localDelta = rotated(delta, origin, -arrow.angle);
    const track = movesStart ? start : end;
    const mobile = { x: track.x + localDelta.x, y: track.y + localDelta.y };
    const fixed = movesStart ? end : start;
    const outward = (shape: typeof source, endpoint: Point) => shape && rotated(connectorOutward(shape,
      rotated({ x: arrow.x + endpoint.x, y: arrow.y + endpoint.y }, centerOf(arrow), arrow.angle)), origin, -arrow.angle);
    const startOutward = outward(source, start);
    const endOutward = outward(destination, end);
    const aligned = snapElbowEndpoint(mobile, fixed, tolerance,
      movesStart ? startOutward : endOutward, movesStart ? endOutward : startOutward);
    const correction = { x: aligned.x - mobile.x, y: aligned.y - mobile.y };
    const distance = Math.hypot(correction.x, correction.y);
    if (!distance || distance >= closest) continue;
    closest = distance;
    const world = rotated(correction, origin, arrow.angle);
    result = { x: delta.x + world.x, y: delta.y + world.y };
  }
  return result;
}
