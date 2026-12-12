import assert from 'node:assert/strict';
import { test } from 'node:test';
import { convertColor, convertFillColor, paletteColors, pickerPalette } from '../src/core/palette';
import * as editor from '../src/core/scene';

test('Convert applies the target style while keeping layout, fill state, and heads on their original ends', () => {
  assert.equal(typeof Reflect.get(editor, 'convertScene'), 'function', 'The scene must support Convert');
  const scene = editor.emptyScene();
  const arrow = editor.makeElement('arrow', 'professional', { x: 10, y: 22, width: 80, height: 20 });
  arrow.style.startHead = 'triangle';
  arrow.style.endHead = 'none';
  arrow.style.stroke = '#2F6B57';
  arrow.points = [{ x: 0, y: 0 }, { x: 80, y: 20 }];
  const label = editor.makeElement('text', 'professional', { x: 47, y: 15, width: 90, height: 24 });
  label.style.fontFamily = 'Verdana';
  label.style.fill = 'transparent';
  const box = editor.makeElement('rectangle', 'professional', { x: 100, y: 110, width: 60, height: 36 });
  box.style.fill = '#EDCFD3';
  box.style.fillStyle = 'dots';
  scene.elements = [arrow, label, box];

  const sketch = editor.convertScene(scene, 'sketch');
  assert.equal(sketch.mode, 'sketch');
  assert.equal(sketch.elements[0].style.startHead, 'arrow');
  assert.equal(sketch.elements[0].style.endHead, 'none');
  assert.equal(sketch.elements[0].style.stroke, '#2f9e44');
  assert.deepEqual(sketch.elements[0].points, arrow.points);
  assert.equal(sketch.elements[1].style.fontFamily, 'Excalifont');
  assert.equal(sketch.elements[1].style.fill, 'transparent');
  assert.equal(sketch.elements[2].style.fill, '#fff5f5');
  assert.equal(sketch.elements[2].style.fillStyle, 'hachure');
  assert.equal(scene.elements[1].style.fontFamily, 'Verdana');

  const professional = editor.convertScene(sketch, 'professional');
  assert.equal(professional.elements[0].style.startHead, 'triangle');
  assert.equal(professional.elements[0].style.endHead, 'none');
  assert.equal(professional.elements[1].style.fontFamily, 'Helvetica');
  assert.equal(professional.elements[2].style.fillStyle, 'solid');
  assert.equal(professional.elements[2].style.fill, '#edcfd3');
});

test('Selecting a shape moves its bound label and makes an undoable independent copy', () => {
  const scene = editor.emptyScene();
  const box = editor.makeElement('rectangle', scene.mode, { x: 40, y: 30, width: 60, height: 40 });
  const label = editor.makeElement('text', scene.mode, { x: 44, y: 34, width: 40, height: 24 }, { containerId: box.id });
  scene.elements = [box, label];
  const ids = new Set([box.id]);

  assert.deepEqual(editor.selectedElements(scene, ids), [box, label]);
  const moved = editor.moveElements(scene, ids, { x: 80, y: 10 });
  assert.equal(moved.elements[0].x, 120);
  assert.equal(moved.elements[1].y, 44);
  assert.equal(editor.hitTest(moved, { x: 145, y: 50 })?.id, label.id);
  const copied = editor.duplicateElements(moved, ids);
  assert.equal(copied.elements.length, 4);
  assert.notEqual(copied.elements[2].id, box.id);
  assert.equal(copied.elements[3].containerId, copied.elements[2].id);

  const history = editor.commit(editor.createHistory(scene), copied);
  assert.deepEqual(editor.undo(history).present, scene);
  assert.deepEqual(editor.redo(editor.undo(history)).present, copied);
});

test('Converting a selected arrow includes its label and leaves unrelated objects and the creation mode alone', () => {
  const scene = editor.emptyScene('sketch');
  const arrow = editor.makeElement('arrow', scene.mode, { x: 40, y: 20, width: 100, height: 0 });
  const label = editor.makeElement('text', scene.mode, { x: 55, y: 26, width: 60, height: 25 }, { containerId: arrow.id });
  const outside = editor.makeElement('rectangle', scene.mode, { x: 500, y: 20, width: 100, height: 100 });
  arrow.style.stroke = '#f783ac';
  arrow.style.startHead = 'dot';
  arrow.style.endHead = 'arrow';
  outside.style.fill = '#ff00f1';
  scene.elements = [arrow, label, outside];
  const converted = editor.convertScene(scene, 'professional', new Set([arrow.id]));
  assert.equal(converted.mode, 'sketch');
  assert.equal(converted.elements[0].style.startHead, 'triangle');
  assert.equal(converted.elements[0].style.endHead, 'triangle');
  assert.equal(converted.elements[0].style.stroke, '#d5a5c0');
  assert.equal(converted.elements[0].style.fill, 'transparent');
  assert.equal(converted.elements[1].style.fontFamily, 'Helvetica');
  assert.strictEqual(converted.elements[2], outside);
});

test('Every template swatch maps to a valid tint and the paired Professional palette round-trips', () => {
  const professional = new Set(paletteColors('professional'));
  const sketch = new Set(paletteColors('sketch'));
  for (const swatch of professional) {
    const mapped = convertColor(swatch, 'sketch');
    assert.ok(sketch.has(mapped), swatch + ' has a Sketch match');
    assert.equal(convertColor(mapped, 'professional'), swatch);
  }
  for (const swatch of sketch) {
    assert.ok(professional.has(convertColor(swatch, 'professional')), swatch + ' has a Professional match');
  }
  for (const [color, expected] of [
    ['#fcc2d7', '#e9cee0'], ['#eebefa', '#e2ccdd'], ['#99e9f2', '#c2dce1'], ['#96f2d7', '#c3ddd7'],
  ]) {
    assert.equal(convertColor(color, 'professional'), expected);
  }
  assert.equal(convertColor('#12a76c', 'professional'), '#12a76c');
  assert.equal(convertColor('transparent', 'sketch'), 'transparent');
});

test('Professional and Sketch offer the same palette families and every fill tint round-trips', () => {
  for (const control of ['stroke', 'background', 'canvas'] as const) {
    const professional = pickerPalette('professional', control).families;
    const sketch = pickerPalette('sketch', control).families;
    assert.deepEqual(professional.map(family => family.id), sketch.map(family => family.id), 'The same families occupy the same grid positions');
    assert.deepEqual(professional.map(family => family.colors.length), sketch.map(family => family.colors.length));
  }
  for (const color of paletteColors('sketch')) {
    assert.equal(convertColor(convertColor(color, 'professional'), 'sketch'), color, 'Stroke ' + color);
    assert.equal(convertFillColor(convertFillColor(color, 'professional'), 'sketch'), color, 'Fill ' + color);
  }
});

test('a filled closed outline can be selected from the interior', () => {
  const scene = editor.emptyScene();
  const polygon = editor.makeElement('line', scene.mode, { x: 100, y: 50, width: 150, height: 100 }, {
    points: [{ x: 0, y: 0 }, { x: 150, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 0 }],
  });
  scene.elements = [polygon];
  assert.equal(editor.hitTest(scene, { x: 190, y: 80 }), undefined);
  polygon.style.fill = '#e6f0ec';
  assert.equal(editor.hitTest(scene, { x: 190, y: 80 })?.id, polygon.id);
  assert.equal(editor.hitTest(scene, { x: 119, y: 138 }), undefined);
});

test('Convert swaps native background swatches while preserving independent custom and transparent fills', () => {
  const scene = editor.emptyScene('professional');
  for (const [index, fill] of ['#e6f0ec', '#edcfd3', '#fedc81', 'transparent'].entries()) {
    const element = editor.makeElement('rectangle', scene.mode, { x: index * 120, y: 20, width: 100, height: 80 });
    scene.elements.push({ ...element, style: { ...element.style, fill } });
  }
  const sketch = editor.convertScene(scene, 'sketch');
  assert.deepEqual(sketch.elements.map(item => item.style.fill), ['#b2f2bb', '#fff5f5', '#fedc81', 'transparent']);
  const professional = editor.convertScene(sketch, 'professional');
  assert.deepEqual(professional.elements.map(item => item.style.fill), scene.elements.map(item => item.style.fill));
});

test('canonical ports rotate with rectangles, diamonds, and ellipses', () => {
  for (const kind of ['rectangle', 'diamond', 'ellipse'] as const) {
    const element = editor.makeElement(kind, 'professional', { x: 100, y: 100, width: 80, height: 40 }, { angle: Math.PI / 2 });
    const positions = editor.connectorPorts(element).map(({ side, contact, outward }) => [
      side, Math.round(contact.x), Math.round(contact.y), Math.round(outward.x) || 0, Math.round(outward.y) || 0,
    ]);
    assert.deepEqual(positions, [
      ['top', 160, 120, 1, 0], ['right', 140, 160, 0, 1], ['bottom', 120, 120, -1, 0], ['left', 140, 80, 0, -1],
    ]);
  }
});

test('moving an unlocked member of a group keeps a locked sibling and its label in place', () => {
  const scene = editor.emptyScene();
  const bounds = { x: 20, y: 30, width: 100, height: 70 };
  const locked = editor.makeElement('rectangle', scene.mode, bounds, { locked: true, groupIds: ['group'] });
  const label = editor.makeElement('text', scene.mode, bounds, { containerId: locked.id, groupIds: ['group'] });
  const unlocked = editor.makeElement('ellipse', scene.mode, { ...bounds, x: 200 }, { groupIds: ['group'] });
  scene.elements = [locked, label, unlocked];
  const moved = editor.moveElements(scene, new Set([unlocked.id]), { x: 70, y: 30 });
  assert.equal(moved.elements[2].x, 270);
  assert.strictEqual(moved.elements[0], locked);
  assert.strictEqual(moved.elements[1], label);
});

test('rotated ellipses and diamonds have bounds that touch their visible outlines', () => {
  const center = { x: 250, y: 180 };
  for (const kind of ['ellipse', 'diamond'] as const) {
    const element = editor.makeElement(kind, 'professional',
      { x: center.x - 50, y: center.y - 30, width: 100, height: 60 }, { angle: Math.PI / 4 });
    const actual = editor.boundsOf([element])!;
    const size = kind === 'ellipse' ? Math.sqrt(6800) : 100 / Math.SQRT2;
    const expected = { x: center.x - size / 2, y: center.y - size / 2, width: size, height: size };
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      assert.ok(Math.abs(actual[key] - expected[key]) < 1e-8, `${kind} ${key}: ${actual[key]} should match ${expected[key]}`);
    }
  }
});

test('port preference is ten screen pixels along the outline while other points can still attach', () => {
  const scene = editor.emptyScene();
  scene.elements.push(editor.makeElement('rectangle', 'professional', { x: 100, y: 100, width: 160, height: 120 }));
  const point = { x: 93, y: 174 };
  const defaultZoom = editor.findConnectorAnchor(scene, point, 1);
  assert.deepEqual(defaultZoom?.contact, { x: 100, y: 174 });
  assert.equal(defaultZoom?.side, undefined);
  const zoomedOut = editor.findConnectorAnchor(scene, point, .5);
  assert.equal(zoomedOut?.side, 'left');
  assert.deepEqual(zoomedOut?.point, { x: 95, y: 160 });
  assert.equal(editor.findConnectorAnchor(scene, { ...point, y: 166 }, 2)?.side, undefined);
});
