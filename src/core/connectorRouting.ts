import type { Point } from './scene';

const samePoint = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

function cardinal(normal?: Point): Point | undefined {
  if (!normal || !Number.isFinite(normal.x) || !Number.isFinite(normal.y) || !Math.hypot(normal.x, normal.y)) return undefined;
  return Math.abs(normal.x) >= Math.abs(normal.y)
    ? { x: Math.sign(normal.x), y: 0 }
    : { x: 0, y: Math.sign(normal.y) };
}

function midpointElbow(first: Point, last: Point): Point[] {
  if (first.x === last.x || first.y === last.y) return [first, last];
  if (Math.abs(last.x - first.x) >= Math.abs(last.y - first.y)) {
    const x = (first.x + last.x) / 2;
    return [first, { x, y: first.y }, { x, y: last.y }, last];
  }
  const y = (first.y + last.y) / 2;
  return [first, { x: first.x, y }, { x: last.x, y }, last];
}

function candidateLegs(first: Point, last: Point, lead: number): Point[][] {
  const xLanes = [(first.x + last.x) / 2, Math.min(first.x, last.x) - lead, Math.max(first.x, last.x) + lead];
  const yLanes = [(first.y + last.y) / 2, Math.min(first.y, last.y) - lead, Math.max(first.y, last.y) + lead];
  return [
    [first, { x: last.x, y: first.y }, last],
    [first, { x: first.x, y: last.y }, last],
    ...xLanes.map(x => [first, { x, y: first.y }, { x, y: last.y }, last]),
    ...yLanes.map(y => [first, { x: first.x, y }, { x: last.x, y }, last]),
  ];
}

function turn(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y);
}

function simplify(points: readonly Point[]): Point[] {
  const route: Point[] = [];
  for (const point of points) {
    const last = route.at(-1);
    if (last && samePoint(last, point)) continue;
    const previous = route.at(-2);
    if (previous && last && turn(previous, last, point) > 0) route[route.length - 1] = point;
    else route.push(point);
  }
  return route;
}

function overlaps(first: Point, last: Point, otherFirst: Point, otherLast: Point) {
  return Math.max(Math.min(first.x, last.x), Math.min(otherFirst.x, otherLast.x)) <=
    Math.min(Math.max(first.x, last.x), Math.max(otherFirst.x, otherLast.x)) &&
    Math.max(Math.min(first.y, last.y), Math.min(otherFirst.y, otherLast.y)) <=
    Math.min(Math.max(first.y, last.y), Math.max(otherFirst.y, otherLast.y));
}

function simple(route: Point[]) {
  for (let index = 2; index < route.length; index++) {
    const first = route[index - 1];
    const last = route[index];
    if (turn(route[index - 2], first, last) < 0) return false;
    for (let other = 1; other < index - 1; other++) {
      if (overlaps(first, last, route[other - 1], route[other])) return false;
    }
  }
  return true;
}

function leavesPort(port: Point, next: Point, normal: Point | undefined, lead: number) {
  if (!normal) return true;
  const x = next.x - port.x;
  const y = next.y - port.y;
  return (normal.x ? y === 0 : x === 0) && x * normal.x + y * normal.y >= lead - 1e-8;
}

function fromPort(point: Point, lead: number, normal?: Point) {
  return normal ? { x: point.x + normal.x * lead, y: point.y + normal.y * lead } : point;
}

function routeLeg(first: Point, last: Point, start?: Point, end?: Point): Point[] {
  if ((!start && !end) || samePoint(first, last)) return midpointElbow(first, last);
  const lead = Math.min(24, Math.hypot(last.x - first.x, last.y - first.y) / 3);
  const startExit = fromPort(first, lead, start);
  const endExit = fromPort(last, lead, end);
  const options = [
    ...candidateLegs(first, last, lead),
    ...candidateLegs(startExit, endExit, lead).map(points => [first, ...points, last]),
  ];

  let best: Point[] | undefined;
  let bestLength = Infinity;
  for (const option of options) {
    const route = simplify(option);
    if (!leavesPort(first, route[1], start, lead) ||
        !leavesPort(last, route[route.length - 2], end, lead) || !simple(route)) continue;
    const length = route.slice(1).reduce((total, point, index) =>
      total + Math.abs(point.x - route[index].x) + Math.abs(point.y - route[index].y), 0);
    if (!best || length < bestLength || (length === bestLength && route.length < best.length)) {
      best = route;
      bestLength = length;
    }
  }
  return best ?? simplify([first, ...midpointElbow(startExit, endExit), last]);
}

export function routeAnchoredElbow(points: readonly Point[], start?: Point, end?: Point): Point[] {
  if (points.length < 2) return [...points];
  const departure = cardinal(start);
  const arrival = cardinal(end);
  const route = [points[0]];
  for (let index = 1; index < points.length; index++) {
    const leg = routeLeg(points[index - 1], points[index], index === 1 ? departure : undefined,
      index === points.length - 1 ? arrival : undefined);
    route.push(...leg.slice(1, -1), points[index]);
  }
  return route;
}
