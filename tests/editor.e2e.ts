import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { _electron as electron } from 'playwright';

async function launchEditor() {
  const userData = await mkdtemp(path.join(tmpdir(), 'frogsketch-editor-'));
  try {
    const app = await electron.launch({
      args: [`--user-data-dir=${userData}`, process.env.FROGSKETCH_E2E_APP ?? '.'],
      timeout: 12000,
      env: { ...process.env, FROGSKETCH_USER_DATA: userData },
    });
    const page = await app.firstWindow();
    page.setDefaultTimeout(1800);
    await page.waitForURL(url => url.pathname.endsWith('/renderer/index.html'), { waitUntil: 'domcontentloaded', timeout: 12000 });
    return {
      app,
      page,
      userData,
      async close() {
        await app.evaluate(({ app: desktop }) => desktop.exit(0)).catch(() => {});
        await app.close().catch(() => {});
        await rm(userData, { force: true, recursive: true });
      },
    };
  } catch (error) {
    await rm(userData, { force: true, recursive: true });
    throw error;
  }
}

test('a clean profile opens a FrogSketch canvas in Professional mode', async () => {
  const editor = await launchEditor();
  try {
    const { page } = editor;
    assert.match(await page.title(), /FrogSketch/);
    assert.equal(await page.getByLabel('Drawing mode', { exact: true }).inputValue(), 'professional');
    await page.getByLabel('Drawing canvas', { exact: true }).waitFor({ state: 'visible' });
  } finally {
    await editor.close();
  }
});

test('dragging a shape creates one undoable edit and selection can move it', async () => {
  const editor = await launchEditor();
  try {
    const { page } = editor;
    const canvas = (await page.getByLabel('Drawing canvas', { exact: true }).boundingBox())!;
    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    await page.mouse.move(canvas.x + 240, canvas.y + 170);
    await page.mouse.down();
    await page.mouse.move(canvas.x + 395, canvas.y + 265, { steps: 5 });
    await page.mouse.up();
    const shape = page.locator('[data-kind="rectangle"]');
    assert.equal(await shape.count(), 1);
    const original = (await shape.boundingBox())!;
    assert.ok(original.width >= 150 && original.height >= 90, 'Artwork must occupy the dragged region');
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await page.mouse.move(original.x + original.width / 2, original.y + original.height / 2);
    await page.mouse.down();
    await page.mouse.move(original.x + original.width / 2 + 85, original.y + original.height / 2 + 50, { steps: 4 });
    await page.mouse.up();
    assert.ok((await shape.boundingBox())!.x - original.x > 75, 'Dragging the selected shape moves its artwork');
    await page.keyboard.press('Control+z');
    assert.ok(Math.abs((await shape.boundingBox())!.x - original.x) < 2, 'First undo reverses only the move');
    await page.keyboard.press('Control+z');
    assert.equal(await shape.count(), 0, 'Second undo removes the shape');
  } finally {
    await editor.close();
  }
});

test('File saves editable FrogSketch data and New Canvas clears the active drawing', async () => {
  const editor = await launchEditor();
  try {
    const { app, page, userData } = editor;
    await page.getByRole('button', { name: 'File', exact: true }).waitFor();
    const target = path.join(userData, 'Diagram.rbbt');
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, target);
    const canvas = (await page.getByLabel('Drawing canvas', { exact: true }).boundingBox())!;
    await page.getByRole('button', { name: 'Diamond', exact: true }).click();
    await page.mouse.click(canvas.x + 265, canvas.y + 210);
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Save', exact: true }).click();
    await page.getByText('Saved Diagram.rbbt', { exact: true }).waitFor();
    const written = JSON.parse(await readFile(target, 'utf8'));
    assert.equal(written.scene.elements[0].kind, 'diamond');
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('menuitem', { name: 'New Canvas', exact: true }).click();
    await page.locator('[data-kind="diamond"]').waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Open Recent', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Diagram.rbbt', exact: true }).click();
    await page.locator('[data-kind="diamond"]').waitFor();
  } finally {
    await editor.close();
  }
});

test('Export previews selected artwork and writes a cropped PNG using the visible settings', async () => {
  const editor = await launchEditor();
  try {
    const { app, page, userData } = editor;
    await page.getByRole('button', { name: 'Export', exact: true }).waitFor();
    const target = path.join(userData, 'drawing.png');
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, target);
    const canvas = (await page.getByLabel('Drawing canvas', { exact: true }).boundingBox())!;
    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    await page.mouse.click(canvas.x + 270, canvas.y + 230);
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const preview = page.getByRole('dialog', { name: 'Export drawing' });
    await preview.getByRole('img', { name: 'Export preview', exact: true }).waitFor();
    assert.equal(await preview.getByLabel('Include', { exact: true }).inputValue(), 'selection');
    assert.equal(await preview.getByLabel('Padding (px)', { exact: true }).inputValue(), '0');
    await preview.getByLabel('Padding (px)', { exact: true }).fill('10');
    await preview.getByLabel('Scale', { exact: true }).selectOption('2');
    const dimensions = await preview.getByLabel('Export dimensions').innerText();
    await preview.getByRole('button', { name: 'PNG', exact: true }).click();
    await page.getByText('Exported drawing.png', { exact: true }).waitFor();
    const written = await readFile(target);
    assert.equal(written.subarray(1, 4).toString(), 'PNG');
    assert.ok(written.readUInt32BE(16) >= 280 && written.readUInt32BE(20) >= 192,
      'PNG must include the shape, 10px padding on each side, and 2× scale. Preview was ' + dimensions);
  } finally {
    await editor.close();
  }
});

test('a line endpoint can be moved independently through its canvas context menu', async () => {
  const editor = await launchEditor();
  try {
    const { page } = editor;
    const canvas = (await page.getByLabel('Drawing canvas', { exact: true }).boundingBox())!;
    await page.getByRole('button', { name: 'Line', exact: true }).click();
    await page.mouse.move(canvas.x + 270, canvas.y + 170);
    await page.mouse.down();
    await page.mouse.move(canvas.x + 420, canvas.y + 205, { steps: 5 });
    await page.mouse.up();
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await page.mouse.click(canvas.x + 345, canvas.y + 187, { button: 'right' });
    await page.getByRole('menuitem', { name: 'Edit line points', exact: true }).click();
    const line = page.locator('[data-kind="line"]');
    const original = (await line.boundingBox())!;
    const handle = (await page.locator('[data-point-index="1"]').boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2 + 60, handle.y + handle.height / 2 + 30, { steps: 4 });
    await page.mouse.up();
    const changed = (await line.boundingBox())!;
    assert.ok(changed.width - original.width > 54 && changed.height - original.height > 24);
    assert.ok(Math.abs(changed.x - original.x) < 2, 'The other endpoint stays put');
  } finally {
    await editor.close();
  }
});

test('Convert previews both scopes and normalizes Helvetica and Excalifont as one undoable edit', async () => {
  const editor = await launchEditor();
  try {
    const { page } = editor;
    const convert = page.getByRole('button', { name: 'Convert', exact: true });
    await convert.waitFor();
    const canvas = (await page.getByLabel('Drawing canvas', { exact: true }).boundingBox())!;
    const mode = page.getByLabel('Drawing mode', { exact: true });
    async function addText(value: string, x: number) {
      await page.getByRole('button', { name: 'Text', exact: true }).click();
      await page.mouse.click(canvas.x + x, canvas.y + 215);
      const field = page.getByRole('textbox', { name: 'Edit canvas text' });
      await field.fill(value);
      await field.press('Control+Enter');
    }
    await addText('Professional text', 235);
    await mode.selectOption('sketch');
    await addText('Sketch text', 500);
    const professional = page.locator('[data-kind="text"] text').filter({ hasText: 'Professional text' });
    const sketch = page.locator('[data-kind="text"] text').filter({ hasText: 'Sketch text' });
    assert.match((await professional.getAttribute('font-family'))!, /Helvetica/);
    assert.match((await sketch.getAttribute('font-family'))!, /Excalifont/);
    await convert.click();
    const dialog = page.getByRole('dialog', { name: 'Convert drawing style' });
    assert.equal(await dialog.getByLabel('Include', { exact: true }).inputValue(), 'selection');
    assert.equal(await dialog.getByLabel('Convert to', { exact: true }).inputValue(), 'professional');
    await dialog.getByRole('button', { name: 'Convert', exact: true }).click();
    assert.match((await sketch.getAttribute('font-family'))!, /Helvetica/);
    await page.keyboard.press('Control+z');
    assert.match((await sketch.getAttribute('font-family'))!, /Excalifont/);
    await convert.click();
    await dialog.getByLabel('Include', { exact: true }).selectOption('drawing');
    await dialog.getByLabel('Convert to', { exact: true }).selectOption('sketch');
    await dialog.getByRole('button', { name: 'Convert', exact: true }).click();
    assert.match((await professional.getAttribute('font-family'))!, /Excalifont/);
    assert.match((await sketch.getAttribute('font-family'))!, /Excalifont/);
    assert.equal(await mode.inputValue(), 'sketch');
  } finally {
    await editor.close();
  }
});

test('export displays the complete drawing preview and keeps controls within a compact window', async () => {
  const editor = await launchEditor();
  try {
    const { page } = editor;
    await page.setViewportSize({ width: 820, height: 680 });
    const canvas = (await page.getByLabel('Drawing canvas', { exact: true }).boundingBox())!;
    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    await page.mouse.move(canvas.x + 200, canvas.y + 115);
    await page.mouse.down();
    await page.mouse.move(canvas.x + 660, canvas.y + 520, { steps: 5 });
    await page.mouse.up();
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const image = page.getByRole('img', { name: 'Export preview', exact: true });
    await image.waitFor();
    await image.evaluate(item => (item as HTMLImageElement).decode());
    const layout = await image.evaluate(item => {
      const imageRect = item.getBoundingClientRect();
      const frame = item.parentElement!.getBoundingClientRect();
      return { bottom: imageRect.bottom, right: imageRect.right, frameBottom: frame.bottom, frameRight: frame.right };
    });
    assert.ok(layout.bottom <= layout.frameBottom + 1 && layout.right <= layout.frameRight + 1, 'Illustration must fit entirely inside the preview');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 820, 'The compact app should not scroll horizontally');
  } finally {
    await editor.close();
  }
});
