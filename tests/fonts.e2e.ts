import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { decodeDrawing } from '../src/core/formats';
import { openEditor } from './fixtures/editor';

test('Both creation fonts render locally and a Sketch PNG can reopen as editable Excalifont text', async () => {
  const { app, page, profile, close } = await openEditor({ timeout: 30_000 });
  try {
    const canvas = page.getByRole('application', { name: 'Drawing canvas' });
    const mode = page.getByLabel('Drawing mode', { exact: true });
    const output = path.join(profile, 'editable.png');

    async function writeText(value: string, x: number, y: number) {
      const surface = await canvas.boundingBox();
      assert.ok(surface);
      await page.getByRole('button', { name: 'Text', exact: true }).click();
      await page.mouse.click(surface.x + x, surface.y + y);
      const edit = page.getByRole('textbox', { name: 'Edit canvas text' });
      await edit.fill(value);
      await edit.press('Control+Enter');
    }

    await writeText('Professional label', 230, 180);
    const before = canvas.locator('[data-kind=text] text').first();
    assert.match(await before.getAttribute('font-family') ?? '', /^Helvetica/);
    await mode.selectOption('sketch');
    await writeText('Olá sketch', 255, 290);
    const sketch = canvas.locator('[data-kind=text] text').last();
    assert.match(await sketch.getAttribute('font-family') ?? '', /^"Excalifont"/);
    assert.match(await before.getAttribute('font-family') ?? '', /^Helvetica/);
    const localFontLoaded = await page.evaluate(async () => {
      const matches = await document.fonts.load('20px Excalifont', 'Olá sketch');
      return matches.some((font) => font.family === 'Excalifont' && font.status === 'loaded');
    });
    assert.equal(localFontLoaded, true);
    const legacyFontLoaded = await page.evaluate(async () => {
      const matches = await document.fonts.load('20px Virgil', 'Older label');
      return matches.some((font) => font.family === 'Virgil' && font.status === 'loaded');
    });
    assert.equal(legacyFontLoaded, true, 'Legacy Virgil text should use the named face');

    await app.evaluate(({ dialog }, filename) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: filename });
    }, output);
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Export drawing' });
    await dialog.getByRole('checkbox', { name: 'Embed editable scene in PNG and SVG' }).check();
    await dialog.getByRole('button', { name: 'PNG', exact: true }).click();
    await page.getByText('Exported editable.png', { exact: true }).waitFor();
    const drawing = await decodeDrawing(await readFile(output), 'editable.png');
    assert.equal(drawing.elements.length, 1);
    assert.equal(drawing.elements[0].text, 'Olá sketch');
    assert.equal(drawing.elements[0].style.fontFamily, 'Excalifont');
  } finally {
    await close();
  }
});
