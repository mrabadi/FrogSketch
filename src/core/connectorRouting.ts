import type { Bounds, Point } from './scene';

type EndpointBounds = { startBounds?: Bounds; endBounds?: Bounds };
type Rectangle = { left: number; right: number; top: number; bottom: number };
type Direction = 0 | 1 | 2 | 3;
type Step = { column: number; row: number; heading?: Direction; cost: number; previous?: Step };
type Terminal = { point: Point; exit: Point; heading?: Direction };
type PinnedElbow = { points: readonly Point[]; pins: Point[] };

const directions = [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }];
const turnCost = 18;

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

export function simplifyElbowPath(points: readonly Point[]): Point[] {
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
    const route = simplifyElbowPath(option);
    if (!leavesPort(first, route[1], start, lead) ||
        !leavesPort(last, route[route.length - 2], end, lead) || !simple(route)) continue;
    const length = route.slice(1).reduce((total, point, index) =>
      total + Math.abs(point.x - route[index].x) + Math.abs(point.y - route[index].y), 0);
    if (!best || length < bestLength || (length === bestLength && route.length < best.length)) {
      best = route;
      bestLength = length;
    }
  }
  return best ?? simplifyElbowPath([first, ...midpointElbow(startExit, endExit), last]);
}

function obstacle(bounds: Bounds | undefined, padding: number): Rectangle | undefined {
  if (!bounds) return undefined;
  return {
    left: bounds.x - padding, right: bounds.x + bounds.width + padding,
    top: bounds.y - padding, bottom: bounds.y + bounds.height + padding,
  };
}

function blocks(first: Point, last: Point, box: Rectangle) {
  return Math.max(first.x, last.x) > box.left && Math.min(first.x, last.x) < box.right &&
    Math.max(first.y, last.y) > box.top && Math.min(first.y, last.y) < box.bottom;
}

function exitPoint(port: Point, normal: Point | undefined, box: Rectangle | undefined, lead: number) {
  const exit = fromPort(port, lead, normal);
  if (!normal || !box) return exit;
  return normal.x ? { x: normal.x > 0 ? Math.max(exit.x, box.right) : Math.min(exit.x, box.left), y: exit.y } :
    { x: exit.x, y: normal.y > 0 ? Math.max(exit.y, box.bottom) : Math.min(exit.y, box.top) };
}

function heading(normal?: Point): Direction | undefined {
  if (!normal) return undefined;
  return directions.findIndex(direction => samePoint(direction, normal)) as Direction;
}

function movement(from: Point, to: Point): Direction | undefined {
  if (samePoint(from, to) || (from.x !== to.x && from.y !== to.y)) return undefined;
  return heading({ x: Math.sign(to.x - from.x), y: Math.sign(to.y - from.y) });
}

function reverse(direction: Direction): Direction {
  return ((direction + 2) % 4) as Direction;
}

function lanes(first: number, last: number, edges: number[], margin: number) {
  const values = [first, last, ...edges];
  return [...new Set([...values, (first + last) / 2, Math.min(...values) - margin, Math.max(...values) + margin])]
    .sort((a, b) => a - b);
}

function alongGrid(start: Terminal, end: Terminal, obstacles: Rectangle[], margin: number): Point[] | undefined {
  const { point: first, exit: startExit, heading: startHeading } = start;
  const { point: last, exit: endExit, heading: endHeading } = end;
  const x = lanes(startExit.x, endExit.x, obstacles.flatMap(box => [box.left, box.right]), margin);
  const y = lanes(startExit.y, endExit.y, obstacles.flatMap(box => [box.top, box.bottom]), margin);
  const position = (step: Step) => ({ x: x[step.column], y: y[step.row] });
  const origin: Step = { column: x.indexOf(startExit.x), row: y.indexOf(startExit.y), heading: startHeading, cost: 0 };
  const destination = { column: x.indexOf(endExit.x), row: y.indexOf(endExit.y) };
  const open = [origin];
  const costs = new Map<number, number>();
  const key = (step: Step) => (step.row * x.length + step.column) * 5 + (step.heading ?? 4);
  // Obstacle edges and the terminal exits define a small graph of orthogonal lanes.
  // The same crossing reached from different headings can have a different continuation.
  while (open.length) {
    const lowest = open.reduce((best, step, index) => step.cost < open[best].cost ? index : best, 0);
    const [current] = open.splice(lowest, 1);
    if (current.cost > (costs.get(key(current)) ?? Infinity)) continue;
    if (current.column === destination.column && current.row === destination.row && current.heading !== endHeading) {
      const points: Point[] = [last];
      for (let step: Step | undefined = current; step; step = step.previous) points.push(position(step));
      points.push(first);
      const route = simplifyElbowPath(points.reverse());
      if (simple(route)) return route;
      continue;
    }
    const here = position(current);
    for (const [index, direction] of directions.entries()) {
      if (current.heading !== undefined && reverse(current.heading) === index) continue;
      const column = current.column + direction.x;
      const row = current.row + direction.y;
      if (column < 0 || column >= x.length || row < 0 || row >= y.length) continue;
      const next = { x: x[column], y: y[row] };
      if (samePoint(next, startExit) || (samePoint(next, endExit) && index === endHeading)) continue;
      if (obstacles.some(box => blocks(here, next, box))) continue;
      // The route body must not double back across either terminal stub.
      if ((!samePoint(here, startExit) && overlaps(here, next, first, startExit)) ||
          (!samePoint(next, endExit) && overlaps(here, next, endExit, last))) continue;
      const bend = index === current.heading || current.heading === undefined ? 0 : turnCost;
      const incomingBend = samePoint(next, endExit) && endHeading !== undefined && reverse(endHeading) !== index ? turnCost : 0;
      const step: Step = { column, row, heading: index as Direction, previous: current,
        cost: current.cost + Math.abs(next.x - here.x) + Math.abs(next.y - here.y) + bend + incomingBend };
      if (step.cost >= (costs.get(key(step)) ?? Infinity)) continue;
      costs.set(key(step), step.cost);
      open.push(step);
    }
  }
  return undefined;
}

function routeAround(first: Point, last: Point, start: Point | undefined, end: Point | undefined,
  bounds: EndpointBounds, previous?: Direction, next?: Direction): Point[] | undefined {
  if (samePoint(first, last)) return undefined;
  const lead = Math.min(24, Math.hypot(last.x - first.x, last.y - first.y) / 3);
  const startHeading = heading(start) ?? previous;
  const endHeading = heading(end) ?? (next === undefined ? undefined : reverse(next));
  // Try less clearance for crowded ports before falling back for overlapping shapes.
  for (const padding of [12, 4, 0]) {
    const startBox = obstacle(bounds.startBounds, padding);
    const endBox = obstacle(bounds.endBounds, padding);
    const obstacles = [startBox, endBox].filter(box => box !== undefined);
    const startExit = exitPoint(first, start, startBox, Math.min(lead, padding * 2 + 1));
    const endExit = exitPoint(last, end, endBox, Math.min(lead, padding * 2 + 1));
    if ((start && endBox && blocks(first, startExit, endBox)) || (end && startBox && blocks(last, endExit, startBox))) continue;
    if (startHeading === undefined && endHeading === undefined) {
      const direct = midpointElbow(first, last);
      if (!direct.slice(1).some((point, index) => obstacles.some(box => blocks(direct[index], point, box)))) return direct;
    }
    const route = alongGrid({ point: first, exit: startExit, heading: startHeading },
      { point: last, exit: endExit, heading: endHeading }, obstacles, Math.max(12, lead));
    if (route) return route;
  }
  return undefined;
}

function railAxis(first: Point, last: Point): keyof Point | undefined {
  if (first.x === last.x && first.y !== last.y) return 'y';
  if (first.y === last.y && first.x !== last.x) return 'x';
}

function pinnedPairIndex(points: readonly Point[], pins: readonly Point[], segmentIndex: number): number {
  const first = points[segmentIndex];
  const last = points[segmentIndex + 1];
  if (!first || !last) return -1;
  const axis = railAxis(first, last);
  if (!axis) return -1;
  const pair = pins.findIndex((point, index) => index + 1 < pins.length && samePoint(point, first) && samePoint(pins[index + 1], last));
  if (pair >= 0) return pair;
  if (pins.length === 2 && samePoint(pins[0], pins[1]) && (samePoint(first, pins[0]) || samePoint(last, pins[0]))) {
    const alignment = railAxis(points[0], points.at(-1)!);
    if (alignment && alignment !== axis) return 0;
  }
  return -1;
}

export function isPinnedElbowSegment(points: readonly Point[], pins: readonly Point[], segmentIndex: number): boolean {
  return pinnedPairIndex(points, pins, segmentIndex) >= 0;
}

export function removeElbowWaypoints(points: readonly Point[], pins: readonly Point[], segmentIndex: number): readonly Point[] {
  const pair = pinnedPairIndex(points, pins, segmentIndex);
  if (pair < 0) return pins;
  const keepStart = pinnedPairIndex(points, pins, segmentIndex - 1) === pair - 1 && pair > 0;
  const keepEnd = pinnedPairIndex(points, pins, segmentIndex + 1) === pair + 1;
  if (keepStart && keepEnd) return pins;
  return pins.filter((_, index) => (index !== pair || keepStart) && (index !== pair + 1 || keepEnd));
}

export function stretchElbowWaypoints(before: PinnedElbow, after: PinnedElbow, start?: Point, end?: Point): Point[] {
  const { points, pins } = after;
  if (pins.length < 2 || before.pins.length !== pins.length || before.points.length < 2) return pins;
  const last = pins.length - 1;
  const startFacing = cardinal(start);
  const endFacing = cardinal(end);
  const collapsed = pins.length === 2 && samePoint(pins[0], pins[1]) && startFacing && endFacing &&
    Math.abs(startFacing.x) === Math.abs(endFacing.x);
  const collapsedAxis = collapsed ? (startFacing.x ? 'y' : 'x') : undefined;
  const firstAxis = collapsedAxis ?? railAxis(pins[0], pins[1]);
  const lastAxis = collapsedAxis ?? railAxis(pins[last - 1], pins[last]);
  const firstPort = points[0];
  const lastPort = points.at(-1)!;
  const meetsRail = (pin: Point, port: Point, axis: keyof Point | undefined, facing: Point | undefined) => {
    if (!axis || !facing) return false;
    const across = axis === 'x' ? 'y' : 'x';
    return facing[axis] === 0 && (pin[across] - port[across]) * facing[across] > 0;
  };
  const startFits = meetsRail(pins[0], firstPort, firstAxis, startFacing);
  const endFits = meetsRail(pins[last], lastPort, lastAxis, endFacing);
  const headJoins = firstAxis && samePoint(before.points[1], before.pins[0]) &&
    before.points[0][firstAxis] === before.pins[0][firstAxis];
  const tailJoins = lastAxis && samePoint(before.points.at(-2)!, before.pins[last]) &&
    before.points.at(-1)![lastAxis] === before.pins[last][lastAxis];
  // A single rail pinned across both ports can also repair an old route where one end grew an extra jog.
  const sameRail = pins.length === 2 && startFits && endFits && (headJoins || tailJoins || collapsed);
  const next = [...pins];
  if (firstAxis && startFits && (headJoins || sameRail)) next[0] = { ...pins[0], [firstAxis]: firstPort[firstAxis] };
  if (lastAxis && endFits && (tailJoins || sameRail)) next[last] = { ...pins[last], [lastAxis]: lastPort[lastAxis] };
  if (!sameRail && (samePoint(next[0], next[1]) || samePoint(next[last - 1], next[last]))) return pins;
  return next;
}

function routeCollapsedRail(first: Point, last: Point, pin: Point, start: Point | undefined, end: Point | undefined,
  bounds: EndpointBounds): Point[] {
  const route = routeAround(first, last, start, end, bounds) ?? routeLeg(first, last, start, end);
  if (!start || !end || !samePoint(start, end) || samePoint(first, last)) return route;
  const across = start.x ? 'x' : 'y';
  const sign = start[across];
  const outer = Math.max(...route.map(point => sign * point[across]));
  if (sign * pin[across] <= outer) return route;
  // At zero span a visible U would retrace itself. Draw the clearance detour out to the same rail.
  return route.map(point => sign * point[across] === outer ? { ...point, [across]: pin[across] } : point);
}

export function routeAnchoredElbow(points: readonly Point[], start?: Point, end?: Point, bounds?: EndpointBounds): Point[] {
  if (points.length < 2) return [...points];
  const departure = cardinal(start);
  const arrival = cardinal(end);
  if (points.length === 4 && samePoint(points[1], points[2])) {
    return routeCollapsedRail(points[0], points[3], points[1], departure, arrival, bounds ?? {});
  }
  const route = [points[0]];
  for (let index = 1; index < points.length; index++) {
    const first = points[index - 1];
    const last = points[index];
    const startNormal = index === 1 ? departure : undefined;
    const endNormal = index === points.length - 1 ? arrival : undefined;
    const previous = route.length > 1 ? movement(route.at(-2)!, first) : undefined;
    const next = index + 1 < points.length - 1 ? movement(last, points[index + 1]) : undefined;
    const fixedSegment = index > 1 && index < points.length - 1 && movement(first, last) !== undefined;
    const needsRouting = bounds?.startBounds || bounds?.endBounds || previous !== undefined || next !== undefined;
    const routed = fixedSegment ? [first, last] : needsRouting
      ? routeAround(first, last, startNormal, endNormal, bounds ?? {}, previous, next) : undefined;
    const leg = routed ?? routeLeg(first, last, startNormal, endNormal);
    route.push(...leg.slice(1, -1), last);
  }
  return route;
}
