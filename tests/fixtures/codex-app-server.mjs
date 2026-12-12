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
  if (id === 'no-preview') {
    assert.equal(result.success, false);
    assert.match(JSON.parse(result.contentItems[0].text).error, /stage a proposal/i);
    call('preview-edit', 'scene_v1_propose', {
      summary: 'Move and add', expectedRevision: 11,
      operations: [
        { type: 'update', id: 'shape', changes: { x: 160 } },
        { type: 'add', element: { kind: 'rectangle', x: 340, y: 100, width: 120, height: 60, stroke: 'blue' } },
      ],
    });
    return;
  }
  if (id === 'preview-edit') {
    assert.equal(result.success, true);
    call('preview-draft', 'scene_v1_preview', {});
    return;
  }
  if (id === 'preview-draft') {
    assert.equal(result.success, true);
    const { revision, changes } = JSON.parse(result.contentItems[0].text);
    assert.equal(revision, 11);
    assert.equal(changes.find(change => change.type === 'update').element.x, 160);
    assert.equal(changes.find(change => change.type === 'add').element.style.stroke, '#356078');
    const newId = changes.find(change => change.type === 'add').element.id;
    assert.equal(typeof newId, 'string');
    call('preview-again:' + newId, 'scene_v1_preview', {});
    return;
  }
  if (typeof id === 'string' && id.startsWith('preview-again:')) {
    assert.equal(result.success, true);
    const { changes } = JSON.parse(result.contentItems[0].text);
    assert.equal(changes.find(change => change.type === 'add').element.id, id.slice('preview-again:'.length));
    call('preview-live', 'scene_v1_read', {});
    return;
  }
  if (id === 'preview-live') {
    assert.equal(result.success, true);
    const { elements } = JSON.parse(result.contentItems[0].text);
    assert.equal(elements.length, 1);
    assert.equal(elements[0].x, 120);
    event('item/agentMessage/delta', { threadId: 'thread-1', turnId: 'turn-1', delta: 'Preview inspected' });
    complete();
    return;
  }
  if (id === 'context-capabilities') {
    assert.equal(result.success, true);
    const { drawing } = JSON.parse(result.contentItems[0].text);
    assert.equal(drawing?.mode, 'sketch');
    assert.equal(drawing.palette.stroke.find(family => family.id === 'blue').default, '#1971c2');
    assert.equal(drawing.palette.fill.find(family => family.id === 'blue').default, '#a5d8ff');
    assert.equal(drawing.creationStyles.rectangle.stroke, '#82316b');
    call('context-read', 'scene_v1_read', {});
    return;
  }
  if (id === 'context-read') {
    assert.equal(result.success, true);
    const { drawing, elements, revision } = JSON.parse(result.contentItems[0].text);
    assert.equal(revision, 2);
    assert.equal(drawing.background, '#fffce8');
    assert.deepEqual(drawing.selectedIds, ['shape']);
    assert.deepEqual(drawing.viewport, { x: 12, y: 18, width: 900, height: 510 });
    assert.equal(elements[0].style.stroke, '#125684');
    assert.deepEqual(elements[0].groupIds, ['team']);
    assert.ok(!Object.hasOwn(elements[0], 'link'));
    assert.equal(elements[1].style.arrowStyle, 'round');
    assert.deepEqual(elements[1].startBinding, { elementId: 'shape', fixedPoint: [1, 0.5] });
    assert.deepEqual(elements[1].points, [{ x: 0, y: 0 }, { x: 190, y: 10 }]);
    event('item/agentMessage/delta', { threadId: 'thread-1', turnId: 'turn-1', delta: 'Inspected drawing' });
    complete();
    return;
  }
  if (id === 'review-read') {
    assert.equal(result.success, true);
    const { revision, elements, drawing } = JSON.parse(result.contentItems[0].text);
    assert.deepEqual(elements, []);
    assert.ok(drawing.viewport.width > 0 && drawing.viewport.height > 0);
    assert.deepEqual(drawing.selectedIds, []);
    if (drawing.mode === 'professional') assert.equal(drawing.creationStyles.rectangle.stroke, '#356078');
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
        supportedReasoningEfforts: ['low', 'max', 'ultra'].map(reasoningEffort => ({ reasoningEffort })),
        defaultReasoningEffort: 'low', serviceTiers: [{ id: 'fast', name: 'Fast' }],
        isDefault: true,
      }, {
        id: 'alternate', model: 'alternate', displayName: 'Alternate',
        supportedReasoningEfforts: ['max', 'high'].map(reasoningEffort => ({ reasoningEffort })),
        defaultReasoningEffort: 'max',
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
      if (params.input[0].text === 'Use Ultra reasoning') {
        assert.equal(params.effort, 'ultra');
        reply(id, { turn: { id: 'turn-1' } });
        event('item/agentMessage/delta', { threadId: 'thread-1', turnId: 'turn-1', delta: 'Ultra selected.' });
        complete();
        break;
      }
      if (params.input[0].text === 'Two separate messages') {
        reply(id, { turn: { id: 'turn-1' } });
        for (const [itemId, delta] of [
          ['commentary', 'Reviewing the '], ['commentary', 'drawing.'], ['final', 'The draft is ready.'],
        ]) {
          event('item/agentMessage/delta', { threadId: 'thread-1', turnId: 'turn-1', itemId, delta });
        }
        complete();
        break;
      }
      if (params.input[0].text === 'Inspect a staged preview') {
        reply(id, { turn: { id: 'turn-1' } });
        call('no-preview', 'scene_v1_preview', {});
        break;
      }
      if (params.input[0].text === 'Inspect current drawing') {
        reply(id, { turn: { id: 'turn-1' } });
        call('context-capabilities', 'scene_v1_capabilities', {});
        break;
      }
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
