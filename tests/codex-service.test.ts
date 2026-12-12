import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { CodexService } from '../src/codex/service';
import { makeElement, modeStyle } from '../src/core/scene';

const command = [
  process.execPath,
  fileURLToPath(new URL('./fixtures/codex-app-server.mjs', import.meta.url)),
] as const;

test('Connect uses the local app-server and a turn streams only its own response', async t => {
  const codex = new CodexService({
    version: '0.0.0-test',
    command,
  });
  t.after(() => codex.disconnect());
  const deltas: string[] = [];
  codex.subscribe(event => {
    if (event.type === 'delta') deltas.push(event.text);
  });

  const connection = await codex.connect();
  assert.equal(connection.status, 'connected', connection.message);
  assert.equal(connection.models[0]?.name, 'Test Model');
  const result = await codex.send({
    prompt: 'How many shapes are there?',
    documentId: 'scene-1',
    revision: 4,
    elements: [],
    model: 'test-model',
    effort: 'low',
  });
  assert.deepEqual(deltas, ['Two', ' shapes.']);
  assert.equal(result.text, 'Two shapes.');
  assert.equal(result.proposal, null);
});

test('the reasoning catalog omits Max and picks an available default when needed', async t => {
  const codex = new CodexService({ version: '0.0.0-test', command });
  t.after(() => codex.disconnect());
  const { status, models } = await codex.connect();
  assert.equal(status, 'connected');
  const current = models.find(model => model.id === 'test-model')!;
  assert.deepEqual(current.efforts, ['low', 'ultra']);
  assert.equal(current.defaultEffort, 'low');
  const alternate = models.find(model => model.id === 'alternate')!;
  assert.deepEqual(alternate.efforts, ['high']);
  assert.equal(alternate.defaultEffort, 'high');
  await assert.rejects(codex.send({
    prompt: 'Select reasoning', documentId: 'scene-1', revision: 0, elements: [],
    model: current.id, effort: 'max',
  }), /Choose a model, reasoning, and speed/);
});

test('separate streamed Codex messages retain a paragraph break in the transcript', async t => {
  const codex = new CodexService({ version: '0.0.0-test', command });
  t.after(() => codex.disconnect());
  assert.equal((await codex.connect()).status, 'connected');
  const deltas: string[] = [];
  codex.subscribe(event => { if (event.type === 'delta') deltas.push(event.text); });
  const result = await codex.send({
    prompt: 'Two separate messages', documentId: 'transcript', revision: 0, elements: [],
  });
  assert.equal(result.text, 'Reviewing the drawing.\n\nThe draft is ready.');
  assert.equal(deltas.join(''), result.text);
});

test('Codex returns a reviewable scene proposal from the active revision only', async t => {
  const codex = new CodexService({
    version: '0.0.0-test',
    command,
  });
  t.after(() => codex.disconnect());
  const state = await codex.connect();
  assert.equal(state.status, 'connected', state.message);
  const snapshot = [{ id: 'original', kind: 'text', text: 'Existing', fileId: 'local-file' }];
  const { proposal } = await codex.send({
    prompt: 'Add a review step', documentId: 'scene-2', revision: 8, elements: snapshot,
  });
  assert.deepEqual(proposal, {
    documentId: 'scene-2',
    revision: 8,
    summary: 'Add a review step',
    operations: [{ type: 'add', element: {
      kind: 'rectangle', x: 80, y: 120, width: 160, height: 64, label: 'Review',
    } }],
  });
  assert.deepEqual(snapshot, [{ id: 'original', kind: 'text', text: 'Existing', fileId: 'local-file' }]);
});

test('late events from the previous turn cannot satisfy the next request on the same drawing', async t => {
  const codex = new CodexService({
    version: '0.0.0-test',
    command,
  });
  t.after(() => codex.disconnect());
  const connection = await codex.connect();
  assert.equal(connection.status, 'connected', connection.message);
  const drawing = { documentId: 'scene-1', revision: 4, elements: [] };
  assert.equal((await codex.send({ ...drawing, prompt: 'Previous' })).text, 'First reply');
  const deltas: string[] = [];
  codex.subscribe(event => {
    if (event.type === 'delta') deltas.push(event.text);
  });
  assert.equal((await codex.send({ ...drawing, prompt: 'Current' })).text, 'Current reply');
  assert.deepEqual(deltas, ['Current reply']);
});

test('scene tools expose the current palette, creation defaults, selection, viewport, and connector geometry', async t => {
  const codex = new CodexService({ version: '0.0.0-test', command });
  t.after(() => codex.disconnect());
  assert.equal((await codex.connect()).status, 'connected');
  const mode = 'sketch';
  const shape = makeElement('rectangle', mode, { x: 120, y: 100, width: 110, height: 60 }, {
    id: 'shape', style: { ...modeStyle(mode), stroke: '#125684' }, groupIds: ['team'], link: 'file:///private',
  });
  const arrow = makeElement('arrow', mode, { x: 230, y: 130, width: 190, height: 10 }, {
    startBinding: { elementId: 'shape', fixedPoint: [1, 0.5] }, points: [{ x: 0, y: 0 }, { x: 190, y: 10 }],
  });
  const result = await codex.send({
    prompt: 'Inspect current drawing',
    documentId: 'styled-drawing', revision: 2, elements: [shape, arrow],
    mode, background: '#fffce8', selectedIds: ['shape'],
    viewport: { x: 12, y: 18, width: 900, height: 510 },
    creationStyles: { rectangle: { ...modeStyle(mode), stroke: '#82316b' } },
  });
  assert.equal(result.text, 'Inspected drawing');
});

test('Codex can inspect the rendered geometry and colors of a staged proposal without changing the drawing', async t => {
  const codex = new CodexService({ version: '0.0.0-test', command });
  t.after(() => codex.disconnect());
  assert.equal((await codex.connect()).status, 'connected');
  const mode = 'professional';
  const shape = makeElement('rectangle', mode, { x: 120, y: 100, width: 110, height: 60 }, { id: 'shape' });
  const result = await codex.send({
    prompt: 'Inspect a staged preview',
    documentId: 'preview-drawing', revision: 11, elements: [shape], mode,
  });
  assert.equal(result.text, 'Preview inspected');
  assert.equal(result.proposal?.revision, 11);
  assert.equal(shape.x, 120);
});
