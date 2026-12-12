import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { _electron as electron } from 'playwright';
import { encodeDrawing } from '../src/core/formats';
import { emptyScene, makeElement, type Scene } from '../src/core/scene';

test('double-click crops an image, reopens its crop, and resets it as one undoable edit', async () => {
  const profile = await mkdtemp(path.join(tmpdir(), 'frogsketch-crop-'));
  try {
    const scene = emptyScene();
    const artwork = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120"><rect width="200" height="120" fill="#245648"/><rect x="70" width="70" height="120" fill="#eb874d"/></svg>';
    scene.files.art = {
      dataURL: 'data:image/svg+xml;base64,' + Buffer.from(artwork).toString('base64'),
      mimeType: 'image/svg+xml',
    };
    scene.elements = [makeElement('image', scene.mode, { x: 250, y: 180, width: 200, height: 120 }, { fileId: 'art' })];
    const filename = path.join(profile, 'Crop.rbbt');
    await writeFile(filename, encodeDrawing(scene, 'rbbt'));
    const app = await electron.launch({
      args: [`--user-data-dir=${profile}`, process.env.FROGSKETCH_E2E_APP ?? '.'],
      env: { ...process.env, FROGSKETCH_USER_DATA: profile },
      timeout: 12_000,
    });
    try {
      const page = await app.firstWindow();
      page.setDefaultTimeout(3_000);
      await page.waitForURL(url => url.pathname.endsWith('/renderer/index.html'), { waitUntil: 'domcontentloaded' });
      await app.evaluate(({ dialog }, file) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
      }, filename);
      await page.getByRole('button', { name: 'File', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Open…', exact: true }).click();
      const image = page.locator('[data-kind="image"]');
      await image.waitFor();
      const area = await image.boundingBox();
      assert.ok(area);
      const point = { x: area.x + area.width / 2, y: area.y + area.height / 2 };
      const dialog = page.getByRole('dialog', { name: 'Crop image', exact: true });
      const crop = async () => {
        await page.mouse.dblclick(point.x, point.y);
        await dialog.waitFor();
      };

      await crop();
      const preview = dialog.getByRole('img', { name: 'Image to crop', exact: true });
      await preview.evaluate(item => (item as HTMLImageElement).decode());
      await dialog.getByLabel('Left (%)', { exact: true }).fill('20');
      await dialog.getByLabel('Right (%)', { exact: true }).fill('60');
      assert.equal(await preview.evaluate(item => getComputedStyle(item).clipPath), 'none');
      await dialog.getByRole('button', { name: 'Apply crop', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      const croppedView = image.locator('svg[viewBox="40 0 40 120"]');
      await croppedView.waitFor();
      await crop();
      assert.equal(await dialog.getByLabel('Left (%)', { exact: true }).inputValue(), '20');
      assert.equal(await dialog.getByLabel('Right (%)', { exact: true }).inputValue(), '60');
      await dialog.getByRole('button', { name: 'Apply crop', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: 'Undo', exact: true }).click();
      await croppedView.waitFor({ state: 'detached' });
      await page.getByRole('button', { name: 'Redo', exact: true }).click();
      await croppedView.waitFor();
      await crop();
      await dialog.getByRole('button', { name: 'Reset', exact: true }).click();
      await croppedView.waitFor({ state: 'detached' });
      await page.getByRole('button', { name: 'Undo', exact: true }).click();
      await croppedView.waitFor();
      await page.getByRole('button', { name: 'File', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Save', exact: true }).click();
      await page.getByText('Saved Crop.rbbt', { exact: true }).waitFor();
      const saved = JSON.parse(await readFile(filename, 'utf8')).scene as Scene;
      assert.deepEqual(saved.elements[0].crop, { x: 40, y: 0, width: 40, height: 120, naturalWidth: 200, naturalHeight: 120 });
      assert.deepEqual(saved.files.art.dataURL, scene.files.art.dataURL);
    } finally {
      await app.evaluate(({ app: desktop }) => desktop.exit(0)).catch(() => {});
      await app.close().catch(() => {});
    }
  } finally {
    await rm(profile, { force: true, recursive: true });
  }
});
