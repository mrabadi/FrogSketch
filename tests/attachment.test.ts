import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyScene, findConnectorAnchor, makeElement, modeStyle } from '../src/core/scene';

function rectangle(width = 160, fill = 'transparent', fillStyle = modeStyle('professional').fillStyle) {
  const scene = emptyScene();
  const element = makeElement('rectangle', scene.mode, { x: 100, y: 100, width, height: width }, {
    style: { ...modeStyle(scene.mode), fill, fillStyle },
  });
  scene.elements.push(element);
  return { scene, element };
}

test('binding activates strictly inside the measured zoom-dependent proximity band on both sides', () => {
  for (const [width, zoom, radius] of [[160, 1, 32], [40, 1, 16], [80, .5, 24], [40, 1.5, 16]]) {
    const { scene, element } = rectangle(width);
    const y = element.y + width / 2;
    const hits = (offset: number) => findConnectorAnchor(scene, { x: element.x + offset, y }, zoom, undefined, undefined, { hover: true });
    for (const sign of [-1, 1]) {
      assert.equal(hits(sign * (radius - 1))?.element.id, element.id, `width ${width}, zoom ${zoom}, sign ${sign}`);
      assert.equal(hits(sign * radius), undefined, `width ${width}, zoom ${zoom}, boundary ${sign}`);
    }
  }
});

test('only an active elbow or opaque solid fill allows deep attachment', () => {
  const { scene, element } = rectangle();
  const interior = { x: 224, y: 170 };
  const facing = { x: 400, y: 180 };
  for (const options of [{ hover: true, arrowStyle: 'elbow' }, { arrowStyle: 'round' }, { arrowStyle: 'sharp' }] as const) {
    assert.equal(findConnectorAnchor(scene, interior, 1, facing, undefined, options), undefined);
  }
  const elbow = findConnectorAnchor(scene, interior, 1, facing, undefined, { arrowStyle: 'elbow' });
  assert.equal(elbow?.side, 'right');
  assert.deepEqual(elbow?.point, { x: 265, y: 180 });

  for (const [fill, fillStyle, attaches] of [
    ['#645522', 'solid', true], ['#645522', 'hachure', false],
    ['#12345600', 'solid', false], ['#1230', 'solid', false],
  ] as const) {
    scene.elements[0] = { ...element, style: { ...element.style, fill, fillStyle } };
    const result = findConnectorAnchor(scene, interior, 1, facing, undefined, { hover: true, arrowStyle: 'round' });
    assert.equal(Boolean(result), attaches);
  }
});

test('a canonical port snaps close while free attachment retains its outside gap', () => {
  const { scene } = rectangle();
  const toward = { x: 400, y: 203 };
  for (const arrowStyle of ['elbow', 'round', 'sharp'] as const) {
    const options = { arrowStyle };
    assert.deepEqual(findConnectorAnchor(scene, { x: 282, y: 183 }, 1, toward, undefined, options)?.point, { x: 265, y: 180 });
    for (const x of [260, 268, 282]) {
      const contact = findConnectorAnchor(scene, { x, y: 203 }, 1, toward, undefined, options);
      assert.equal(contact?.side, undefined);
      assert.deepEqual(contact?.point, { x, y: 203 });
    }
    const close = findConnectorAnchor(scene, { x: 263, y: 203 }, 1, toward, undefined, options);
    assert.deepEqual(close?.point, { x: arrowStyle === 'elbow' ? 265 : 263, y: 203 });
    const inside = findConnectorAnchor(scene, { x: 255, y: 203 }, 1, toward, undefined, options);
    assert.deepEqual(inside?.point, { x: arrowStyle === 'elbow' ? 265 : 255, y: 203 });
  }
});

test('ports on larger shapes use an adaptive tolerance along the edge', () => {
  const { scene } = rectangle(400);
  assert.equal(findConnectorAnchor(scene, { x: 516, y: 319 }, 1)?.side, 'right');
  assert.equal(findConnectorAnchor(scene, { x: 516, y: 320 }, 1)?.side, undefined);
});
