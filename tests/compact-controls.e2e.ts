import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { _electron as electron } from 'playwright';

test('the compact drawing toolbar and Library have independent mouse targets with Codex open', async () => {
  const profile = await mkdtemp(path.join(tmpdir(), 'frogsketch-compact-'));
  const app = await electron.launch({
    args: [process.env.FROGSKETCH_E2E_APP ?? '.'],
    env: { ...process.env, FROGSKETCH_USER_DATA: profile },
  });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(2800);
    await page.waitForURL(url => url.pathname.endsWith('/renderer/index.html'), { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Codex', exact: true }).click();
    await page.getByRole('complementary', { name: 'Codex', exact: true }).waitFor();
    const toolbar = page.getByRole('toolbar', { name: 'Drawing tools', exact: true });
    const frame = toolbar.getByRole('button', { name: 'Frame', exact: true });
    const library = page.getByRole('button', { name: 'Library', exact: true });

    for (const width of [820, 720, 640]) {
      await page.setViewportSize({ width, height: 620 });
      const frameBox = await frame.boundingBox();
      const libraryBox = await library.boundingBox();
      assert.ok(frameBox && libraryBox);
      const separated = frameBox.x + frameBox.width <= libraryBox.x ||
        libraryBox.x + libraryBox.width <= frameBox.x ||
        frameBox.y + frameBox.height <= libraryBox.y ||
        libraryBox.y + libraryBox.height <= frameBox.y;
      assert.ok(separated, 'The Frame and Library targets overlap at ' + width + ' px');
      await frame.click({ position: { x: frameBox.width - 3, y: frameBox.height / 2 } });
      assert.equal(await frame.getAttribute('aria-pressed'), 'true');
      await library.click({ position: { x: 3, y: libraryBox.height / 2 } });
      const panel = page.getByRole('complementary', { name: 'Drawing library', exact: true });
      await panel.waitFor();
      await panel.getByRole('button', { name: 'Close library', exact: true }).click();
      await toolbar.getByRole('button', { name: 'Select', exact: true }).click();
    }
  } finally {
    await app.evaluate(({ app: desktop }) => desktop.exit(0)).catch(() => {});
    await app.close().catch(() => {});
    await rm(profile, { recursive: true, force: true });
  }
});
