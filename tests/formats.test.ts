import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import * as files from '../src/core/formats';

const fullScene = {
  type: 'excalidraw',
  version: 2,
  source: 'legacy',
  customSceneMetadata: { kept: true },
  elements: [
    { type: 'ellipse', id: 'box', x: 12, y: 34, width: 90, height: 85, angle: 0.15, groupIds: ['g'],
      strokeColor: '#222624', backgroundColor: '#fafaf7', boundElements: [{ id: 'label', type: 'text' }],
      privateShapeData: 'retain opaque data', link: 'https://example.test' },
    { type: 'text', id: 'label', x: 22, y: 45, width: 55, height: 31, text: 'Olá Frog', fontFamily: 10,
      containerId: 'box', textAlign: 'center' },
    { type: 'arrow', id: 'arrow', x: 20, y: 50, width: 60, height: 50, points: [[0, 0], [0, 50], [60, 50]],
      startArrowhead: 'triangle', endArrowhead: null, elbowed: true, startBinding: { elementId: 'box', gap: 7 } },
    { type: 'image', id: 'pic', fileId: 'asset', x: 22, y: 45, width: 55, height: 31, scale: [-1, 1] },
  ],
  appState: { viewBackgroundColor: '#fafaf7', unknownPreference: 'kept' },
  files: { asset: { id: 'asset', dataURL: 'data:image/png;base64,aGVsbG8=', mimeType: 'image/png', created: 123 } },
};

test('Editable legacy and native round trips keep relationships, fonts, asset bytes, and unknown data', async () => {
  assert.equal(typeof Reflect.get(files, 'decodeDrawing'), 'function', 'FrogSketch must load a drawing');
  const input = new TextEncoder().encode(JSON.stringify(fullScene));
  const scene = await files.decodeDrawing(input, 'legacy.excalidraw');
  assert.equal(scene.elements[1].style.fontFamily, 'Verdana');
  assert.equal(scene.elements[1].containerId, 'box');
  assert.equal(scene.elements[2].style.startHead, 'triangle');
  assert.equal(scene.elements[2].style.endHead, 'none');
  assert.deepEqual(scene.elements[3].imageScale, [-1, 1]);

  const native = await files.decodeDrawing(new TextEncoder().encode(files.encodeDrawing(scene, 'rbbt')), 'copy.rbbt');
  assert.equal(native.id, scene.id);
  const saved = JSON.parse(files.encodeDrawing(native, 'excalidraw'));
  assert.equal(saved.customSceneMetadata.kept, true);
  assert.equal(saved.appState.unknownPreference, 'kept');
  assert.equal(saved.elements[0].privateShapeData, 'retain opaque data');
  assert.deepEqual(saved.elements[0].boundElements, [{ id: 'label', type: 'text' }, { id: 'arrow', type: 'arrow' }]);
  assert.equal(saved.elements[1].fontFamily, 10);
  assert.deepEqual(saved.elements[2].startBinding, { elementId: 'box', gap: 7 });
  assert.equal(saved.elements[2].endArrowhead, null);
  assert.equal(saved.files.asset.dataURL, fullScene.files.asset.dataURL);
  assert.equal(saved.files.asset.created, 123);
});

test('an authored elbow segment stays pinned through the Excalidraw and FrogSketch formats', async () => {
  const encoder = new TextEncoder();
  const fixedSegments = [{ index: 2, start: [40, 0], end: [40, 50] }];
  const arrow = {
    type: 'arrow', id: 'elbow', x: 120, y: 70, width: 180, height: 50, elbowed: true,
    points: [[0, 0], [40, 0], [40, 50], [180, 50]], fixedSegments,
  };
  const imported = await files.decodeDrawing(encoder.encode(JSON.stringify({ ...fullScene, elements: [arrow] })), 'pinned.excalidraw');
  const expected = [{ x: 40, y: 0 }, { x: 40, y: 50 }];
  assert.deepEqual(imported.elements[0].elbowWaypoints, expected);
  const native = await files.decodeDrawing(encoder.encode(files.encodeDrawing(imported, 'rbbt')), 'pinned.rbbt');
  assert.deepEqual(native.elements[0].elbowWaypoints, expected);
  const exported = JSON.parse(files.encodeDrawing(native, 'excalidraw'));
  assert.deepEqual(exported.elements[0].fixedSegments, fixedSegments);
});

test('Legacy raw editable PNG metadata preserves Unicode text', async () => {
  const encoder = new TextEncoder();
  const signature = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const text = encoder.encode('application/vnd.excalidraw+json\0' + JSON.stringify(fullScene));
  const bytes = new Uint8Array(8 + text.length + 12);
  bytes.set(signature);
  new DataView(bytes.buffer).setUint32(8, text.length);
  bytes.set(encoder.encode('tEXt'), 12);
  bytes.set(text, 16);
  const imported = await files.decodeDrawing(bytes, 'editable.png');
  assert.equal(imported.elements[1].text, 'Olá Frog');
});

test('Legacy compressed SVG metadata and locally embedded drawing metadata stay editable', async () => {
  const compressed = deflateSync(JSON.stringify(fullScene)).toString('latin1');
  const envelope = Buffer.from(JSON.stringify({ version: '1', encoding: 'bstring', compressed: true, encoded: compressed }), 'latin1').toString('base64');
  const fixture = `<svg><!-- payload-type:application/vnd.excalidraw+json --><!-- payload-version:2 --><!-- payload-start -->${envelope}<!-- payload-end --></svg>`;
  const input = new TextEncoder().encode(fixture);
  const scene = await files.decodeDrawing(input, 'legacy.svg');
  assert.equal(scene.elements[1].text, 'Olá Frog');
  const output = new TextEncoder().encode(`<svg>${files.legacySvgMetadata(scene)}</svg>`);
  const restored = await files.decodeDrawing(output, 'frog.svg');
  assert.equal(restored.elements[0].id, 'box');
  assert.equal(restored.elements[1].text, 'Olá Frog');
});

test('SVG exports use the same byte-string metadata that Excalidraw Local reads', async () => {
  const encoder = new TextEncoder();
  const input = await files.decodeDrawing(encoder.encode(JSON.stringify(fullScene)), 'import.excalidraw');
  const metadata = files.legacySvgMetadata(input);
  const base64 = /<!-- payload-start -->(.+?)<!-- payload-end -->/.exec(metadata)?.[1];
  assert.ok(base64);
  const envelope = JSON.parse(atob(base64));
  const bytes = Buffer.from(envelope.encoded, 'latin1');
  assert.equal(JSON.parse(bytes.toString('utf8')).elements[1].text, 'Olá Frog');
});

test('SVG exports from earlier FrogSketch builds still restore Unicode', async () => {
  const encoder = new TextEncoder();
  const payload = JSON.stringify({ ...fullScene, source: 'FrogSketch' });
  const encoded = Buffer.from(payload, 'utf8').toString('latin1');
  const envelope = Buffer.from(JSON.stringify({ version: '1', encoding: 'bstring', compressed: false, encoded }), 'utf8').toString('base64');
  const svg = `<svg><!-- payload-type:application/vnd.excalidraw+json --><!-- payload-version:2 --><!-- payload-start -->${envelope}<!-- payload-end --></svg>`;
  assert.equal((await files.decodeDrawing(encoder.encode(svg), 'old.svg')).elements[1].text, 'Olá Frog');
});
