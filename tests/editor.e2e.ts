import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import type { Event } from 'electron';
import { decodeDrawing, encodeDrawing } from '../src/core/formats';
import { emptyScene, makeElement } from '../src/core/scene';
import { DrawingStore } from '../src/desktop/files';
import { openEditor } from './fixtures/editor';

function drawingData(kind: 'rectangle' | 'diamond') {
  const scene = emptyScene();
  scene.elements = [makeElement(kind, scene.mode, { x: 320, y: 190, width: 110, height: 90 })];
  return encodeDrawing(scene, 'rbbt');
}

test('a clean profile opens a FrogSketch canvas in Professional mode', async () => {
  const editor = await openEditor();
  try {
    const { page } = editor;
    assert.match(await page.title(), /FrogSketch/);
    assert.equal(await page.getByLabel('Drawing mode', { exact: true }).inputValue(), 'professional');
    await page.getByLabel('Drawing canvas', { exact: true }).waitFor({ state: 'visible' });
  } finally {
    await editor.close();
  }
});

test('saving after a failed startup restore leaves the unreadable drawing intact', async () => {
  const damaged = 'a corrupted drawing with no usable recovery';
  const editor = await openEditor({
    prepare: async userData => {
      await new DrawingStore(userData).saveDrawing(path.join(userData, 'Unreadable.rbbt'), new TextEncoder().encode(damaged));
    },
  });
  try {
    const { app, page, userData } = editor;
    await page.getByText(/Could not restore the last drawing/).waitFor();
    const target = path.join(userData, 'New drawing.rbbt');
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, target);
    const canvas = (await page.getByLabel('Drawing canvas', { exact: true }).boundingBox())!;
    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    await page.mouse.click(canvas.x + 265, canvas.y + 210);
    await page.keyboard.press('Control+s');
    await page.getByText(/^Saved /).waitFor();
    assert.equal(await readFile(path.join(userData, 'Unreadable.rbbt'), 'utf8'), damaged);
    assert.equal(JSON.parse(await readFile(target, 'utf8')).scene.elements[0].kind, 'rectangle');
  } finally {
    await editor.close();
  }
});

test('discarding edits allows closing a drawing whose source was moved out of the way', async () => {
  const editor = await openEditor({
    prepare: async userData => {
      await new DrawingStore(userData).saveDrawing(path.join(userData, 'Moved.rbbt'), new TextEncoder().encode(drawingData('rectangle')));
    },
  });
  try {
    const { app, page, userData } = editor;
    await page.locator('[data-kind="rectangle"]').waitFor();
    await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false }); });
    const canvas = (await page.getByLabel('Drawing canvas', { exact: true }).boundingBox())!;
    await page.getByRole('button', { name: 'Diamond', exact: true }).click();
    await page.mouse.click(canvas.x + 580, canvas.y + 260);
    await page.getByLabel('Unsaved changes', { exact: true }).waitFor();
    await rm(path.join(userData, 'Moved.rbbt'));
    await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      const attempts: boolean[] = [];
      let finish!: (value: boolean[]) => void;
      const result = new Promise<boolean[]>(resolve => { finish = resolve; });
      const probe = {
        result,
        stop() {
          clearTimeout(timeout);
          window.off('close', probe.observe);
          finish(attempts);
        },
        observe(event: Event) {
          const prevented = event.defaultPrevented === true;
          attempts.push(prevented);
          if (prevented) return;
          // The application's close listener has approved this attempt. Keep the shared window alive.
          event.preventDefault();
          probe.stop();
        },
      };
      const timeout = setTimeout(probe.stop, 4000);
      Reflect.set(window, '__frogsketchCloseProbe', probe);
      window.on('close', probe.observe);
    });
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Quit', exact: true }).click();
    const attempts = await app.evaluate(({ BrowserWindow }) =>
      Reflect.get(BrowserWindow.getAllWindows()[0], '__frogsketchCloseProbe').result as Promise<boolean[]>);
    assert.deepEqual(attempts, [true, false], await page.getByRole('status').innerText());
    const store = new DrawingStore(userData);
    await store.initialize();
    assert.equal(await store.loadRecovery(), null);
  } finally {
    await editor.app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      if (!window) return;
      Reflect.get(window, '__frogsketchCloseProbe')?.stop();
      Reflect.deleteProperty(window, '__frogsketchCloseProbe');
    }).catch(() => {});
    await editor.close();
  }
});

test('desktop file requests received together open in order', async () => {
  const editor = await openEditor();
  try {
    const { app, page, userData } = editor;
    const first = path.join(userData, 'First.rbbt');
    const second = path.join(userData, 'Second.rbbt');
    await writeFile(first, drawingData('rectangle'));
    await writeFile(second, drawingData('diamond'));
    await app.evaluate(({ app: desktop }, { userData, first, second }) => {
      desktop.emit('second-instance', {}, [first, second], userData);
    }, { userData, first, second });
    await page.getByText('Opened Second.rbbt', { exact: true }).waitFor().catch(async () =>
      assert.fail(await page.getByRole('status').innerText()));
    await page.locator('[data-kind="diamond"]').waitFor();
    const recentNames = await page.evaluate(async () => (await window.frogSketch!.listRecents()).map(file => file.name));
    assert.deepEqual(recentNames, ['Second.rbbt', 'First.rbbt']);
  } finally {
    await editor.close();
  }
});

test('dragging a shape creates one undoable edit and selection can move it', async () => {
  const editor = await openEditor();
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
  const editor = await openEditor();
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

test('a failed Save keeps the drawing editable and dirty until a retry succeeds', async () => {
  const editor = await openEditor();
  try {
    const { app, page, userData } = editor;
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, path.join(userData, 'Missing folder', 'Diagram.rbbt'));
    const canvas = (await page.getByLabel('Drawing canvas', { exact: true }).boundingBox())!;
    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    await page.mouse.click(canvas.x + 265, canvas.y + 210);
    await page.keyboard.press('Control+s');
    await page.getByText(/^Could not save the drawing/).waitFor();
    await page.getByLabel('Unsaved changes', { exact: true }).waitFor();
    await page.locator('[data-kind="rectangle"]').waitFor();

    const target = path.join(userData, 'Retry.rbbt');
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, target);
    await page.keyboard.press('Control+s');
    await page.getByText('Saved Retry.rbbt', { exact: true }).waitFor();
    await page.getByLabel('Unsaved changes', { exact: true }).waitFor({ state: 'detached' });
    assert.equal((await decodeDrawing(await readFile(target), 'Retry.rbbt')).elements[0].kind, 'rectangle');
  } finally {
    await editor.close();
  }
});

test('Export previews selected artwork and writes a cropped PNG using the visible settings', async () => {
  const editor = await openEditor();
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

test('SVG export uses the scaled dimensions displayed in its preview', async () => {
  const editor = await openEditor();
  try {
    const { app, page, userData } = editor;
    const target = path.join(userData, 'scaled.svg');
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, target);
    const canvas = (await page.getByLabel('Drawing canvas', { exact: true }).boundingBox())!;
    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    await page.mouse.click(canvas.x + 265, canvas.y + 210);
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const preview = page.getByRole('dialog', { name: 'Export drawing' });
    await preview.getByLabel('Scale', { exact: true }).selectOption('2');
    await preview.getByText('244 × 156 px', { exact: true }).waitFor();
    await preview.getByRole('button', { name: 'SVG', exact: true }).click();
    await page.getByText('Exported scaled.svg', { exact: true }).waitFor();
    const svg = await readFile(target, 'utf8');
    assert.match(svg, /^<svg[^>]* width="244" height="156"/);
  } finally {
    await editor.close();
  }
});

test('editable PNG and SVG exports reopen with Unicode artwork and preserve painted pixels', async () => {
  const label = 'Olá 蛙';
  const editor = await openEditor({
    prepare: async userData => {
      const scene = emptyScene('sketch');
      const pen = makeElement('freedraw', scene.mode, { x: 370, y: 280, width: 100, height: 0 }, {
        points: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }], pressures: [1, 1, 1],
      });
      pen.style.strokeWidth = 20;
      const text = makeElement('text', scene.mode, { x: 375, y: 340, width: 110, height: 35 }, { text: label });
      scene.elements = [pen, text];
      await new DrawingStore(userData).saveDrawing(path.join(userData, 'Artwork.rbbt'), new TextEncoder().encode(encodeDrawing(scene, 'rbbt')));
    },
  });
  try {
    const { app, page, userData } = editor;
    const reopened = page.locator('[data-kind="text"]').getByText(label, { exact: true });
    await reopened.waitFor();
    for (const format of ['png', 'svg']) {
      const filename = 'Embedded.' + format;
      const target = path.join(userData, filename);
      await app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath });
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
      }, target);
      await page.getByRole('button', { name: 'Export', exact: true }).click();
      const preview = page.getByRole('dialog', { name: 'Export drawing' });
      await preview.getByRole('checkbox', { name: 'Embed editable scene in PNG and SVG' }).check();
      await preview.getByRole('button', { name: format.toUpperCase(), exact: true }).click();
      await page.getByText('Exported ' + filename, { exact: true }).waitFor();
      const contents = await readFile(target);
      if (format === 'png') {
        const painted = await page.evaluate(async data => {
          const image = await createImageBitmap(new Blob([Uint8Array.from(data)], { type: 'image/png' }));
          const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
          context.drawImage(image, 0, 0);
          return {
            edge: context.getImageData(50, 2, 1, 1).data[3],
            bottom: context.getImageData(50, 26, 1, 1).data[3],
            background: context.getImageData(50, 35, 1, 1).data[3],
          };
        }, [...contents]);
        assert.deepEqual(painted, { edge: 255, bottom: 255, background: 0 });
      }
      const decoded = await decodeDrawing(contents, filename);
      assert.equal(decoded.elements.find(element => element.kind === 'text')?.text, label);
      await page.getByRole('button', { name: 'File', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Open…', exact: true }).click();
      await page.getByText('Opened ' + filename, { exact: true }).waitFor();
      await reopened.waitFor();
      assert.equal(await page.getByLabel('Drawing mode', { exact: true }).inputValue(), 'sketch');
    }
  } finally {
    await editor.close();
  }
});

test('a line endpoint can be moved independently through its canvas context menu', async () => {
  const editor = await openEditor();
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
  const editor = await openEditor();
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
  const editor = await openEditor();
  try {
    const { page } = editor;
    await page.setViewportSize({ width: 820, height: 680 });
    const canvas = (await page.getByLabel('Drawing canvas', { exact: true }).boundingBox())!;
    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    await page.mouse.move(canvas.x + 245, canvas.y + 115);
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
