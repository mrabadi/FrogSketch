import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyScene, makeElement } from '../src/core/scene';
import * as clipboard from '../src/core/clipboard';

test('copy emits an Excalidraw selection and limits its contents to the selected artwork and media', () => {
  const scene = emptyScene('professional');
  const rectangle = makeElement('rectangle', scene.mode, { x: 20, y: 30, width: 140, height: 85 });
  const label = makeElement('text', scene.mode, { x: 40, y: 50, width: 100, height: 30 }, {
    text: 'Editable label', containerId: rectangle.id,
  });
  const image = makeElement('image', scene.mode, { x: 170, y: 30, width: 20, height: 20 }, { fileId: 'chosen' });
  const other = makeElement('image', scene.mode, { x: 300, y: 20, width: 20, height: 20 }, { fileId: 'private' });
  scene.elements = [rectangle, label, image, other];
  scene.files = {
    chosen: { mimeType: 'image/png', dataURL: 'data:image/png;base64,Y2hvc2Vu' },
    private: { mimeType: 'image/png', dataURL: 'data:image/png;base64,cHJpdmF0ZQ==' },
  };
  const selection = clipboard.encodeClipboardSelection(scene, new Set([rectangle.id, image.id]));
  assert.ok(selection);
  const legacy = JSON.parse(selection.text);
  const native = JSON.parse(selection.drawing);
  assert.equal(legacy.type, 'excalidraw/clipboard');
  assert.deepEqual(Object.keys(legacy).sort(), ['elements', 'files', 'type']);
  assert.deepEqual(legacy.elements.map((item: { type: string }) => item.type), ['rectangle', 'text', 'image']);
  assert.equal(legacy.elements[1].containerId, rectangle.id);
  assert.equal(legacy.elements[2].fileId, 'chosen');
  assert.deepEqual(legacy.files, { chosen: { ...scene.files.chosen, id: 'chosen', created: 1 } });
  assert.equal(native.type, 'frogsketch');
  assert.deepEqual(Object.keys(native.scene.files), ['chosen']);
});

test('pastes Excalidraw selections with their image assets through either clipboard envelope', async () => {
  const source = {
    elements: [{ id: 'legacy-image', type: 'image', x: 12, y: 20, width: 48, height: 35,
      fileId: 'asset', scale: [1, -1] }],
    files: { asset: { id: 'asset', mimeType: 'image/png', dataURL: 'data:image/png;base64,aW1hZ2U=', created: 16 } },
  };
  for (const type of ['excalidraw/clipboard', 'excalidraw-api/clipboard', 'excalidraw']) {
    const drawing = await clipboard.decodeClipboardScene({ text: JSON.stringify({ type, ...source }) });
    assert.ok(drawing, 'Accept the ' + type + ' envelope');
    assert.equal(drawing.elements[0].kind, 'image');
    assert.equal(drawing.elements[0].fileId, 'asset');
    assert.deepEqual(drawing.elements[0].imageScale, [1, -1]);
    assert.equal(drawing.files.asset.dataURL, source.files.asset.dataURL);
  }
  assert.equal(await clipboard.decodeClipboardScene({ text: '{"plain":"JSON text"}' }), null);
});
