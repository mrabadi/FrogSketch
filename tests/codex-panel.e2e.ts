import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { _electron as electron } from 'playwright';
import type { CodexRequest, CodexResult, CodexState } from '../src/codex/types';

test('reviewing a Codex proposal leaves the canvas unchanged until Accept and supports Undo', async () => {
  const profile = await mkdtemp(path.join(tmpdir(), 'frogsketch-codex-e2e-'));
  try {
    const app = await electron.launch({
      args: [`--user-data-dir=${profile}`, process.env.FROGSKETCH_E2E_APP ?? '.'],
      env: { ...process.env, FROGSKETCH_USER_DATA: profile },
      timeout: 12_000,
    });
    try {
      const page = await app.firstWindow();
      page.setDefaultTimeout(5_000);
      await app.evaluate(({ ipcMain }) => {
        const channels = ['frogsketch:codex-connect', 'frogsketch:codex-send'];
        for (const channel of channels) ipcMain.removeHandler(channel);
        ipcMain.handle(channels[0], (): CodexState => ({
          status: 'connected',
          models: [{
            id: 'fixture', name: 'Fixture', efforts: ['low'], defaultEffort: 'low',
            tiers: [], isDefault: true,
          }],
        }));
        ipcMain.handle(channels[1], (event, request: CodexRequest): CodexResult => {
          if (request.prompt !== 'Add a review step' || request.elements.length || request.effort !== 'low') {
            throw new Error('The active drawing and settings were not sent.');
          }
          event.sender.send('frogsketch:codex-event', { type: 'delta', text: 'Review this change.' });
          return {
            text: 'Review this change.',
            proposal: {
              documentId: request.documentId, revision: request.revision, summary: 'Add a review step',
              operations: [{ type: 'add', element: {
                kind: 'rectangle', x: 170, y: 170, width: 160, height: 65, label: 'Review',
              } }],
            },
          };
        });
      });
      const toggle = page.getByRole('button', { name: 'Codex', exact: true });
      await toggle.click();
      const panel = page.getByRole('complementary', { name: 'Codex', exact: true });
      await panel.getByRole('button', { name: 'Connect', exact: true }).click();
      assert.equal(await panel.getByLabel('Reasoning').inputValue(), 'low');
      const ask = async () => {
        await panel.getByLabel('Message Codex').fill('Add a review step');
        await panel.getByRole('button', { name: 'Send', exact: true }).click();
        await panel.getByRole('region', { name: 'Drawing proposal' }).waitFor();
      };
      const addedShape = page.locator('[data-kind="rectangle"]');
      await ask();
      assert.equal(await addedShape.count(), 0);
      await page.getByLabel('Drawing mode', { exact: true }).selectOption('sketch');
      await panel.getByText('The drawing has changed. Discard this proposal and ask again.').waitFor();
      assert.equal(await panel.getByRole('button', { name: 'Accept', exact: true }).isDisabled(), true);
      await panel.getByRole('button', { name: 'Discard', exact: true }).click();
      assert.equal(await addedShape.count(), 0);
      await ask();
      await panel.getByRole('button', { name: 'Accept', exact: true }).click();
      await addedShape.waitFor();
      assert.equal(await page.locator('[data-kind="text"]').count(), 1);
      await page.getByRole('button', { name: 'Undo', exact: true }).click();
      assert.equal(await addedShape.count(), 0);
      assert.equal(await page.locator('[data-kind="text"]').count(), 0);
      await panel.getByRole('button', { name: 'Close Codex', exact: true }).click();
      await panel.waitFor({ state: 'hidden' });
    } finally {
      await app.evaluate(({ app: desktop }) => desktop.exit(0)).catch(() => {});
      await app.close().catch(() => {});
    }
  } finally {
    await rm(profile, { force: true, recursive: true });
  }
});
