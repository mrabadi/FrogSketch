import assert from 'node:assert/strict';
import test from 'node:test';
import { applyProposal } from '../src/codex/proposal';
import type { CodexProposal } from '../src/codex/types';
import { commit, createHistory, emptyScene, makeElement, undo } from '../src/core/scene';

test('accepting a compound proposal creates labeled shapes and native connectors as one undoable edit', () => {
  const scene = emptyScene('sketch');
  const source = makeElement('rectangle', scene.mode, { x: 20, y: 20, width: 80, height: 40 });
  scene.elements = [source];
  const proposal: CodexProposal = {
    documentId: scene.id,
    revision: 9,
    summary: 'Connect the source to review',
    operations: [
      { type: 'add', ref: 'review', element: {
        kind: 'rectangle', x: 180, y: 20, width: 80, height: 40, label: 'Review',
        fill: '#a5d8ff',
      } },
      { type: 'add', element: {
        kind: 'arrow', x: 100, y: 40, width: 80, height: 0, startElementId: source.id, endElementId: 'review',
      } },
    ],
  };
  assert.throws(() => applyProposal(scene, proposal, 10), /drawing changed/i);
  assert.throws(() => applyProposal(emptyScene(), proposal, 9), /drawing changed/i);

  const result = applyProposal(scene, proposal, 9);
  const [original, box, label, arrow] = result.elements;
  assert.equal(original, source);
  assert.equal(box.kind, 'rectangle');
  assert.equal(box.style.fill, '#a5d8ff');
  assert.equal(Object.hasOwn(box, 'label'), false);
  assert.equal(Object.hasOwn(box, 'fill'), false);
  assert.equal(label.text, 'Review');
  assert.equal(label.style.fontFamily, 'Excalifont');
  assert.equal(label.containerId, box.id);
  assert.equal(label.y + label.height / 2, box.y + box.height / 2);
  assert.ok(label.height < box.height, 'The centered text box should fit its text, not fill the entire shape.');
  assert.equal(arrow.startBinding?.elementId, source.id);
  assert.equal(arrow.endBinding?.elementId, box.id);
  assert.deepEqual(arrow.points, [{ x: 0, y: 0 }, { x: 80, y: 0 }]);
  const committed = commit(createHistory(scene), result);
  assert.equal(undo(committed).present, scene);
  assert.equal(scene.elements.length, 1);
});

test('moving a box with Codex carries its label and keeps connected arrows attached', () => {
  const scene = emptyScene();
  const box = makeElement('rectangle', scene.mode, { x: 20, y: 20, width: 80, height: 40 });
  const label = makeElement('text', scene.mode, { x: 20, y: 27, width: 80, height: 25 }, { containerId: box.id });
  const link = makeElement('arrow', scene.mode, { x: 100, y: 40, width: 100, height: 0 }, {
    points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], startBinding: { elementId: box.id },
  });
  scene.elements = [box, label, link];
  const result = applyProposal(scene, {
    documentId: scene.id, revision: 0, summary: 'Move the box',
    operations: [{ type: 'update', id: box.id, changes: { x: 40, y: 50 } }],
  }, 0);
  assert.equal(result.elements[0].x, 40);
  assert.equal(result.elements[1].x, 40);
  assert.equal(result.elements[1].y, 57);
  const route = result.elements[2].points!;
  assert.deepEqual(route[0], { x: 20, y: 30 });
  assert.deepEqual(route.at(-1), { x: 100, y: 0 });
  assert.ok(route.every((point, index) => !index || point.x === route[index - 1].x || point.y === route[index - 1].y),
    'A connected elbow arrow keeps a right-angle route when Codex moves its box');
  assert.deepEqual(result.elements[2].startBinding, { elementId: box.id });
});
