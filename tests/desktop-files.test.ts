import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DrawingStore } from '../src/desktop/files';

test('opening a drawing previews its bytes without replacing the active document until activation', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'frogsketch-files-'));
  try {
    const store = new DrawingStore(path.join(directory, 'profile'));
    const drawingPath = path.join(directory, 'import.excalidraw');
    await writeFile(drawingPath, '{"elements":[]}');
    const candidate = await store.readDrawing(drawingPath);
    assert.equal(new TextDecoder().decode(candidate.data), '{"elements":[]}');
    assert.equal(candidate.file.name, 'import.excalidraw');
    assert.equal(store.activeFile, null);
    await assert.rejects(() => store.activateDrawing(drawingPath), /Unknown drawing/);
    await store.activateDrawing(candidate.file.id);
    assert.deepEqual(store.activeFile, candidate.file);
    assert.deepEqual(store.listRecents(), [candidate.file]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('restores the active file and newest concurrent recovery checkpoint after restart', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'frogsketch-recovery-'));
  const encoder = new TextEncoder();
  try {
    const profile = path.join(directory, 'profile');
    const drawingPath = path.join(directory, 'scene.excalidraw');
    await writeFile(drawingPath, 'saved');
    const first = new DrawingStore(profile);
    const candidate = await first.readDrawing(drawingPath);
    await first.activateDrawing(candidate.file.id);
    await Promise.all([
      first.saveRecovery({ data: encoder.encode('old'), dirty: true }),
      first.saveRecovery({ data: encoder.encode('new'), dirty: true }),
    ]);
    const restarted = new DrawingStore(profile);
    await restarted.initialize();
    const recovered = await restarted.loadRecovery();
    assert.equal(recovered?.file?.path, drawingPath);
    assert.equal(recovered?.dirty, true);
    assert.equal(new TextDecoder().decode(recovered?.data), 'new');
    await restarted.activateDrawing(null);
    assert.equal(await restarted.loadRecovery(), null);
    await restarted.saveRecovery({ data: encoder.encode('untitled'), dirty: true });
    await restarted.saveRecovery(null);
    assert.equal(await restarted.loadRecovery(), null);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('saving a drawing replaces its bytes and restores clean saved state', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'frogsketch-save-'));
  const encoder = new TextEncoder();
  try {
    const profile = path.join(directory, 'profile');
    const filename = path.join(directory, 'diagram.rbbt');
    const first = new DrawingStore(profile);
    await first.saveRecovery({ data: encoder.encode('older draft'), dirty: true });
    const file = await first.saveDrawing(filename, encoder.encode('first save'));
    assert.equal(file.path, filename);
    await first.saveDrawing(filename, encoder.encode('final save'));
    assert.equal(await readFile(filename, 'utf8'), 'final save');
    const restarted = new DrawingStore(profile);
    await restarted.initialize();
    const recovered = await restarted.loadRecovery();
    assert.equal(recovered?.dirty, false);
    assert.equal(recovered?.file?.path, filename);
    assert.equal(new TextDecoder().decode(recovered?.data), 'final save');
    assert.equal(restarted.listRecents().length, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('restart reads the latest on-disk drawing when its cached recovery is clean', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'frogsketch-recovery-'));
  const profile = path.join(directory, 'profile');
  const filename = path.join(directory, 'diagram.rbbt');
  const encoder = new TextEncoder();
  try {
    const store = new DrawingStore(profile);
    await store.saveDrawing(filename, encoder.encode('saved drawing'));
    await store.saveRecovery({ data: encoder.encode('cached drawing'), dirty: false });
    await writeFile(filename, 'edited while FrogSketch was closed');

    const restarted = new DrawingStore(profile);
    await restarted.initialize();
    const restored = await restarted.loadRecovery();
    assert.equal(restored?.file?.path, filename);
    assert.equal(restored?.dirty, false);
    assert.equal(new TextDecoder().decode(restored?.data), 'edited while FrogSketch was closed');

    await rm(filename);
    assert.equal(new TextDecoder().decode((await restarted.loadRecovery())?.data), 'cached drawing');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('a delayed checkpoint from a previous document cannot become the new drawing’s recovery', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'frogsketch-recovery-'));
  const profile = path.join(directory, 'profile');
  const encoder = new TextEncoder();
  try {
    const store = new DrawingStore(profile);
    const first = await store.saveDrawing(path.join(directory, 'first.rbbt'), encoder.encode('first'));
    const second = await store.saveDrawing(path.join(directory, 'second.rbbt'), encoder.encode('second'));
    await store.saveRecovery({ data: encoder.encode('late edits to first'), dirty: true }, first.id);

    const restarted = new DrawingStore(profile);
    await restarted.initialize();
    const recovered = await restarted.loadRecovery();
    assert.equal(recovered?.file?.path, second.path);
    assert.equal(recovered?.dirty, false);
    assert.equal(new TextDecoder().decode(recovered?.data), 'second');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
