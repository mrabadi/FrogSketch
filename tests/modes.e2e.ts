import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import type { Page } from 'playwright';
import { encodeDrawing } from '../src/core/formats';
import { emptyScene, makeElement } from '../src/core/scene';
import { DrawingStore } from '../src/desktop/files';
import { openEditor } from './fixtures/editor';

async function useEditor(run: (page: Page) => Promise<void>, options?: Parameters<typeof openEditor>[0]) {
  const editor = await openEditor({ timeout: 2500, ...options });
  try {
    await run(editor.page);
  } finally {
    await editor.close();
  }
}

const mode = (page: Page) => page.getByLabel('Drawing mode', { exact: true });

async function newCanvas(page: Page) {
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New Canvas', exact: true }).click();
  await page.getByText('New canvas', { exact: true }).waitFor();
}

test('a fresh drawing at launch starts Professional despite an old global Sketch preference', () =>
  useEditor(async page => {
    await page.evaluate(() => localStorage.setItem('frogsketch.mode', 'sketch'));
    await page.reload({ waitUntil: 'load' });
    assert.equal(await page.evaluate(() => localStorage.getItem('frogsketch.mode')), 'sketch');
    assert.equal(await mode(page).inputValue(), 'professional');
  }));

test('File New Canvas starts Professional even from a Sketch drawing', () =>
  useEditor(async page => {
    await mode(page).selectOption('sketch');
    assert.equal(await mode(page).inputValue(), 'sketch');
    await newCanvas(page);
    assert.equal(await mode(page).inputValue(), 'professional');
  }));

test('recovered and reopened Sketch drawings keep their recorded mode', async () => {
  const name = 'Recorded Sketch.rbbt';
  const scene = emptyScene('sketch');
  scene.elements = [makeElement('rectangle', 'sketch', { x: 330, y: 240, width: 120, height: 80 })];
  const data = new TextEncoder().encode(encodeDrawing(scene, 'rbbt'));
  await useEditor(async page => {
    await page.locator('[data-kind="rectangle"]').waitFor();
    assert.equal(await mode(page).inputValue(), 'sketch');
    await mode(page).selectOption('professional');
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Open Recent', exact: true }).click();
    await page.getByRole('menuitem', { name, exact: true }).click();
    await page.getByText('Opened ' + name, { exact: true }).waitFor();
    assert.equal(await mode(page).inputValue(), 'sketch');
    assert.equal(await page.locator('[data-kind="rectangle"]').count(), 1);
  }, {
    prepare: async profile => {
      const store = new DrawingStore(profile);
      await store.saveDrawing(path.join(profile, name), data);
      await store.saveRecovery({ data, dirty: false });
    },
  });
});

test('startup treats only a clean untitled default-background empty checkpoint as a new drawing', async () => {
  const cases = [
    { dirty: false, background: '#ffffff', expected: 'professional' },
    { dirty: true, background: '#ffffff', expected: 'sketch' },
    { dirty: false, background: '#f9e5d6', expected: 'sketch' },
    { dirty: false, background: '#ffffff', expected: 'sketch', name: 'Blank Sketch.rbbt' },
  ];
  for (const fixture of cases) {
    const scene = { ...emptyScene('sketch'), background: fixture.background };
    await useEditor(async page => {
      if (fixture.name) await page.getByText(fixture.name, { exact: true }).waitFor();
      else {
        await page.waitForFunction(async sceneId => {
          const saved = await window.frogSketch!.loadRecovery();
          if (!saved) return false;
          const json = new TextDecoder().decode(saved.data);
          return !json.endsWith('\n') && JSON.parse(json).scene.id === sceneId;
        }, scene.id);
      }
      assert.equal(await mode(page).inputValue(), fixture.expected);
    }, {
      prepare: async profile => {
        const store = new DrawingStore(profile);
        const data = new TextEncoder().encode(encodeDrawing(scene, 'rbbt') + '\n');
        if (fixture.name) await store.saveDrawing(path.join(profile, fixture.name), data);
        await store.saveRecovery({ data, dirty: fixture.dirty });
      },
    });
  }
});
