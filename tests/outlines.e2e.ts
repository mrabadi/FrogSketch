import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { _electron as electron } from 'playwright';

test('Sketch diamonds and rectangles retain four vertices, and ellipse outlines close without a seam', async () => {
  const profile = await mkdtemp(path.join(tmpdir(), 'frogsketch-outline-'));
  const app = await electron.launch({
    args: [process.env.FROGSKETCH_E2E_APP ?? '.'],
    env: { ...process.env, FROGSKETCH_USER_DATA: profile },
  });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(5000);
    const canvas = page.getByRole('application', { name: 'Drawing canvas' });
    const mode = page.getByLabel('Drawing mode', { exact: true });
    await mode.selectOption('sketch');

    async function draw(tool: string, x: number, y: number, width: number, height: number) {
      const surface = await canvas.boundingBox();
      assert.ok(surface);
      const startX = surface.x + x;
      const startY = surface.y + y;
      await page.getByRole('button', { name: tool, exact: true }).click();
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      await page.mouse.move(startX + width, startY + height, { steps: 6 });
      await page.mouse.up();
      const object = canvas.locator(`[data-kind="${tool.toLowerCase()}"]`).last();
      await object.waitFor();
      return object;
    }

    function checkCorners(paths: string[], expected: string[], kind: string) {
      const strokes = paths.join('').match(/M[^M]+/g) ?? [];
      assert.equal(strokes.length, 8, `Sketch ${kind} traces each edge twice`);
      const starts: string[] = [];
      const ends: string[] = [];
      for (const stroke of strokes) {
        const coordinates = stroke.match(/-?\d+(?:\.\d+)?/g) ?? [];
        assert.match(stroke, /C/, 'Each edge should bow smoothly between sharp vertices');
        starts.push(coordinates.slice(0, 2).join(','));
        ends.push(coordinates.slice(-2).join(','));
      }
      for (const anchor of expected) {
        assert.equal(starts.filter(point => point === anchor).length, 2, `Sketch ${kind} should start both traces at ${anchor}`);
        assert.equal(ends.filter(point => point === anchor).length, 2, `Sketch ${kind} should end both traces at ${anchor}`);
      }
    }

    const paths = (kind: string) => canvas.locator(`[data-kind="${kind}"] g[stroke] path`)
      .evaluateAll(items => items.map(item => item.getAttribute('d') ?? ''));

    await draw('Diamond', 255, 125, 160, 100);
    const diamondOutline = await paths('diamond');
    checkCorners(diamondOutline, ['80,0', '160,50', '80,100', '0,50'], 'diamond');

    await draw('Rectangle', 420, 155, 130, 70);
    checkCorners(await paths('rectangle'), ['0,0', '130,0', '130,70', '0,70'], 'rectangle');

    await draw('Ellipse', 265, 315, 160, 90);
    const ellipseOutline = await paths('ellipse');
    const ellipseStrokes = ellipseOutline.join('').match(/M[^M]+/g) ?? [];
    assert.equal(ellipseStrokes.length, 2);
    for (const outline of ellipseStrokes) {
      assert.doesNotMatch(outline, /L/, 'An ellipse should close on its curve without a straight seam');
      assert.ok((outline.match(/C/g) ?? []).length >= 8, 'The ellipse should stay rounded all the way around');
    }

    const diamond = canvas.locator('[data-kind=diamond]');
    const box = await diamond.boundingBox();
    assert.ok(box);
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.getByRole('button', { name: 'Convert', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Convert drawing style' });
    assert.equal(await dialog.getByLabel('Include').inputValue(), 'selection');
    await dialog.getByLabel('Convert to').selectOption('professional');
    await dialog.getByRole('button', { name: 'Convert', exact: true }).click();
    const solid = await diamond.locator('path').getAttribute('d');
    assert.equal(solid, 'M80 0L160 50 80 100 0 50Z');
    await page.keyboard.press('Control+z');
    assert.deepEqual(await paths('diamond'), diamondOutline, 'Undo restores the same pencil detail at every corner');
  } finally {
    await app.evaluate(({ app: desktop }) => desktop.exit(0)).catch(() => {});
    await app.close().catch(() => {});
    await rm(profile, { force: true, recursive: true });
  }
});
