import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as output from '../src/core/export';
import { emptyScene, makeElement } from '../src/core/scene';

test('Image export crops to visible objects with selectable padding and raster scale', () => {
  assert.equal(typeof Reflect.get(output, 'exportLayout'), 'function', 'A cropped image must map scene units into image pixels');
  const scene = emptyScene();
  const first = makeElement('rectangle', 'professional', { x: -100, y: 20, width: 40, height: 50 });
  const second = makeElement('ellipse', 'professional', { x: 300, y: 25, width: 70, height: 40 });
  scene.elements = [first, second];
  const result = output.exportLayout(scene, { ids: new Set([first.id]), padding: 12, scale: 2 });
  assert.deepEqual(result.bounds, { x: -113, y: 7, width: 66, height: 76 });
  assert.equal(result.width, 132);
  assert.equal(result.height, 152);
  assert.deepEqual(result.elements, [first]);
  assert.throws(() => output.exportLayout(emptyScene(), {}), /draw|empty/i);
});

test('A horizontal arrow crops around its painted head without symmetric extra margins', () => {
  const scene = emptyScene();
  const arrow = makeElement('arrow', 'professional', { x: 75, y: 20, width: 100, height: 0 });
  arrow.points = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
  arrow.style.startHead = 'triangle';
  arrow.style.endHead = 'none';
  scene.elements = [arrow];
  assert.deepEqual(output.exportLayout(scene, {}).bounds, { x: 74, y: 15, width: 102, height: 10 });
});

test('zero-padding crops include the visible width of high-pressure pen strokes', () => {
  const scene = emptyScene();
  const stroke = makeElement('freedraw', scene.mode, { x: 30, y: 70, width: 100, height: 0 }, {
    points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], pressures: [1, 1],
  });
  stroke.style.strokeWidth = 20;
  scene.elements = [stroke];
  assert.deepEqual(output.exportLayout(scene, {}).bounds, { x: 30, y: 56, width: 100, height: 28 });
});
