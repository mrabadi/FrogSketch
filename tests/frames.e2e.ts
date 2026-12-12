import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { _electron as electron, type ElectronApplication, type Page } from 'playwright';

async function withEditor(run: (page: Page, app: ElectronApplication, profile: string) => Promise<void>) {
  const profile = await mkdtemp(path.join(tmpdir(), 'frogsketch-no-frames-'));
  const app = await electron.launch({
    args: [process.env.FROGSKETCH_E2E_APP ?? '.'],
    env: { ...process.env, FROGSKETCH_USER_DATA: profile },
  });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(3_000);
    await page.waitForURL(url => url.pathname.endsWith('/renderer/index.html'), { waitUntil: 'domcontentloaded' });
    await run(page, app, profile);
  } finally {
    await app.evaluate(({ app: desktop }) => desktop.exit(0)).catch(() => {});
    await app.close().catch(() => {});
    await rm(profile, { recursive: true, force: true });
  }
}

test('Frame is absent from the tools, menus, and formerly assigned shortcut', async () => {
  await withEditor(async page => {
    const toolbar = page.getByRole('toolbar', { name: 'Drawing tools', exact: true });
    await toolbar.waitFor();
    assert.equal(await toolbar.getByRole('button', { name: 'Frame', exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Insert', exact: true }).click();
    const insert = page.getByRole('menu', { name: 'Insert', exact: true });
    await insert.waitFor();
    assert.equal(await insert.getByRole('menuitem', { name: 'Frame', exact: true }).count(), 0);
    await insert.press('Escape');

    const canvas = page.getByRole('application', { name: 'Drawing canvas', exact: true });
    await canvas.press('f');
    assert.equal(await toolbar.getByRole('button', { name: 'Select', exact: true }).getAttribute('aria-pressed'), 'true');
    const bounds = await canvas.boundingBox();
    assert.ok(bounds);
    await toolbar.getByRole('button', { name: 'Rectangle', exact: true }).click();
    await page.mouse.click(bounds.x + 280, bounds.y + 210);
    const box = canvas.locator('[data-kind="rectangle"]');
    await box.waitFor();
    await box.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Edit selection', exact: true }).click();
    assert.equal(await page.getByRole('menuitem', { name: 'Wrap in frame', exact: true }).count(), 0);
  });
});

test('older drawings open ordinary shapes with obsolete frame containers discarded', async () => {
  await withEditor(async (page, app, profile) => {
    const filename = path.join(profile, 'Drawing.excalidraw');
    await writeFile(filename, JSON.stringify({
      type: 'excalidraw', version: 2, appState: {}, files: {},
      elements: [
        { type: 'frame', id: 'old-frame', x: 220, y: 145, width: 100, height: 110 },
        { type: 'rectangle', id: 'box', x: 270, y: 180, width: 150, height: 60, frameId: 'old-frame' },
      ],
    }));
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, filename);
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Open…', exact: true }).click();
    const box = page.locator('[data-kind="rectangle"][data-element-id="box"]');
    await box.waitFor();
    assert.equal(await page.locator('[data-element-id="old-frame"]').count(), 0);
    assert.equal(await box.getAttribute('clip-path'), null);
    assert.ok((await box.boundingBox())!.width >= 148);
  });
});
