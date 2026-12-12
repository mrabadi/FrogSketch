import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyScene, makeElement } from '../src/core/scene';
import { alignElements, distributeElements } from '../src/renderer/editorActions';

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
