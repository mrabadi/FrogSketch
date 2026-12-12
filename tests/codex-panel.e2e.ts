import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { build } from 'esbuild';
import type { CodexService } from '../src/codex/service';
import type { CodexRequest } from '../src/codex/types';
import { openEditor } from './fixtures/editor';

test('Codex can recover from a failed or disconnected turn, stop a response, and review changes', async () => {
  const { app, page, profile, close: release } = await openEditor({ timeout: 5000 });
  try {
    const bundle = path.join(profile, 'codex-test.cjs');
    await build({
      entryPoints: [fileURLToPath(new URL('../src/codex/service.ts', import.meta.url))],
      outfile: bundle,
      bundle: true,
      platform: 'node',
      format: 'cjs',
      logLevel: 'silent',
    });
    const command = [process.execPath, fileURLToPath(new URL('./fixtures/codex-app-server.mjs', import.meta.url))] as const;
    const cleanup = await app.evaluateHandle(({ ipcMain, BrowserWindow, app: desktop }, { bundle, command }) => {
      const requireBundle = process.getBuiltinModule('module').createRequire(bundle);
      const Service: typeof CodexService = requireBundle(bundle).CodexService;
      const codex = new Service({ version: desktop.getVersion(), command });
      const unsubscribe = codex.subscribe(event => {
        BrowserWindow.getAllWindows()[0]?.webContents.send('frogsketch:codex-event', event);
      });
      const prefix = 'frogsketch:codex-';
      for (const action of ['connect', 'send', 'stop', 'disconnect']) ipcMain.removeHandler(prefix + action);
      ipcMain.handle(prefix + 'connect', () => codex.connect());
      ipcMain.handle(prefix + 'send', (_event, request: CodexRequest) => codex.send(request));
      ipcMain.handle(prefix + 'stop', () => codex.stop());
      ipcMain.handle(prefix + 'disconnect', () => codex.disconnect());
      return async () => {
        unsubscribe();
        await codex.disconnect();
      };
    }, { bundle, command });
    try {
      const toggle = page.getByRole('button', { name: 'Codex', exact: true });
      await page.setViewportSize({ width: 800, height: 550 });
      await toggle.focus();
      await page.keyboard.press('Enter');
      const panel = page.getByRole('complementary', { name: 'Codex', exact: true });
      const close = panel.getByRole('button', { name: 'Close Codex', exact: true });
      await close.waitFor();
      const isFocused = (locator: typeof close) =>
        locator.evaluate(element => document.activeElement === element);
      assert.equal(await isFocused(close), true, 'Keyboard opening should move focus into Codex');
      await page.keyboard.press('Escape');
      await panel.waitFor({ state: 'hidden' });
      assert.equal(await isFocused(toggle), true, 'Escape should restore focus to the Codex button');
      await toggle.click();
      const connect = panel.getByRole('button', { name: 'Connect', exact: true });
      const composer = panel.getByLabel('Message Codex');
      const send = panel.getByRole('button', { name: 'Send', exact: true });
      const status = panel.getByRole('status');
      const proposal = panel.getByRole('region', { name: 'Drawing proposal' });
      const submit = async (prompt: string) => {
        await composer.fill(prompt);
        await send.click();
      };
      await connect.click();
      await composer.waitFor();
      const reasoning = panel.getByLabel('Reasoning');
      assert.equal(await reasoning.inputValue(), 'low');
      assert.equal(await isFocused(composer), true, 'Connecting should move focus to the composer');
      assert.deepEqual(await reasoning.locator('option').allTextContents(), ['Light', 'Ultra']);
      await reasoning.selectOption('ultra');
      await submit('Use Ultra reasoning');
      await panel.getByText('Ultra selected.', { exact: true }).waitFor();
      await panel.getByLabel('Model').selectOption('alternate');
      assert.deepEqual(await reasoning.locator('option').allTextContents(), ['High']);
      assert.equal(await reasoning.inputValue(), 'high');
      await panel.getByLabel('Model').selectOption('test-model');

      await submit('Stop a turn');
      await panel.getByText('Partial reply', { exact: true }).waitFor();
      await panel.getByRole('button', { name: 'Stop', exact: true }).click();
      await status.getByText('Codex response stopped.', { exact: true }).waitFor();
      assert.equal(await panel.getByText('Ignore after stop', { exact: true }).count(), 0);
      assert.equal(await proposal.count(), 0);

      await submit('Fail a turn');
      await status.getByText('Fixture turn failed.', { exact: true }).waitFor();
      assert.equal(await proposal.count(), 0);

      await submit('Previous');
      await panel.getByText('First reply', { exact: true }).waitFor();
      await submit('Current');
      await panel.getByText('Current reply', { exact: true }).waitFor();
      assert.equal(await panel.getByText('Old data', { exact: true }).count(), 0);

      await submit('Close server');
      await status.getByText('Codex disconnected.', { exact: true }).waitFor();
      await connect.click();
      await composer.waitFor();

      const ask = async () => {
        await submit('Stage a review step');
        await proposal.waitFor();
        await page.waitForFunction(() =>
          document.activeElement === document.querySelector('[aria-label="Drawing proposal"]'), null,
          { timeout: 1000 }).catch(async () => {
          const active = await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 300));
          assert.fail('A new proposal should receive keyboard focus. Focus was on ' + active);
        });
      };
      const toolbar = page.getByRole('toolbar', { name: 'Drawing tools', exact: true });
      await toolbar.getByRole('button', { name: 'Rectangle', exact: true }).click();
      await page.getByRole('button', { name: 'Stroke #356078', exact: true }).click();
      await toolbar.getByRole('button', { name: 'Select', exact: true }).click();
      const preview = page.locator('[data-codex-preview]');
      const addedShape = page.locator('[data-kind="rectangle"]:not([data-codex-preview] *)');
      const savedPath = path.join(profile, 'preview.rbbt');
      const undo = page.getByRole('button', { name: 'Undo', exact: true });
      await app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath });
      }, savedPath);
      await ask();
      await preview.getByText('Review', { exact: true }).waitFor({ timeout: 1500 });
      assert.equal(await preview.locator('[data-kind="rectangle"]').count(), 1);
      assert.equal(await preview.locator('[data-kind="rectangle"] rect').first().getAttribute('stroke'), '#356078');
      const canvas = page.getByRole('application', { name: 'Drawing canvas', exact: true });
      const canvasBounds = (await canvas.boundingBox())!;
      const draftShape = preview.locator('[data-kind="rectangle"]');
      await page.mouse.move(canvasBounds.x + 385, canvasBounds.y + 305);
      await page.mouse.down({ button: 'middle' });
      await page.mouse.move(canvasBounds.x + 45, canvasBounds.y + 305, { steps: 6 });
      await page.mouse.up({ button: 'middle' });
      const offscreen = (await draftShape.boundingBox())!;
      assert.ok(offscreen.x + offscreen.width < canvasBounds.x, 'Pan should place the proposal offscreen');
      const fit = proposal.getByRole('button', { name: 'Zoom to preview', exact: true });
      await fit.click({ timeout: 1500 });
      const proposalBounds = (await draftShape.boundingBox())!;
      assert.ok(proposalBounds.x >= canvasBounds.x && proposalBounds.x + proposalBounds.width <= canvasBounds.x + canvasBounds.width);
      await page.getByRole('status').getByText('Codex preview', { exact: true }).waitFor();
      const accept = proposal.getByRole('button', { name: 'Accept', exact: true });
      const setViewOnly = async () => {
        await page.getByRole('button', { name: 'View', exact: true }).click();
        await page.getByRole('menuitemcheckbox', { name: 'View only', exact: true }).click();
      };
      await setViewOnly();
      assert.equal(await accept.isDisabled(), true, 'A proposal cannot be accepted in View only');
      assert.equal(await fit.isEnabled(), true);
      await setViewOnly();
      assert.equal(await accept.isEnabled(), true);
      await page.mouse.click(proposalBounds.x + proposalBounds.width / 2, proposalBounds.y + 18, { button: 'right' });
      const canvasMenu = page.getByRole('menu', { name: 'Canvas commands' });
      await canvasMenu.getByRole('menuitemcheckbox', { name: 'Grid', exact: true }).waitFor();
      await page.keyboard.press('Escape');
      assert.equal(await undo.isDisabled(), true, 'Staging a proposal must not create an undo entry');
      assert.equal(await page.getByRole('button', { name: 'Copy image', exact: true }).isDisabled(), true);
      await page.getByRole('button', { name: 'File', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Save', exact: true }).click();
      await page.getByRole('status').getByText('Saved preview.rbbt', { exact: true }).waitFor();
      const saved = JSON.parse(await readFile(savedPath, 'utf8'));
      assert.deepEqual(saved.scene.elements, []);
      await close.click();
      await preview.waitFor({ state: 'hidden' });
      await toggle.click();
      await preview.getByText('Review', { exact: true }).waitFor();
      assert.equal(await addedShape.count(), 0);
      await page.getByLabel('Drawing mode', { exact: true }).selectOption('sketch');
      await panel.getByText('The drawing has changed. Discard this proposal and ask again.').waitFor();
      assert.equal(await preview.count(), 0);
      assert.equal(await panel.getByRole('button', { name: 'Accept', exact: true }).isDisabled(), true);
      await panel.getByRole('button', { name: 'Discard', exact: true }).click();
      assert.equal(await preview.count(), 0);
      assert.equal(await isFocused(composer), true, 'Discarding should return focus to the composer');
      assert.equal(await addedShape.count(), 0);
      await ask();
      const draftId = await preview.locator('[data-kind="rectangle"]').getAttribute('data-element-id');
      await panel.getByRole('button', { name: 'Accept', exact: true }).click();
      await addedShape.waitFor();
      assert.equal(await addedShape.getAttribute('data-element-id'), draftId, 'Accept should commit the exact preview');
      assert.equal(await preview.count(), 0);
      assert.equal(await page.locator('[data-kind="text"]').count(), 1);
      await page.getByRole('button', { name: 'Undo', exact: true }).click();
      assert.equal(await addedShape.count(), 0);
      assert.equal(await page.locator('[data-kind="text"]').count(), 0);
      await panel.getByRole('button', { name: 'Disconnect', exact: true }).click();
      await connect.waitFor();
      await panel.getByRole('button', { name: 'Close Codex', exact: true }).click();
      await panel.waitFor({ state: 'hidden' });
      assert.equal(await isFocused(toggle), true, 'Closing with the mouse should return focus to the Codex button');
    } finally {
      try {
        await cleanup.evaluate(disconnect => disconnect());
      } finally {
        await cleanup.dispose();
      }
    }
  } finally {
    await release();
  }
});
