import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyScene, ExactSelection, makeElement } from '../src/core/scene';
import { alignElements, distributeElements, flipElements, selectionSpacing } from '../src/renderer/editorActions';

test('Align and distribute move groups and bound labels as units', () => {
  const scene = emptyScene();
  const mode = scene.mode;
  const left = makeElement('rectangle', mode, { x: 20, y: 20, width: 100, height: 60 });
  const middle = makeElement('rectangle', mode, { x: 190, y: 170, width: 120, height: 80 });
  const label = makeElement('text', mode, { x: 210, y: 195, width: 80, height: 30 }, { containerId: middle.id });
  const right = makeElement('diamond', mode, { x: 460, y: 250, width: 100, height: 80 }, { groupIds: ['right-group'] });
  const companion = makeElement('ellipse', mode, { x: 500, y: 340, width: 40, height: 40 }, { groupIds: ['right-group'] });
  scene.elements = [left, middle, label, right, companion];
  const ids = new Set([left.id, middle.id, right.id]);

  const aligned = alignElements(scene, ids, 'left');
  assert.equal(aligned.elements[1].x, left.x);
  assert.equal(aligned.elements[2].x - aligned.elements[1].x, 20, 'A label keeps its position inside its container');
  assert.equal(aligned.elements[4].x - aligned.elements[3].x, 40, 'Group members keep their offsets');

  const distributed = distributeElements(scene, ids, 'x');
  const firstGap = distributed.elements[1].x - (distributed.elements[0].x + distributed.elements[0].width);
  const secondGap = distributed.elements[3].x - (distributed.elements[1].x + distributed.elements[1].width);
  assert.equal(firstGap, secondGap);
  assert.equal(distributed.elements[2].x - distributed.elements[1].x, 20);
  assert.deepEqual(distributed.elements[4], companion);
});

test('an explicit gap keeps a group anchored and moves a labeled object on either axis', () => {
  const scene = emptyScene();
  const first = makeElement('rectangle', scene.mode, { x: 20, y: 24, width: 30, height: 24 }, { groupIds: ['group'] });
  const second = makeElement('ellipse', scene.mode, { x: 56, y: 10, width: 20, height: 44 }, { groupIds: ['group'] });
  const target = makeElement('rectangle', scene.mode, { x: 200, y: 200, width: 48, height: 36 });
  const label = makeElement('text', scene.mode, { x: 207, y: 209, width: 20, height: 11 }, { containerId: target.id });
  scene.elements = [first, second, target, label];
  const selected = new Set([first.id, target.id]);

  const across = distributeElements(scene, selected, 'x', 16.5);
  assert.equal(across.elements[2].x, 92.5);
  assert.equal(across.elements[2].y, 200);
  assert.equal(across.elements[3].x - across.elements[2].x, 7);
  const down = distributeElements(across, selected, 'y', 7);
  assert.equal(down.elements[2].y, 61);
  assert.equal(down.elements[2].x, 92.5);
  assert.equal(down.elements[3].y - down.elements[2].y, 9);
  assert.deepEqual(down.elements.slice(0, 2), [first, second]);
});

test('spacing reports a common nonnegative gap per axis and keeps unequal gaps mixed', () => {
  const scene = emptyScene();
  scene.elements = [
    makeElement('rectangle', scene.mode, { x: 20, y: 15, width: 30, height: 20 }),
    makeElement('ellipse', scene.mode, { x: 65, y: 100, width: 45, height: 30 }),
    makeElement('diamond', scene.mode, { x: 125, y: 170, width: 35, height: 24 }),
  ];
  const selected = new Set(scene.elements.map(item => item.id));
  assert.deepEqual(selectionSpacing(scene, selected), { x: 15, y: undefined });
  assert.deepEqual(selectionSpacing(distributeElements(scene, selected, 'y', 0), selected), { x: 15, y: 0 });
  assert.equal(selectionSpacing(scene, new Set([scene.elements[0].id])), null);
  assert.equal(distributeElements(scene, selected, 'x', -1), scene);
});

test('individually selected group members align without moving unselected siblings', () => {
  const scene = emptyScene();
  const first = makeElement('rectangle', scene.mode, { x: 20, y: 20, width: 40, height: 40 }, { groupIds: ['group'] });
  const second = makeElement('ellipse', scene.mode, { x: 100, y: 120, width: 40, height: 40 }, { groupIds: ['group'] });
  const unselected = makeElement('diamond', scene.mode, { x: 200, y: 200, width: 40, height: 40 }, { groupIds: ['group'] });
  scene.elements = [first, second, unselected];
  const aligned = alignElements(scene, new ExactSelection([first.id, second.id]), 'left');
  assert.equal(aligned.elements[1].x, first.x);
  assert.strictEqual(aligned.elements[2], unselected);
});

test('flipping shapes reflects their arrow attachments without moving unselected endpoints', () => {
  const scene = emptyScene();
  const shape = makeElement('rectangle', scene.mode, { x: 20, y: 20, width: 40, height: 40 });
  const companion = makeElement('diamond', scene.mode, { x: 100, y: 120, width: 60, height: 40 });
  const arrow = makeElement('arrow', scene.mode, { x: 65, y: 40, width: 115, height: 35 }, {
    points: [{ x: 0, y: 0 }, { x: 115, y: 35 }],
    startBinding: { elementId: shape.id },
  });
  scene.elements = [shape, companion, arrow];
  const flipped = flipElements(scene, new Set([shape.id, companion.id]), 'x');
  const connector = flipped.elements[2];
  const endpoints = connector.points!.map(point => ({ x: connector.x + point.x, y: connector.y + point.y }));
  assert.deepEqual(endpoints[0], { x: 115, y: 40 });
  assert.deepEqual(endpoints.at(-1), { x: 180, y: 75 });
  assert.equal(connector.startBinding?.elementId, flipped.elements[0].id);
});
