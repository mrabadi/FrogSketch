import assert from 'node:assert/strict';
import test from 'node:test';
import { openEditor } from './fixtures/editor';

test('independent editor cases reuse one process and window with fresh drawing and preferences', async () => {
  const first = await openEditor();
  const identity = () => first.app.evaluate(({ BrowserWindow }) => ({
    processId: process.pid, windowId: BrowserWindow.getAllWindows()[0].id,
  }));
  const initial = await identity();
  try {
    assert.equal(await first.app.evaluate(() => process.env.FROGSKETCH_E2E_VIRTUAL_DISPLAY), '1');
    await first.page.evaluate(() => localStorage.setItem('test-preference', 'first case'));
    await first.page.getByLabel('Drawing mode', { exact: true }).selectOption('sketch');
  } finally {
    await first.close();
  }

  const next = await openEditor();
  try {
    assert.deepEqual(await identity(), initial);
    assert.notEqual(next.profile, first.profile);
    assert.equal(await next.page.evaluate(() => localStorage.getItem('test-preference')), null);
    assert.equal(await next.page.getByLabel('Drawing mode', { exact: true }).inputValue(), 'professional');
  } finally {
    await next.close();
  }
});
