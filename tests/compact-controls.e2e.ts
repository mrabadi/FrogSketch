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

    for (const width of [1000, 940, 900, 876, 820, 720, 640]) {
      await page.setViewportSize({ width, height: 620 });
      const dimensions = await page.getByLabel('Drawing mode', { exact: true }).evaluate((element) => {
        const natural = element.cloneNode(true) as HTMLSelectElement;
        natural.style.cssText = 'position: absolute; visibility: hidden; width: auto;';
        element.after(natural);
        const intrinsic = natural.getBoundingClientRect().width;
        natural.remove();
        const header = element.closest('header')!;
        return { actual: element.getBoundingClientRect().width, intrinsic, overflow: header.scrollWidth - header.clientWidth };
      });
      assert.ok(dimensions.actual >= dimensions.intrinsic,
        'Professional must be fully visible at ' + width + ' px: ' + JSON.stringify(dimensions));
      assert.equal(dimensions.overflow, 0, 'The header must fit at ' + width + ' px');
    }
    const eraser = toolbar.getByRole('button', { name: 'Eraser', exact: true });
    const library = page.getByRole('button', { name: 'Library', exact: true });

    for (const width of [820, 720, 640]) {
      await page.setViewportSize({ width, height: 620 });
      const eraserBox = await eraser.boundingBox();
      const libraryBox = await library.boundingBox();
      assert.ok(eraserBox && libraryBox);
      const separated = eraserBox.x + eraserBox.width <= libraryBox.x ||
        libraryBox.x + libraryBox.width <= eraserBox.x ||
        eraserBox.y + eraserBox.height <= libraryBox.y ||
        libraryBox.y + libraryBox.height <= eraserBox.y;
      assert.ok(separated, 'The Eraser and Library targets overlap at ' + width + ' px');
      await eraser.click({ position: { x: eraserBox.width - 3, y: eraserBox.height / 2 } });
      assert.equal(await eraser.getAttribute('aria-pressed'), 'true');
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
