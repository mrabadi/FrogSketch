import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { _electron as electron, type ElectronApplication, type Page } from 'playwright';
import type { Scene } from '../src/core/scene';

async function withEditor(run: (
  page: Page, app: ElectronApplication, profile: string,
) => Promise<void>): Promise<void> {
  const profile = await mkdtemp(path.join(tmpdir(), 'frogsketch-import-e2e-'));
  try {
    const app = await electron.launch({
      args: [`--user-data-dir=${profile}`, process.env.FROGSKETCH_E2E_APP ?? '.'],
      env: { ...process.env, FROGSKETCH_USER_DATA: profile },
      timeout: 12_000,
    });
    try {
      const page = await app.firstWindow();
      page.setDefaultTimeout(7_000);
      await page.waitForLoadState('domcontentloaded');
      await run(page, app, profile);
    } finally {
      await app.evaluate(({ app: desktop }) => desktop.exit(0)).catch(() => {});
      await app.close().catch(() => {});
    }
  } finally {
    await rm(profile, { force: true, recursive: true });
  }
}

async function command(page: Page, menu: string, commandName: string) {
  await page.getByRole('button', { name: menu, exact: true }).click();
  await page.getByRole('menuitem', { name: commandName, exact: true }).click();
}

async function insertMermaid(page: Page, source: string): Promise<void> {
  await command(page, 'Insert', 'Mermaid diagram…');
  const dialog = page.getByRole('dialog', { name: 'Insert Mermaid diagram', exact: true });
  await dialog.getByLabel('Mermaid source', { exact: true }).fill(source);
  await dialog.getByRole('button', { name: 'Insert diagram', exact: true }).click();
  const result = await Promise.race([
    dialog.waitFor({ state: 'hidden' }).then(() => ''),
    dialog.getByRole('alert').waitFor({ state: 'visible' })
      .then(() => dialog.getByRole('alert').innerText()),
  ]);
  assert.equal(result, '', result);
}

async function saveDrawing(page: Page, app: ElectronApplication, target: string): Promise<Scene> {
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, target);
  await command(page, 'File', 'Save');
  await page.getByText('Saved ' + path.basename(target), { exact: true }).waitFor();
  return JSON.parse(await readFile(target, 'utf8')).scene as Scene;
}

test('Insert Mermaid flowchart creates editable native shapes with bound labels and connectors', async () => {
  await withEditor(async (page, app, profile) => {
    await insertMermaid(page, 'flowchart LR\nA([Intake]) -->|Review| B{Ready?}');
    const start = page.locator('[data-kind="ellipse"]');
    const decision = page.locator('[data-kind="diamond"]');
    await start.waitFor();
    await decision.waitFor();
    const scene = await saveDrawing(page, app, path.join(profile, 'Flowchart.rbbt'));
    const first = scene.elements.find(element => element.kind === 'ellipse');
    const second = scene.elements.find(element => element.kind === 'diamond');
    const connector = scene.elements.find(element => element.kind === 'arrow');
    assert.ok(first && second && connector);
    assert.equal(connector.startBinding?.elementId, first.id);
    assert.equal(connector.endBinding?.elementId, second.id);
    assert.ok(scene.elements.some(element => element.text === 'Review' && element.containerId === connector.id));
    assert.deepEqual(scene.files, {});
  });
});

test('Insert Mermaid sequence diagram loads the bundled renderer and embeds its SVG', async () => {
  await withEditor(async (page, app, profile) => {
    const devtools = await page.context().newCDPSession(page);
    const scripts: string[] = [];
    devtools.on('Debugger.scriptParsed', event => scripts.push(event.url));
    await devtools.send('Debugger.enable');
    assert.ok(!scripts.some(name => /mermaid\.core-/.test(name)));
    await insertMermaid(page, 'sequenceDiagram\nparticipant Frog\nparticipant Owl\nFrog->>Owl: Review\nOwl-->>Frog: Approved');
    await page.locator('[data-kind="image"] image').waitFor();
    assert.ok(scripts.some(name => /mermaid\.core-/.test(name)), 'Mermaid core should load on first generic import');
    await devtools.detach();
    const scene = await saveDrawing(page, app, path.join(profile, 'Sequence.rbbt'));
    assert.equal(scene.elements.length, 1);
    const { kind, fileId } = scene.elements[0];
    assert.equal(kind, 'image');
    assert.ok(fileId);
    const file = scene.files[fileId];
    assert.equal(file.mimeType, 'image/svg+xml');
    const encoded = file.dataURL.match(/^data:image\/svg\+xml;base64,(.+)$/)?.[1];
    assert.ok(encoded);
    assert.match(Buffer.from(encoded, 'base64').toString('utf8'), /Approved/);
  });
});

test('Insert Chart from data creates grouped native bars, axes and editable labels', async () => {
  await withEditor(async (page, app, profile) => {
    await command(page, 'Insert', 'Chart from data…');
    const dialog = page.getByRole('dialog', { name: 'Chart from data', exact: true });
    const insert = dialog.getByRole('button', { name: 'Insert chart', exact: true });
    assert.equal(await insert.isDisabled(), true);
    await dialog.getByLabel('Spreadsheet cells', { exact: true }).fill('Month\tRevenue\nMay\t12\nJune\t18');
    await dialog.getByRole('combobox').selectOption('bar');
    await insert.click();
    await dialog.waitFor({ state: 'hidden' });
    const bars = page.locator('[data-kind="rectangle"]');
    await bars.last().waitFor();
    assert.equal(await bars.count(), 2);
    const scene = await saveDrawing(page, app, path.join(profile, 'Chart.rbbt'));
    assert.deepEqual(scene.files, {});
    assert.equal(scene.elements.filter(element => element.kind === 'line').length, 2);
    assert.deepEqual(scene.elements.filter(element => element.kind === 'text').map(element => element.text),
      ['Revenue', 'May', '12', 'June', '18']);
    const [group] = scene.elements[0].groupIds;
    assert.ok(group);
    assert.ok(scene.elements.every(element => element.groupIds.includes(group)));
    const before = await bars.first().boundingBox();
    assert.ok(before);
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.mouse.down();
    await page.mouse.move(before.x + before.width / 2 + 35, before.y + before.height / 2 - 15, { steps: 5 });
    await page.mouse.up();
    const after = await bars.first().boundingBox();
    assert.ok(after && after.x > before.x + 25, 'The inserted chart should move as editable native artwork');
  });
});
