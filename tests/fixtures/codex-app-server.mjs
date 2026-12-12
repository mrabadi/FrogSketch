import assert from 'node:assert/strict';
import fs from 'node:fs';
const send = message => fs.writeSync(1, JSON.stringify(message) + '\n');
const reply = (id, result) => send({ id, result });
const event = (method, params) => send({ method, params });
const call = (id, tool, args, threadId = 'thread-1') => send({
  id, method: 'item/tool/call',
  params: { tool, arguments: args, threadId, turnId: 'turn-1', namespace: null },
});
const complete = () =>
  event('turn/completed', { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } });
const validEdit = {
  expectedRevision: 8, summary: 'Add a review step',
  operations: [{ type: 'add', element: {
    kind: 'rectangle', x: 80, y: 120, width: 160, height: 64, label: 'Review',
  } }],
};

function handleLine(line) {
  const { id, method, params, result } = JSON.parse(line);
  if (id === 'review-read') {
    assert.equal(result.success, true);
    const { revision, elements } = JSON.parse(result.contentItems[0].text);
    assert.deepEqual(elements, []);
    call('review-propose', 'scene_v1_propose', { ...validEdit, expectedRevision: revision });
    return;
  }
  if (id === 'review-propose') {
    assert.equal(result.success, true);
    event('item/agentMessage/delta', { threadId: 'thread-1', turnId: 'turn-1', delta: 'Review this change.' });
    complete();
    return;
  }
  if (id === 'read') {
    const scene = JSON.parse(result.contentItems[0].text);
    assert.equal(result.success, true);
    assert.equal(scene.revision, 8);
    assert.equal(scene.elements[0].text, 'Existing');
    assert.ok(!Object.hasOwn(scene.elements[0], 'fileId'));
    call('search', 'scene_v1_search', { query: 'existing' });
    return;
  }
  if (id === 'search') {
    assert.equal(result.success, true);
    const matches = JSON.parse(result.contentItems[0].text);
    assert.equal(matches.revision, 8);
    assert.deepEqual(matches.elements.map(element => element.id), ['original']);
    call('stale', 'scene_v1_propose', validEdit, 'old-thread');
    return;
  }
  if (id === 'stale') {
    assert.equal(result.success, false);
    call('invalid', 'scene_v1_propose', { ...validEdit, expectedRevision: 7 });
    return;
  }
  if (id === 'invalid') {
    assert.equal(result.success, false);
    call('valid', 'scene_v1_propose', validEdit);
    return;
  }
  if (id === 'valid') {
    if (result.success) {
      call('bad-file', 'scene_v1_propose', {
        ...validEdit, operations: [
          ...validEdit.operations,
          { type: 'add', element: { kind: 'image', path: '/etc/passwd' } },
        ],
      });
    } else {
      complete();
    }
    return;
  }
  if (id === 'bad-file') {
    assert.equal(result.success, false);
    complete();
    return;
  }
  switch (method) {
    case 'initialize':
      assert.equal(params.clientInfo.name, 'frogsketch');
      assert.equal(params.capabilities.experimentalApi, true);
      reply(id, {});
      break;
    case 'initialized':
      break;
    case 'config/read':
      reply(id, { config: { mcp_servers: { external: { enabled: true } } } });
      break;
    case 'account/read':
      reply(id, { account: { type: 'chatgpt' }, requiresOpenaiAuth: true });
      break;
    case 'model/list':
      reply(id, { data: [{
        id: 'test-model', model: 'test-model', displayName: 'Test Model',
        supportedReasoningEfforts: [{ reasoningEffort: 'low' }],
        defaultReasoningEffort: 'low', serviceTiers: [{ id: 'fast', name: 'Fast' }],
        isDefault: true,
      }] });
      break;
    case 'thread/start':
      assert.equal(params.sandbox, 'read-only');
      assert.equal(params.approvalPolicy, 'never');
      assert.equal(params.config.mcp_servers.external.enabled, false);
      assert.deepEqual(params.environments, []);
      assert.ok(params.dynamicTools.some(tool => tool.name === 'scene_v1_read'));
      reply(id, { thread: { id: 'thread-1' } });
      break;
    case 'turn/interrupt':
      assert.equal(params.threadId, 'thread-1');
      assert.equal(params.turnId, 'stopped-turn');
      reply(id, {});
      event('item/agentMessage/delta', { threadId: 'thread-1', turnId: 'stopped-turn', delta: 'Ignore after stop' });
      event('turn/completed', { threadId: 'thread-1', turn: { id: 'stopped-turn', status: 'interrupted' } });
      break;
    case 'turn/start':
      if (params.input[0].text === 'Fail a turn') {
        reply(id, { turn: { id: 'failed-turn' } });
        event('turn/completed', { threadId: 'thread-1', turn: {
          id: 'failed-turn', status: 'failed', error: { message: 'Fixture turn failed.' },
        } });
        break;
      }
      if (params.input[0].text === 'Stop a turn') {
        reply(id, { turn: { id: 'stopped-turn' } });
        event('item/agentMessage/delta', { threadId: 'thread-1', turnId: 'stopped-turn', delta: 'Partial reply' });
        break;
      }
      if (params.input[0].text === 'Close server') process.exit(0);
      if (params.input[0].text === 'Stage a review step') {
        reply(id, { turn: { id: 'turn-1' } });
        call('review-read', 'scene_v1_read', {});
        break;
      }
      if (params.input[0].text === 'Previous' || params.input[0].text === 'Current') {
        const previous = params.input[0].text === 'Previous';
        if (!previous) {
          event('turn/started', { threadId: 'thread-1', turn: { id: 'previous-turn' } });
          event('item/agentMessage/delta', { threadId: 'thread-1', turnId: 'previous-turn', delta: 'Old data' });
          event('turn/completed', { threadId: 'thread-1', turn: { id: 'previous-turn', status: 'completed' } });
        }
        const turnId = previous ? 'previous-turn' : 'current-turn';
        reply(id, { turn: { id: turnId } });
        event('item/agentMessage/delta', { threadId: 'thread-1', turnId, delta: previous ? 'First reply' : 'Current reply' });
        event('turn/completed', { threadId: 'thread-1', turn: { id: turnId, status: 'completed' } });
        break;
      }
      if (params.input[0].text === 'Add a review step') {
        reply(id, { turn: { id: 'turn-1' } });
        call('read', 'scene_v1_read', {});
        break;
      }
      assert.equal(params.threadId, 'thread-1');
      assert.equal(params.input[0].text, 'How many shapes are there?');
      assert.equal(params.effort, 'low');
      reply(id, { turn: { id: 'turn-1' } });
      event('item/agentMessage/delta', { threadId: 'stale', turnId: 'turn-1', delta: 'IGNORE' });
      event('item/agentMessage/delta', { threadId: 'thread-1', turnId: 'turn-1', delta: 'Two' });
      event('item/agentMessage/delta', { threadId: 'thread-1', turnId: 'turn-1', delta: ' shapes.' });
      event('turn/completed', { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } });
      break;
    default:
      assert.fail('Unexpected request: ' + method);
  }
}

const buffer = Buffer.alloc(4096);
let pending = '';
for (let read; (read = fs.readSync(0, buffer));) {
  pending += buffer.toString('utf8', 0, read);
  const lines = pending.split('\n');
  pending = lines.pop();
  try {
    lines.forEach(handleLine);
  } catch (error) {
    event('turn/completed', { threadId: 'thread-1', turn: {
      id: 'turn-1', status: 'failed', error: { message: error.message },
    } });
    break;
  }
}
