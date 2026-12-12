import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CodexPanel } from '../src/renderer/CodexPanel';

const panel = {
  documentId: 'scene-3',
  revision: 0,
  elements: [],
  proposal: null,
  onProposalChange: () => {},
  getDrawingContext: () => ({}),
  canAccept: false,
  onAccept: () => true,
  onDismiss: () => {},
};

test('the offline panel explains how to connect and is removed from layout when closed', () => {
  const open = renderToStaticMarkup(createElement(CodexPanel, panel));
  assert.match(open, /aria-label="Codex"/);
  assert.match(open, /Codex is available in the desktop app/);
  assert.doesNotMatch(open, /aria-label="Message Codex"/);
  const closed = renderToStaticMarkup(createElement(CodexPanel, { ...panel, open: false }));
  assert.equal(closed, '');
});
