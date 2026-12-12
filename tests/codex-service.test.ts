import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { CodexService } from '../src/codex/service';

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
