import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { _electron as electron, type Locator, type Page } from 'playwright';

async function withCanvas(run: (page: Page, canvas: Locator) => Promise<void>) {
  const profile = await mkdtemp(path.join(tmpdir(), 'frogsketch-canvas-audit-'));
  const app = await electron.launch({
    args: [process.env.FROGSKETCH_E2E_APP ?? '.'],
    env: { ...process.env, FROGSKETCH_USER_DATA: profile },
  });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(2500);
    await page.waitForURL(url => url.pathname.endsWith('/renderer/index.html'), { waitUntil: 'domcontentloaded' });
    await page.setViewportSize({ width: 1080, height: 800 });
    const canvas = page.getByRole('application', { name: 'Drawing canvas' });
    await run(page, canvas);
  } finally {
    await app.evaluate(({ app: desktop }) => desktop.exit(0)).catch(() => {});
    await app.close().catch(() => {});
    await rm(profile, { recursive: true, force: true });
  }
}

async function drag(page: Page, x: number, y: number, endX: number, endY: number, steps = 8) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(endX, endY, { steps });
  await page.mouse.up();
}

test('the marquee selects a fully enclosed rotated rectangle and nudging that selection is undoable', () =>
  withCanvas(async (page, canvas) => {
    const { x, y } = (await canvas.boundingBox())!;
    const rectangleTool = page.getByRole('button', { name: 'Rectangle', exact: true });
    const shape = canvas.locator('[data-kind=rectangle] rect').first();
    const handle = canvas.locator('[data-handle=rotation]');
    await rectangleTool.click();
    await page.getByRole('group', { name: 'Stroke width', exact: true }).waitFor();
    await drag(page, x + 340, y + 205, x + 540, y + 265);
    const rotation = (await handle.boundingBox())!;
    await drag(page, rotation.x + rotation.width / 2, rotation.y + rotation.height / 2, x + 620, y + 235);
    const rotatedRectangle = (await shape.boundingBox())!;
    assert.ok(rotatedRectangle.height > 190 && rotatedRectangle.width < 70);

    await page.mouse.click(x + 760, y + 380);
    assert.equal(await handle.count(), 0);
    await drag(page, rotatedRectangle.x - 9, rotatedRectangle.y - 9,
      rotatedRectangle.x + rotatedRectangle.width + 9, rotatedRectangle.y + rotatedRectangle.height + 9);
    assert.equal(await handle.count(), 1, 'The marquee contains every visible edge of the rotated rectangle');

    await page.keyboard.press('ArrowRight');
    assert.ok((await shape.boundingBox())!.x > rotatedRectangle.x, 'The marquee selection receives keyboard movement');
    await page.keyboard.press('Control+z');
    assert.deepEqual(await shape.boundingBox(), rotatedRectangle);
  }));

test('an eraser stroke removes shapes crossed between pointer events in a single undo step', () =>
  withCanvas(async (page, canvas) => {
    const { x, y } = (await canvas.boundingBox())!;
    const rectangleTool = page.getByRole('button', { name: 'Rectangle', exact: true });
    for (const [left, top] of [[350, 280], [515, 280], [430, 370]]) {
      await rectangleTool.click();
      await page.getByRole('group', { name: 'Stroke width', exact: true }).waitFor();
      await drag(page, x + left, y + top, x + left + 40, y + top + 40);
    }
    const shapes = canvas.locator('[data-kind=rectangle]');
    const [first, second, third] = await shapes.evaluateAll(elements => elements.map(element => element.getAttribute('data-element-id')));
    assert.ok(first && second && third);

    await page.getByRole('button', { name: 'Eraser', exact: true }).click();
    await drag(page, x + 300, y + 300, x + 665, y + 300, 1);
    assert.deepEqual(await shapes.evaluateAll(elements => elements.map(element => element.getAttribute('data-element-id'))), [third]);

    await page.keyboard.press('Control+z');
    assert.deepEqual(await shapes.evaluateAll(elements => elements.map(element => element.getAttribute('data-element-id'))), [first, second, third]);
  }));

test('Ctrl-click isolates a grouped shape for dragging and nudging without ungrouping it', () =>
  withCanvas(async (page, canvas) => {
    const { x, y } = (await canvas.boundingBox())!;
    for (const [tool, left] of [['Rectangle', 340], ['Ellipse', 610]] as const) {
      await page.getByRole('button', { name: tool, exact: true }).click();
      await page.getByRole('group', { name: 'Stroke width', exact: true }).waitFor();
      await drag(page, x + left, y + 230, x + left + 100, y + 310);
    }
    const rectangle = canvas.locator('[data-kind=rectangle]').first();
    const ellipse = canvas.locator('[data-kind=ellipse]').first();
    const left = (await rectangle.boundingBox())!;
    const right = (await ellipse.boundingBox())!;

    await page.keyboard.press('Control+a');
    await page.keyboard.press('Control+g');
    await page.mouse.click(x + 825, y + 430);
    await page.mouse.click(x + 390, y + 270);
    await page.keyboard.press('ArrowRight');
    assert.equal((await rectangle.boundingBox())!.x, left.x + 1);
    assert.equal((await ellipse.boundingBox())!.x, right.x + 1, 'A normal click selects the group');
    await page.keyboard.press('Control+z');

    await page.keyboard.down('Control');
    await page.mouse.click(x + 660, y + 270);
    await page.keyboard.up('Control');
    await page.keyboard.press('Shift+ArrowRight');
    assert.equal((await ellipse.boundingBox())!.x, right.x + 10);
    assert.equal((await rectangle.boundingBox())!.x, left.x, 'A shortcut scoped to one group member leaves its sibling in place');
    await drag(page, x + 670, y + 270, x + 670, y + 310);
    assert.equal((await ellipse.boundingBox())!.y, right.y + 40);
    assert.deepEqual(await rectangle.boundingBox(), left);
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    assert.deepEqual(await ellipse.boundingBox(), right);

    await page.mouse.click(x + 825, y + 430);
    await page.mouse.click(x + 390, y + 270);
    await page.keyboard.press('ArrowDown');
    assert.equal((await rectangle.boundingBox())!.y, left.y + 1);
    assert.equal((await ellipse.boundingBox())!.y, right.y + 1, 'Group membership survived independent editing');
  }));
