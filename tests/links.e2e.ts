import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { _electron as electron } from 'playwright';
import type { Locator, Page } from 'playwright';

async function shapeMenu(page: Page, shape: Locator) {
  const box = await shape.boundingBox();
  assert.ok(box);
  await page.mouse.click(box.x + 1, box.y + box.height / 2, { button: 'right' });
  return page.getByRole('menu', { name: 'Canvas commands', exact: true });
}

async function setLink(page: Page, shape: Locator, value: string) {
  const menu = await shapeMenu(page, shape);
  await menu.getByRole('menuitem', { name: 'Edit selection', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Edit link', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Element link', exact: true });
  await editor.getByLabel('Link address', { exact: true }).fill(value);
  await editor.getByRole('button', { name: 'Apply link', exact: true }).click();
  await editor.waitFor({ state: 'hidden' });
}

test('opening drawing links follows internal destinations and launches only approved web URLs', async () => {
  const profile = await mkdtemp(path.join(tmpdir(), 'frogsketch-link-'));
  const app = await electron.launch({
    args: [process.env.FROGSKETCH_E2E_APP ?? '.'],
    env: { ...process.env, FROGSKETCH_USER_DATA: profile },
  });
  try {
    await app.evaluate(({ shell }) => {
      shell.openExternal = async (url) => { Reflect.set(globalThis, 'frogSketchLinkTestUrl', url); };
    });
    const page = await app.firstWindow();
    page.setDefaultTimeout(3000);
    await page.waitForURL(url => url.pathname.endsWith('/renderer/index.html'), { waitUntil: 'domcontentloaded' });
    const canvas = page.getByRole('application', { name: 'Drawing canvas', exact: true });
    const surface = await canvas.boundingBox();
    assert.ok(surface);
    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    await page.mouse.click(surface.x + 365, surface.y + 185);
    await page.getByRole('button', { name: 'Ellipse', exact: true }).click();
    await page.mouse.click(surface.x + 665, surface.y + 325);
    const origin = canvas.locator('[data-kind="rectangle"]');
    const target = canvas.locator('[data-kind="ellipse"]');
    await origin.waitFor();
    await target.waitFor();

    const url = 'https://example.test/drawing?q=review#outline';
    await setLink(page, origin, url);
    assert.equal(await app.evaluate(() => Reflect.get(globalThis, 'frogSketchLinkTestUrl')), undefined);
    await (await shapeMenu(page, origin)).getByRole('menuitem', { name: 'Open link', exact: true }).click();
    assert.equal(await app.evaluate(() => Reflect.get(globalThis, 'frogSketchLinkTestUrl')), url);
    await assert.rejects(() => page.evaluate(() => Reflect.get(window.frogSketch!, 'openLink')('file:///example.txt')), /HTTP and HTTPS/);

    const destination = await target.getAttribute('data-element-id');
    assert.ok(destination);
    await setLink(page, origin, '#element=' + encodeURIComponent(destination));
    await (await shapeMenu(page, origin)).getByRole('menuitem', { name: 'Open link', exact: true }).click();
    const moved = await target.boundingBox();
    assert.ok(moved);
    assert.ok(Math.abs(moved.x + moved.width / 2 - surface.x - surface.width / 2) <= 2);
    assert.ok(Math.abs(moved.y + moved.height / 2 - surface.y - surface.height / 2) <= 2);
    assert.equal(await app.evaluate(() => Reflect.get(globalThis, 'frogSketchLinkTestUrl')), url);
  } finally {
    await app.evaluate(({ app: desktop }) => desktop.exit(0)).catch(() => {});
    await app.close().catch(() => {});
    await rm(profile, { recursive: true, force: true });
  }
});
