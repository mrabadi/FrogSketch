import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as connectors from '../src/core/connectorRouting';
import type { Point } from '../src/core/scene';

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
