import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { _electron as electron, type Page } from 'playwright';

async function withEditor(run: (page: Page) => Promise<void>) {
  const profile = await mkdtemp(path.join(tmpdir(), 'frogsketch-spacing-'));
  const app = await electron.launch({
    args: [process.env.FROGSKETCH_E2E_APP ?? '.'],
    env: { ...process.env, FROGSKETCH_USER_DATA: profile },
  });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(2500);
    await page.waitForURL(url => url.pathname.endsWith('/renderer/index.html'), { waitUntil: 'domcontentloaded' });
    await run(page);
  } finally {
    await app.evaluate(({ app: desktop }) => desktop.exit(0)).catch(() => {});
    await app.close().catch(() => {});
    await rm(profile, { recursive: true, force: true });
  }
}

async function rectangle(page: Page, x: number, y: number, width: number, height: number) {
  const surface = await page.getByRole('application', { name: 'Drawing canvas', exact: true }).boundingBox();
  assert.ok(surface);
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await page.mouse.move(surface.x + x, surface.y + y);
  await page.mouse.down();
  await page.mouse.move(surface.x + x + width, surface.y + y + height, { steps: 6 });
  await page.mouse.up();
}

test('Align exposes exact horizontal and vertical gaps and keeps equal-distribution shortcuts', () => withEditor(async (page) => {
  const canvas = page.getByRole('application', { name: 'Drawing canvas', exact: true });
  await rectangle(page, 340, 130, 80, 60);
  await rectangle(page, 530, 240, 100, 50);
  await page.keyboard.press('Control+a');
  const arrange = page.getByRole('group', { name: 'Align', exact: true });
  const horizontal = arrange.getByRole('spinbutton', { name: 'Horizontal gap (px)', exact: true });
  const vertical = arrange.getByRole('spinbutton', { name: 'Vertical gap (px)', exact: true });
  assert.equal(await horizontal.inputValue(), '110');
  assert.equal(await vertical.inputValue(), '50');

  await horizontal.fill('24');
  await horizontal.press('Enter');
  await vertical.fill('18');
  await vertical.press('Enter');
  await page.waitForFunction(async () => {
    const current = await window.frogSketch!.loadRecovery();
    if (!current) return false;
    const { elements } = JSON.parse(new TextDecoder().decode(current.data)).scene;
    if (elements.length !== 2) return false;
    const [first, second] = elements;
    return second.x - (first.x + first.width) === 24 && second.y - (first.y + first.height) === 18;
  });

  await rectangle(page, 795, 420, 100, 70);
  await page.keyboard.press('Control+a');
  await canvas.focus();
  await page.keyboard.press('Alt+h');
  await page.keyboard.press('Alt+v');
  await page.waitForFunction(async () => {
    const current = await window.frogSketch!.loadRecovery();
    if (!current) return false;
    const { elements } = JSON.parse(new TextDecoder().decode(current.data)).scene;
    if (elements.length !== 3) return false;
    const [a, b, c] = elements;
    return Math.abs((b.x - a.x - a.width) - (c.x - b.x - b.width)) < 0.1 &&
      Math.abs((b.y - a.y - a.height) - (c.y - b.y - b.height)) < 0.1;
  });
  assert.equal(await arrange.getByRole('button', { name: 'Distribute horizontally', exact: true }).isEnabled(), true);
  assert.equal(await arrange.getByRole('button', { name: 'Distribute vertically', exact: true }).isEnabled(), true);
}));

test('dragging near equal gaps shows matching snap guides in both directions', () => withEditor(async (page) => {
  const canvas = page.getByRole('application', { name: 'Drawing canvas', exact: true });
  const surface = await canvas.boundingBox();
  assert.ok(surface);
  await rectangle(page, 400, 200, 60, 50);
  await rectangle(page, 640, 200, 60, 50);
  await rectangle(page, 950, 365, 60, 50);
  await page.getByRole('button', { name: 'View', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Snap to objects', exact: true }).click();
  await page.mouse.move(surface.x + 951, surface.y + 380);
  await page.mouse.down();
  await page.mouse.move(surface.x + 518, surface.y + 215, { steps: 8 });
  await canvas.locator('[data-gap-guide="x"]').first().waitFor();
  assert.equal(await canvas.locator('[data-gap-guide="x"]').count(), 2);
  await page.mouse.up();
  assert.equal(await canvas.locator('[data-gap-guide]').count(), 0);

  await rectangle(page, 400, 430, 60, 50);
  await rectangle(page, 950, 630, 60, 50);
  await page.mouse.move(surface.x + 951, surface.y + 645);
  await page.mouse.down();
  await page.mouse.move(surface.x + 403, surface.y + 672, { steps: 8 });
  await canvas.locator('[data-gap-guide="y"]').first().waitFor();
  assert.equal(await canvas.locator('[data-gap-guide="y"]').count(), 2);
  await page.mouse.up();
  assert.equal(await canvas.locator('[data-gap-guide]').count(), 0);
  await page.waitForFunction(async () => {
    const current = await window.frogSketch!.loadRecovery();
    if (!current) return false;
    const { elements } = JSON.parse(new TextDecoder().decode(current.data)).scene;
    return elements.length === 5 && elements[2].x === 520 && elements[4].y === 660;
  });
}));
