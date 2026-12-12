import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as gapSnap from '../src/core/gapSnap';

test('object snap centers a rectangle in a horizontal gap and returns matching guide intervals', () => {
  const anchors = [{ x: 420, y: 250, width: 80, height: 60 }, { x: 660, y: 250, width: 80, height: 60 }];
  const moved = { x: 542, y: 251, width: 80, height: 60 };
  const matches = gapSnap.matchSpacingGaps(moved, anchors, 7);
  assert.equal(matches.x?.offset, -2);
  assert.deepEqual(matches.x?.guides.map(({ from, to }) => [from, to]), [[500, 540], [620, 660]]);
  assert.equal(matches.y, undefined);
});

test('object snap repeats a vertical gap beside a pair only in the same visual column', () => {
  const anchors = [{ x: 420, y: 200, width: 75, height: 50 }, { x: 425, y: 410, width: 70, height: 50 }];
  const moved = { x: 423, y: 618, width: 80, height: 60 };
  const matches = gapSnap.matchSpacingGaps(moved, anchors, 7);
  assert.equal(matches.y?.offset, 2);
  assert.deepEqual(matches.y?.guides.map(({ from, to }) => [from, to]), [[250, 410], [460, 620]]);
  assert.deepEqual(gapSnap.matchSpacingGaps({ ...moved, x: 800 }, anchors, 7), {});
});
