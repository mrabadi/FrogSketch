import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as connectors from '../src/core/connectorRouting';
import { emptyScene, makeElement, moveElements, routeBoundArrow, type Bounds, type Point } from '../src/core/scene';

function heading(from: Point, to: Point): Point {
  return { x: Math.sign(to.x - from.x), y: Math.sign(to.y - from.y) };
}

function expectOrthogonal(points: readonly Point[]) {
  for (let index = 1; index < points.length; index++) {
    const direction = heading(points[index - 1], points[index]);
    assert.equal(Math.abs(direction.x) + Math.abs(direction.y), 1);
  }
}

test('an elbow leaves the rectangle to the right and goes down into the diamond', () => {
  const start = { x: 493, y: 145 };
  const end = { x: 681, y: 357 };
  const route = connectors.routeAnchoredElbow([start, end], { x: 1, y: 0 }, { x: 0, y: -1 });
  assert.deepEqual(route, [start, { x: 681, y: 145 }, end]);
});

test('close side ports keep a visible outward run and avoid reversing a straight segment', () => {
  const start = { x: 0, y: 0 };
  const end = { x: 4, y: 120 };
  const close = connectors.routeAnchoredElbow([start, end], { x: 1, y: 0 }, { x: 0, y: -1 });
  expectOrthogonal(close);
  assert.deepEqual(heading(close[0], close[1]), { x: 1, y: 0 });
  assert.ok(close[1].x >= 12);
  assert.deepEqual(heading(close.at(-2)!, end), { x: 0, y: 1 });

  const alignedEnd = { x: 100, y: 0 };
  const sameSide = connectors.routeAnchoredElbow([start, alignedEnd], { x: 1, y: 0 }, { x: 1, y: 0 });
  expectOrthogonal(sameSide);
  assert.deepEqual(heading(sameSide[0], sameSide[1]), { x: 1, y: 0 });
  assert.deepEqual(heading(sameSide.at(-2)!, alignedEnd), { x: -1, y: 0 });
  assert.ok(sameSide.some(point => point.y !== 0));
});

test('anchored elbows keep authored waypoints intact and quantize rotated port directions', () => {
  const start = { x: 30, y: 80 };
  const first = { x: 100, y: 80 };
  const second = { x: 100, y: 180 };
  const end = { x: 220, y: 245 };
  const route = connectors.routeAnchoredElbow([start, first, second, end], { x: 0.866, y: 0.5 }, { x: -0.5, y: -0.866 });
  expectOrthogonal(route);
  assert.ok(route.indexOf(first) > 0);
  assert.ok(route.indexOf(second) > route.indexOf(first));
  assert.deepEqual(heading(route[0], route[1]), { x: 1, y: 0 });
  assert.deepEqual(heading(route.at(-2)!, end), { x: 0, y: 1 });
});

test('an unbound elbow retains balanced midpoint routing', () => {
  assert.deepEqual(connectors.routeAnchoredElbow([{ x: 0, y: 0 }, { x: 20, y: 40 }]), [
    { x: 0, y: 0 }, { x: 0, y: 20 }, { x: 20, y: 20 }, { x: 20, y: 40 },
  ]);
});

function expectSimple(points: readonly Point[]) {
  expectOrthogonal(points);
  for (let index = 2; index < points.length; index++) {
    const before = heading(points[index - 2], points[index - 1]);
    const after = heading(points[index - 1], points[index]);
    assert.ok(before.x * after.x + before.y * after.y >= 0, 'A bend cannot double back');
    for (let other = 1; other < index - 1; other++) {
      const a = points[index - 1];
      const b = points[index];
      const c = points[other - 1];
      const d = points[other];
      assert.ok(Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) > Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) ||
        Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)) > Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)),
      'Nonadjacent segments cannot touch');
    }
  }
}

function expectOutside(points: readonly Point[], box: Bounds) {
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1];
    const b = points[index];
    assert.ok(Math.max(a.x, b.x) <= box.x || Math.min(a.x, b.x) >= box.x + box.width ||
      Math.max(a.y, b.y) <= box.y || Math.min(a.y, b.y) >= box.y + box.height,
    'The route cannot enter either bound shape');
  }
}

test('outward-facing ports on reversed shapes route around both outlines', () => {
  const startBounds = { x: 400, y: 50, width: 150, height: 110 };
  const endBounds = { x: 40, y: 60, width: 170, height: 90 };
  const start = { x: 555, y: 105 };
  const end = { x: 35, y: 105 };
  const route = connectors.routeAnchoredElbow([start, end], { x: 1, y: 0 }, { x: -1, y: 0 }, { startBounds, endBounds });
  expectSimple(route);
  expectOutside(route, startBounds);
  expectOutside(route, endBounds);
  assert.deepEqual(heading(route[0], route[1]), { x: 1, y: 0 });
  assert.deepEqual(heading(route.at(-2)!, end), { x: 1, y: 0 });
});

test('moving the diamond below the box and rebinding on the right discards stale elbow bends', () => {
  const scene = emptyScene();
  const box = makeElement('rectangle', scene.mode, { x: 301, y: 79, width: 223, height: 223 });
  const diamond = makeElement('diamond', scene.mode, { x: 710, y: 96, width: 278, height: 188 });
  const start = { x: 529, y: 190.5 };
  const arrow = makeElement('arrow', scene.mode, { x: 0, y: 0, width: 1000, height: 700 }, {
    points: [start, { x: 604, y: start.y }, { x: 604, y: 190 }, { x: 705, y: 190 }],
    startBinding: { elementId: box.id }, endBinding: { elementId: diamond.id },
  });
  const moved = moveElements({ ...scene, elements: [box, diamond, arrow] }, new Set([diamond.id]), { x: -449, y: 350 });
  const movedArrow = moved.elements[2];
  const movedDiamond = moved.elements[1];
  expectSimple(movedArrow.points!);
  expectOutside(movedArrow.points!, box);
  expectOutside(movedArrow.points!, movedDiamond);

  const end = { x: 544, y: 540 };
  const oldBends = movedArrow.points!.slice(0, -1);
  const route = routeBoundArrow(moved, { ...movedArrow, points: [...oldBends, end] });
  expectSimple(route);
  expectOutside(route, box);
  expectOutside(route, movedDiamond);
  assert.deepEqual(route[0], start);
  assert.deepEqual(route.at(-1), end);
  assert.equal(route.length, 4);
  assert.deepEqual(heading(route[0], route[1]), { x: 1, y: 0 });
  assert.deepEqual(heading(route.at(-2)!, end), { x: -1, y: 0 });
});

test('route reflow preserves a manually placed segment and discards only generated bends', () => {
  const scene = emptyScene();
  const box = makeElement('rectangle', scene.mode, { x: 10, y: 10, width: 110, height: 100 });
  const diamond = makeElement('diamond', scene.mode, { x: 360, y: 160, width: 120, height: 120 });
  const start = { x: 125, y: 60 };
  const first = { x: 230, y: 50 };
  const second = { x: 230, y: 145 };
  const end = { x: 355, y: 220 };
  const arrow = makeElement('arrow', scene.mode, { x: 0, y: 0, width: 500, height: 300 }, {
    points: [start, { x: 180, y: 60 }, { x: 180, y: 50 }, first, second,
      { x: 270, y: 145 }, { x: 270, y: 220 }, end],
    elbowWaypoints: [first, second],
    startBinding: { elementId: box.id }, endBinding: { elementId: diamond.id },
  });
  const moved = moveElements({ ...scene, elements: [box, diamond, arrow] }, new Set([diamond.id]), { x: 105, y: 100 });
  const route = moved.elements[2].points!;
  expectSimple(route);
  assert.ok(route.indexOf(first) > 0);
  assert.strictEqual(route[route.indexOf(first) + 1], second);
  assert.ok(!route.some(({ x }) => x === 180 || x === 270), 'Only authored bends survive');
});

test('a dragged vertical elbow rail stretches when its bound diamond moves up and down', () => {
  const scene = emptyScene();
  const box = makeElement('rectangle', scene.mode, { x: 60, y: 123, width: 393, height: 232 });
  const diamond = makeElement('diamond', scene.mode, { x: 313, y: 501, width: 185, height: 160 });
  const start = { x: 458, y: 239 };
  const end = { x: 503, y: 581 };
  const rail = [{ x: 860, y: start.y }, { x: 860, y: end.y }];
  const arrow = makeElement('arrow', scene.mode, { x: 0, y: 0, width: 860, height: 581 }, {
    points: [start, ...rail, end], elbowWaypoints: rail,
    startBinding: { elementId: box.id }, endBinding: { elementId: diamond.id },
  });
  let drawing = { ...scene, elements: [box, diamond, arrow] };
  let endY = end.y;
  for (const shift of [-80, -65, 103, -300, 120]) {
    endY += shift;
    drawing = moveElements(drawing, new Set([diamond.id]), { x: 0, y: shift });
    const expectedPins = [rail[0], { x: 860, y: endY }];
    const points = drawing.elements[2].points!;
    expectSimple(points);
    if (endY === start.y) {
      assert.deepEqual(points[0], start);
      assert.deepEqual(points.at(-1), { x: end.x, y: endY });
      assert.equal(Math.max(...points.map(point => point.x)), 860);
    } else {
      assert.deepEqual(points, [start, ...expectedPins, { x: end.x, y: endY }]);
    }
    assert.deepEqual(drawing.elements[2].elbowWaypoints, expectedPins);
  }
  const alreadyMoved = { ...diamond, y: 421 };
  const stale = { ...arrow, points: [start, ...rail, { x: 693.5, y: 581 }, { x: 693.5, y: 501 }, { x: end.x, y: 501 }] };
  const repaired = moveElements({ ...scene, elements: [box, alreadyMoved, stale] }, new Set([diamond.id]), { x: 0, y: -20 });
  assert.deepEqual(repaired.elements[2].points, [start, rail[0], { x: 860, y: 481 }, { x: end.x, y: 481 }]);
});

test('a stretched rail adds only the clearance bends needed when a shape crosses its outgoing run', () => {
  const scene = emptyScene();
  const box = makeElement('rectangle', scene.mode, { x: 350, y: 150, width: 230, height: 170 });
  const diamond = makeElement('diamond', scene.mode, { x: 620, y: 390, width: 160, height: 140 });
  const start = { x: 585, y: 235 };
  const rail = [{ x: 939, y: 235 }, { x: 939, y: 460 }];
  const arrow = makeElement('arrow', scene.mode, { x: 0, y: 0, width: 1000, height: 600 }, {
    points: [start, ...rail, { x: 785, y: 460 }], elbowWaypoints: rail,
    startBinding: { elementId: box.id }, endBinding: { elementId: diamond.id },
  });
  const moved = moveElements({ ...scene, elements: [box, diamond, arrow] }, new Set([diamond.id]), { x: 0, y: -224 });
  const route = moved.elements[2].points!;
  expectSimple(route);
  expectOutside(route, box);
  expectOutside(route, moved.elements[1]);
  const headings = route.slice(1).map((point, index) => heading(route[index], point));
  const turns = headings.slice(1).filter((point, index) => point.x !== headings[index].x || point.y !== headings[index].y);
  assert.equal(turns.length, 4);
  assert.deepEqual(moved.elements[2].elbowWaypoints, [rail[0], { x: 939, y: 236 }]);
});

test('releasing one pinned segment retains the neighboring edit and its shared corner', () => {
  assert.equal(typeof connectors.removeElbowWaypoints, 'function');
  const first = { x: 100, y: 40 };
  const shared = { x: 100, y: 90 };
  const last = { x: 180, y: 90 };
  const pins = [first, shared, last];
  const route = [{ x: 30, y: 40 }, ...pins, { x: 180, y: 130 }];
  assert.ok(connectors.isPinnedElbowSegment(route, pins, 1));
  assert.deepEqual(connectors.removeElbowWaypoints(route, pins, 1), [shared, last]);
  assert.strictEqual(connectors.removeElbowWaypoints(route, pins, 0), pins);
  assert.deepEqual(pins, [first, shared, last]);
});

test('releasing an aligned zero-span rail removes its stored pins', () => {
  const pin = { x: 500, y: 60 };
  const route = [{ x: 125, y: 60 }, { x: 150, y: 60 }, { x: 150, y: 35 }, { x: 500, y: 35 }, pin, { x: 400, y: 60 }];
  assert.ok(connectors.isPinnedElbowSegment(route, [pin, pin], 3));
  assert.deepEqual(connectors.removeElbowWaypoints(route, [pin, pin], 3), []);
  assert.ok(!connectors.isPinnedElbowSegment(route, [pin, pin], 4));
});
