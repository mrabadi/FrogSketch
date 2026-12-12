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

test('Codex connects an existing shape and a new reference without any arrow coordinates', () => {
  const scene = emptyScene();
  const source = makeElement('rectangle', scene.mode, { x: 20, y: 30, width: 100, height: 60 });
  scene.elements = [source];
  const result = applyProposal(scene, {
    documentId: scene.id, revision: 0, summary: 'Connect Start to Review',
    operations: [
      { type: 'add', ref: 'review', element: { kind: 'diamond', x: 285, y: 145, width: 120, height: 100 } },
      { type: 'add', element: { kind: 'arrow', startElementId: source.id, endElementId: 'review' } },
    ],
  }, 0);
  const [, review, arrow] = result.elements;
  assert.equal(arrow.startBinding?.elementId, source.id);
  assert.equal(arrow.endBinding?.elementId, review.id);
  const points = arrow.points!.map(({ x, y }) => ({ x: x + arrow.x, y: y + arrow.y }));
  assert.deepEqual(points[0], { x: 125, y: 60 });
  assert.deepEqual(points.at(-1), { x: 280, y: 195 });
  assert.ok(points.every((point, index) => !index || point.x === points[index - 1].x || point.y === points[index - 1].y));
  assert.ok(points[1].x > points[0].x, 'The connector leaves the right-facing source port moving right');
  assert.equal(points.at(-2)?.y, points.at(-1)?.y, 'The connector approaches the target’s left port from the left');
});

test('Codex honors rotated named ports and can rebind one end while keeping the other attached', () => {
  const scene = emptyScene();
  const source = makeElement('rectangle', scene.mode, { x: 40, y: 60, width: 120, height: 60 }, { angle: Math.PI / 2 });
  const target = makeElement('ellipse', scene.mode, { x: 400, y: 120, width: 100, height: 80 });
  scene.elements = [source, target];
  const placed = applyProposal(scene, {
    documentId: scene.id, revision: 0, summary: 'Connect specific ports',
    operations: [{
      type: 'add', element: {
        kind: 'arrow', startElementId: source.id, startPort: 'top',
        endElementId: target.id, endPort: 'bottom',
      },
    }],
  }, 0);
  const arrow = placed.elements[2];
  const endpoints = (element: typeof arrow) => [element.points![0], element.points!.at(-1)!]
    .map(({ x, y }) => ({ x: x + element.x, y: y + element.y }));
  assert.deepEqual(endpoints(arrow), [{ x: 135, y: 90 }, { x: 450, y: 205 }]);
  assert.ok(arrow.startBinding!.fixedPoint![1] < 0, 'Excalidraw export metadata records the shape-local top port');
  assert.ok(arrow.endBinding!.fixedPoint![1] > 1);

  const rebound = applyProposal(placed, {
    documentId: scene.id, revision: 1, summary: 'Attach to the top of the target',
    operations: [{ type: 'update', id: arrow.id, changes: { endElementId: target.id, endPort: 'top' } }],
  }, 1).elements[2];
  assert.deepEqual(endpoints(rebound), [{ x: 135, y: 90 }, { x: 450, y: 115 }]);
  assert.equal(rebound.startBinding, arrow.startBinding);
  assert.ok(rebound.endBinding!.fixedPoint![1] < 0);
});

test('resizing a proposed shape keeps its existing attachment and updates the exported port ratio', () => {
  const scene = emptyScene();
  const source = makeElement('rectangle', scene.mode, { x: 20, y: 30, width: 100, height: 60 });
  scene.elements = [source];
  const result = applyProposal(scene, {
    documentId: scene.id, revision: 0, summary: 'Connect Start to Review and resize Review',
    operations: [
      { type: 'add', ref: 'review', element: { kind: 'rectangle', x: 300, y: 100, width: 100, height: 60 } },
      { type: 'add', element: { kind: 'arrow', startElementId: source.id, endElementId: 'review' } },
      { type: 'update', id: 'review', changes: { width: 160, height: 120 } },
    ],
  }, 0);
  const arrow = result.elements[2];
  const endpoint = arrow.points!.at(-1)!;
  assert.deepEqual({ x: arrow.x + endpoint.x, y: arrow.y + endpoint.y }, { x: 295, y: 160 });
  assert.equal(arrow.endBinding?.fixedPoint?.[0], -5 / 160);
  assert.equal(arrow.startBinding?.elementId, source.id);
});

test('a positioned arrow repairs a dangling bound end and preserves its free endpoint', () => {
  const scene = emptyScene();
  const source = makeElement('rectangle', scene.mode, { x: 100, y: 200, width: 100, height: 100 });
  scene.elements = [source];
  const result = applyProposal(scene, {
    documentId: scene.id, revision: 0, summary: 'Connect to a free position',
    operations: [{ type: 'add', element: {
      kind: 'arrow', x: 10, y: 40, width: 390, height: 80, startElementId: source.id,
    } }],
  }, 0);
  const arrow = result.elements[1];
  const absolute = ({ x, y }: { x: number; y: number }) => ({ x: arrow.x + x, y: arrow.y + y });
  assert.deepEqual(absolute(arrow.points![0]), { x: 205, y: 250 });
  assert.deepEqual(absolute(arrow.points!.at(-1)!), { x: 400, y: 120 });
  assert.equal(arrow.startBinding?.elementId, source.id);
  assert.equal(arrow.endBinding, undefined);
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
