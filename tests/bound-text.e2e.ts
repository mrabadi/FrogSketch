import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { _electron as electron, type ElectronApplication, type Page } from 'playwright';
import type { Scene } from '../src/core/scene';
import { emptyScene, makeElement } from '../src/core/scene';
import { decodeLibrary, encodeDrawing } from '../src/core/formats';
import { positionLabel } from '../src/renderer/editorText';

async function withEditor(run: (page: Page, app: ElectronApplication, profile: string) => Promise<void>) {
  const profile = await mkdtemp(path.join(tmpdir(), 'frogsketch-text-'));
  try {
    const app = await electron.launch({
      args: [`--user-data-dir=${profile}`, process.env.FROGSKETCH_E2E_APP ?? '.'],
      env: { ...process.env, FROGSKETCH_USER_DATA: profile },
      timeout: 12_000,
    });
    try {
      const page = await app.firstWindow();
      page.setDefaultTimeout(2_500);
      await page.waitForURL(url => url.pathname.endsWith('/renderer/index.html'), { waitUntil: 'domcontentloaded' });
      await run(page, app, profile);
    } finally {
      await app.evaluate(({ app: desktop }) => desktop.exit(0)).catch(() => {});
      await app.close().catch(() => {});
    }
  } finally {
    await rm(profile, { force: true, recursive: true });
  }
}

async function command(page: Page, menu: string, name: string) {
  await page.getByRole('button', { name: menu, exact: true }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

async function draw(page: Page, tool: string, first: [number, number], second: [number, number]) {
  const canvas = await page.getByRole('application', { name: 'Drawing canvas', exact: true }).boundingBox();
  assert.ok(canvas);
  await page.getByRole('button', { name: tool, exact: true }).click();
  await page.mouse.move(canvas.x + first[0], canvas.y + first[1]);
  await page.mouse.down();
  await page.mouse.move(canvas.x + second[0], canvas.y + second[1], { steps: 6 });
  await page.mouse.up();
  await page.getByRole('button', { name: 'Select', exact: true }).click();
}

async function save(page: Page, app: ElectronApplication, profile: string): Promise<Scene> {
  const target = path.join(profile, 'Labels.rbbt');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, target);
  await command(page, 'File', 'Save');
  await page.getByText('Saved Labels.rbbt', { exact: true }).waitFor();
  await page.getByLabel('Unsaved changes', { exact: true }).waitFor({ state: 'detached' });
  return JSON.parse(await readFile(target, 'utf8')).scene as Scene;
}

test('double-click attaches a single label, reopens it, and undoes the edit in one step', async () => {
  await withEditor(async (page, app, profile) => {
    await draw(page, 'Rectangle', [230, 150], [450, 295]);
    const box = page.locator('[data-kind="rectangle"]');
    const before = await box.boundingBox();
    assert.ok(before);
    const center = { x: before.x + before.width / 2, y: before.y + before.height / 2 };
    await page.mouse.dblclick(center.x, center.y);
    const editor = page.getByLabel('Edit canvas text', { exact: true });
    await editor.fill('Review');
    await editor.press('Control+Enter');
    await page.getByText('Review', { exact: true }).waitFor();
    await page.mouse.dblclick(center.x, center.y);
    assert.equal(await editor.inputValue(), 'Review');
    await editor.fill('Approve');
    await editor.press('Control+Enter');
    assert.equal(await page.locator('[data-kind="text"]').count(), 1);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await page.getByText('Review', { exact: true }).waitFor();
    assert.deepEqual(await box.boundingBox(), before);
    const scene = await save(page, app, profile);
    const [shape, label] = scene.elements;
    assert.equal(label.kind, 'text');
    assert.equal(label.text, 'Review');
    assert.equal(label.containerId, shape.id);
    assert.ok(Math.abs(label.x + label.width / 2 - shape.x - shape.width / 2) < 1);
    assert.ok(Math.abs(label.y + label.height / 2 - shape.y - shape.height / 2) < 1);
  });
});

test('a label wraps to a rotated shape while preserving authored text and its angle', async () => {
  await withEditor(async (page, app, profile) => {
    const scene = emptyScene('professional');
    const shape = makeElement('rectangle', scene.mode, { x: 260, y: 180, width: 140, height: 160 }, { angle: Math.PI / 6 });
    scene.elements = [shape];
    const filename = path.join(profile, 'Labels.rbbt');
    await writeFile(filename, encodeDrawing(scene, 'rbbt'));
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, filename);
    await command(page, 'File', 'Open…');
    const box = page.locator('[data-kind="rectangle"]');
    await box.waitFor();
    const bounds = await box.boundingBox();
    assert.ok(bounds);
    const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    await page.mouse.click(center.x, center.y);
    await page.keyboard.press('Enter');
    const editor = page.getByLabel('Edit canvas text', { exact: true });
    const authored = 'Check the drawing and record the result\nThen submit';
    await editor.fill(authored);
    await editor.press('Control+Enter');
    const saved = await save(page, app, profile);
    const label = saved.elements.find(element => element.kind === 'text');
    assert.ok(label);
    assert.equal(label.angle, shape.angle);
    assert.ok(label.width <= shape.width - 8, 'Wrapped label fits the container');
    assert.ok((label.text?.split('\n').length ?? 0) > authored.split('\n').length);
    assert.equal(Reflect.get(label, 'originalText'), authored);
    assert.equal(saved.elements[0].width, shape.width);
    assert.equal(saved.elements[0].height, shape.height);
    await page.mouse.dblclick(center.x, center.y);
    assert.equal(await editor.inputValue(), authored);
    await editor.fill('Unsubmitted change');
    await editor.press('Escape');
    assert.equal(await editor.count(), 0);
    assert.equal(await page.locator('[data-kind="text"]').count(), 1);
  });
});

test('resizing a labeled shape rewraps the same text through both resize entry points', async () => {
  await withEditor(async page => {
    await draw(page, 'Rectangle', [310, 160], [660, 340]);
    const shape = page.locator('[data-kind=rectangle] rect');
    const original = (await shape.boundingBox())!;
    await page.mouse.dblclick(original.x + original.width / 2, original.y + original.height / 2);
    const text = page.getByRole('textbox', { name: 'Edit canvas text', exact: true });
    const value = 'Deployment acceptance review';
    await text.fill(value);
    await text.press('Control+Enter');
    const label = page.locator('[data-kind=text] text');
    assert.equal(await label.locator('tspan').count(), 1);
    await page.getByText('Position and size', { exact: true }).click();
    const width = page.getByLabel('Width', { exact: true });
    await width.fill('140');
    await width.press('Enter');
    assert.ok(await label.locator('tspan').count() > 1);
    assert.ok((await label.boundingBox())!.width <= 140);
    await page.keyboard.press('Control+z');
    assert.equal(await label.locator('tspan').count(), 1);

    const handle = (await page.locator('[data-handle=se]').boundingBox())!;
    const start = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x - 210, start.y, { steps: 5 });
    await page.mouse.up();
    assert.ok(await label.locator('tspan').count() > 1);
    const box = (await shape.boundingBox())!;
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    assert.equal(await text.inputValue(), value);
  });
});

test('finding a wrapped label selects the result for editing even with a drawing tool active', async () => {
  await withEditor(async page => {
    await draw(page, 'Rectangle', [315, 155], [447, 321]);
    const canvas = page.getByRole('application', { name: 'Drawing canvas' });
    const shape = canvas.locator('[data-kind=rectangle] rect');
    const box = (await shape.boundingBox())!;
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    const text = page.getByRole('textbox', { name: 'Edit canvas text', exact: true });
    await text.fill('Deployment acceptance review');
    await text.press('Control+Enter');
    assert.ok(await canvas.locator('[data-kind=text] tspan').count() > 1);

    await page.getByRole('button', { name: 'Arrow', exact: true }).click();
    await page.keyboard.press('Control+f');
    const search = page.getByRole('complementary', { name: 'Search drawing', exact: true });
    await search.getByRole('searchbox', { name: 'Find text', exact: true }).fill('deployment acceptance');
    await search.getByRole('button', { name: 'Deployment acceptance review', exact: true }).click();
    assert.equal(await page.getByRole('button', { name: 'Select', exact: true }).getAttribute('aria-pressed'), 'true');
    assert.ok(await canvas.evaluate(node => document.activeElement === node));
    const before = (await shape.boundingBox())!;
    await page.keyboard.press('ArrowRight');
    assert.equal((await shape.boundingBox())!.x, before.x + 1);
  });
});

test('a labeled library item exports, imports, inserts an independent copy, and undoes', async () => {
  await withEditor(async (page, app, profile) => {
    await draw(page, 'Rectangle', [315, 165], [525, 310]);
    const canvas = page.getByRole('application', { name: 'Drawing canvas' });
    const box = (await canvas.locator('[data-kind=rectangle] rect').boundingBox())!;
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    const editor = page.getByRole('textbox', { name: 'Edit canvas text', exact: true });
    await editor.fill('Quality gate');
    await editor.press('Control+Enter');
    await page.getByRole('button', { name: 'Library', exact: true }).click();
    const library = page.getByRole('complementary', { name: 'Drawing library', exact: true });
    await library.getByRole('button', { name: 'Add selection', exact: true }).click();

    const filename = path.join(profile, 'Gates.excalidrawlib');
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, filename);
    await library.getByRole('button', { name: 'Export', exact: true }).click();
    await page.getByText('Exported Gates.excalidrawlib', { exact: true }).waitFor();
    const [[shape, label]] = decodeLibrary(new Uint8Array(await readFile(filename)));
    assert.equal(label.containerId, shape.id);
    assert.equal(label.text, 'Quality gate');
    await library.getByRole('button', { name: 'Remove item 1', exact: true }).click();
    await library.getByText('No saved items', { exact: true }).waitFor();
    const opening = page.waitForEvent('filechooser');
    await library.getByRole('button', { name: 'Import', exact: true }).click();
    await (await opening).setFiles(filename);
    await library.getByRole('button', { name: 'Quality gate', exact: true }).click();
    assert.equal(await canvas.locator('[data-kind=rectangle]').count(), 2);
    assert.equal(await canvas.locator('[data-kind=text]').count(), 2);
    const saved = await save(page, app, profile);
    const [first, original, copy, copiedLabel] = saved.elements;
    assert.notEqual(copy.id, first.id);
    assert.notEqual(copiedLabel.id, original.id);
    assert.equal(copiedLabel.containerId, copy.id);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    assert.equal(await canvas.locator('[data-kind=rectangle]').count(), 1);
    assert.equal(await canvas.locator('[data-kind=text]').count(), 1);
  });
});

test('an imported locked shape with an unlocked label offers Unlock immediately', async () => {
  await withEditor(async (page, app, profile) => {
    const scene = emptyScene();
    const shape = makeElement('rectangle', scene.mode, { x: 310, y: 140, width: 140, height: 100 }, { locked: true });
    const label = positionLabel(makeElement('text', scene.mode, { x: 0, y: 0, width: 60, height: 20 }, { text: 'Review' }), shape);
    scene.elements = [shape, label];
    const filename = path.join(profile, 'Locked.rbbt');
    await writeFile(filename, encodeDrawing(scene, 'rbbt'));
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, filename);
    await command(page, 'File', 'Open…');
    const rectangle = page.locator('[data-kind=rectangle] rect');
    await rectangle.waitFor();
    const box = (await rectangle.boundingBox())!;
    await page.mouse.click(box.x + 20, box.y + 20, { button: 'right' });
    const menu = page.getByRole('menu', { name: 'Canvas commands', exact: true });
    await menu.getByRole('menuitem', { name: 'Edit selection', exact: true }).click();
    await menu.getByRole('menuitem', { name: 'Unlock', exact: true }).click();
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    assert.equal(await page.getByRole('textbox', { name: 'Edit canvas text', exact: true }).inputValue(), 'Review');
  });
});

test('bound top and bottom alignment follow the rotated container', () => {
  const shape = makeElement('rectangle', 'professional', { x: 40, y: 60, width: 120, height: 100 }, { angle: Math.PI / 2 });
  const label = makeElement('text', 'professional', { x: 0, y: 0, width: 80, height: 20 });
  const top = positionLabel({ ...label, verticalAlign: 'top' }, shape);
  const bottom = positionLabel({ ...label, verticalAlign: 'bottom' }, shape);
  assert.equal(top.angle, Math.PI / 2);
  assert.ok(top.x > bottom.x + 40, 'Top and bottom labels must move along the rotated vertical axis.');
  assert.ok(Math.abs(top.y - bottom.y) < 1);
});

test('arrow label editing keeps point editing, respects locks, and leaves blank-canvas text standalone', async () => {
  await withEditor(async (page, app, profile) => {
    await draw(page, 'Arrow', [230, 190], [480, 190]);
    const arrow = page.locator('[data-kind="arrow"]');
    const bounds = await arrow.boundingBox();
    assert.ok(bounds);
    const point = { x: bounds.x + bounds.width / 4, y: bounds.y + bounds.height / 2 };
    const editor = page.getByLabel('Edit canvas text', { exact: true });
    await page.mouse.dblclick(point.x, point.y);
    await editor.fill('Publish');
    await editor.press('Control+Enter');
    await page.getByText('Publish', { exact: true }).waitFor();

    await page.keyboard.down('Control');
    try {
      await page.mouse.dblclick(point.x, point.y);
    } finally {
      await page.keyboard.up('Control');
    }
    await page.locator('[data-point-index="0"]').waitFor();
    assert.equal(await editor.count(), 0);
    await page.keyboard.press('Escape');

    await page.mouse.click(point.x, point.y, { button: 'right' });
    await page.getByRole('menuitem', { name: 'Edit selection', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Lock', exact: true }).click();
    await page.mouse.dblclick(point.x, point.y);
    assert.equal(await editor.count(), 0);

    const canvas = await page.getByRole('application', { name: 'Drawing canvas', exact: true }).boundingBox();
    assert.ok(canvas);
    await page.mouse.dblclick(canvas.x + 540, canvas.y + 320);
    await editor.fill('Standalone');
    await editor.press('Control+Enter');
    const standalone = page.getByText('Standalone', { exact: true });
    const standaloneBounds = await standalone.boundingBox();
    assert.ok(standaloneBounds);
    await page.mouse.dblclick(standaloneBounds.x + standaloneBounds.width / 2, standaloneBounds.y + standaloneBounds.height / 2);
    assert.equal(await editor.inputValue(), 'Standalone');
    await editor.press('Escape');

    const scene = await save(page, app, profile);
    const parent = scene.elements.find(element => element.kind === 'arrow');
    assert.ok(parent?.locked);
    assert.equal(scene.elements.find(element => element.text === 'Publish')?.containerId, parent.id);
    assert.equal(scene.elements.find(element => element.text === 'Standalone')?.containerId, undefined);
  });
});

test('editing text styles keeps the draft open and commits a style-only edit on canvas blur', async () => {
  await withEditor(async (page, app, profile) => {
    const canvas = await page.getByRole('application', { name: 'Drawing canvas', exact: true }).boundingBox();
    assert.ok(canvas);
    const point = { x: canvas.x + 450, y: canvas.y + 230 };
    await page.mouse.dblclick(point.x, point.y);
    const editor = page.getByLabel('Edit canvas text', { exact: true });
    await editor.fill('Style me');
    await editor.press('Control+Enter');
    await page.mouse.dblclick(point.x + 15, point.y + 10);
    assert.equal(await editor.inputValue(), 'Style me');

    const fontSizes = page.getByRole('group', { name: 'Font size', exact: true });
    assert.equal(await fontSizes.getByRole('button', { name: 'Medium', exact: true }).getAttribute('aria-pressed'), 'true');
    await fontSizes.getByText('Custom size', { exact: true }).click();
    const fontSize = fontSizes.getByRole('spinbutton', { name: 'Exact size', exact: true });
    await fontSize.click();
    assert.equal(await editor.inputValue(), 'Style me', 'Focusing a text style control must not submit the draft.');
    await fontSize.fill('32');
    await fontSize.press('Tab');
    assert.equal(await editor.inputValue(), 'Style me');
    await fontSize.fill('34');
    await page.mouse.click(point.x + 300, point.y + 160);
    await editor.waitFor({ state: 'detached' });
    const saved = await save(page, app, profile);
    assert.equal(saved.elements.length, 1);
    assert.equal(saved.elements[0].text, 'Style me');
    assert.equal(saved.elements[0].style.fontSize, 34);
  });
});

test('shape labels edit as bare text in the outline color and preserve an existing custom color', async () => {
  await withEditor(async (page, app, profile) => {
    const scene = emptyScene('professional');
    const first = makeElement('rectangle', scene.mode, { x: 275, y: 190, width: 170, height: 125 });
    const second = makeElement('ellipse', scene.mode, { x: 500, y: 190, width: 160, height: 125 });
    first.style.stroke = '#427f54';
    first.style.fill = '#e3eeb0';
    second.style.stroke = '#c37517';
    const custom = makeElement('text', scene.mode, { x: 540, y: 240, width: 80, height: 25 }, {
      text: 'Custom', containerId: second.id,
    });
    custom.style.stroke = '#7245a7';
    scene.elements = [first, second, custom];
    const filename = path.join(profile, 'Labels.rbbt');
    await writeFile(filename, encodeDrawing(scene, 'rbbt'));
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, filename);
    await command(page, 'File', 'Open…');

    const edit = async (id: string) => {
      const target = page.locator('[data-element-id="' + id + '"]');
      await target.waitFor();
      const bounds = await target.boundingBox();
      assert.ok(bounds);
      await page.mouse.dblclick(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      return page.getByLabel('Edit canvas text', { exact: true });
    };
    const editor = await edit(first.id);
    const appearance = await editor.evaluate(element => {
      const style = getComputedStyle(element);
      return {
        background: style.backgroundColor, border: style.borderTopWidth, outline: style.outlineStyle,
        shadow: style.boxShadow, resize: style.resize, padding: style.padding,
        ink: style.color, caret: style.caretColor,
      };
    });
    assert.deepEqual(appearance, {
      background: 'rgba(0, 0, 0, 0)', border: '0px', outline: 'none',
      shadow: 'none', resize: 'none', padding: '0px', ink: 'rgb(66, 127, 84)', caret: 'rgb(66, 127, 84)',
    });
    await editor.fill('Inherited');
    await editor.press('Control+Enter');

    await edit(second.id);
    assert.equal(await editor.inputValue(), 'Custom');
    assert.equal(await editor.evaluate(element => getComputedStyle(element).color), 'rgb(114, 69, 167)');
    await editor.fill('Still custom');
    await editor.press('Control+Enter');
    const saved = await save(page, app, profile);
    assert.equal(saved.elements.find(element => element.containerId === first.id)?.style.stroke, '#427f54');
    const inherited = saved.elements.find(element => element.containerId === first.id);
    assert.ok(inherited);
    assert.equal(inherited.textFollowsStroke, true);
    assert.equal(saved.elements.find(element => element.containerId === second.id)?.style.stroke, '#7245a7');
    assert.equal(saved.elements.find(element => element.id === first.id)?.style.fill, '#e3eeb0');

    await edit(first.id);
    const properties = page.getByRole('complementary', { name: 'Properties', exact: true });
    await properties.getByRole('button', { name: 'Stroke', exact: true }).click();
    const picker = page.getByRole('dialog', { name: 'Stroke colors', exact: true });
    const hex = picker.getByRole('textbox', { name: 'Hex code', exact: true });
    await hex.fill('365eaa');
    await hex.press('Enter');
    await editor.press('Control+Enter');
    const updated = (await save(page, app, profile)).elements.find(element => element.id === inherited.id);
    assert.ok(updated);
    assert.equal(updated.style.stroke, '#365eaa');
    assert.equal(updated.textFollowsStroke, false);
  });
});

test('named font sizes and the exact custom size are available on an open bound label', async () => {
  await withEditor(async (page, app, profile) => {
    const scene = emptyScene();
    const box = makeElement('rectangle', scene.mode, { x: 280, y: 160, width: 230, height: 110 });
    const label = makeElement('text', scene.mode, { x: 340, y: 199, width: 110, height: 30 }, {
      text: 'Font sample', containerId: box.id,
    });
    label.style.fontSize = 22.75;
    scene.elements = [box, label];
    const filename = path.join(profile, 'Labels.rbbt');
    await writeFile(filename, encodeDrawing(scene, 'rbbt'));
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, filename);
    await command(page, 'File', 'Open…');
    const shape = page.locator('[data-element-id="' + box.id + '"]');
    await shape.waitFor();
    const bounds = await shape.boundingBox();
    assert.ok(bounds);
    await page.mouse.dblclick(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    const editor = page.getByLabel('Edit canvas text', { exact: true });
    assert.equal(await editor.inputValue(), 'Font sample');

    const properties = page.getByRole('complementary', { name: 'Properties', exact: true });
    const group = properties.getByRole('group', { name: 'Font size', exact: true });
    await group.waitFor();
    const choices = [['Small', 16], ['Medium', 20], ['Large', 28], ['Very large', 36]] as const;
    assert.deepEqual(await group.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label'))),
      choices.map(([name]) => name));
    assert.equal(await group.locator('[aria-pressed=true]').count(), 0);
    await group.getByText('Custom size', { exact: true }).click();
    const exact = group.getByRole('spinbutton', { name: 'Exact size', exact: true });
    assert.equal(await exact.inputValue(), '22.75');
    await exact.focus();
    await exact.press('Tab');
    assert.equal(await editor.evaluate(element => getComputedStyle(element).fontSize), '22.75px');

    for (const [name, size] of choices) {
      const button = group.getByRole('button', { name, exact: true });
      await button.click();
      assert.equal(await button.getAttribute('aria-pressed'), 'true');
      assert.equal(await editor.evaluate(element => getComputedStyle(element).fontSize), size + 'px');
      assert.equal(await editor.inputValue(), 'Font sample');
    }
    await exact.fill('31.125');
    await exact.press('Tab');
    assert.equal(await group.locator('[aria-pressed=true]').count(), 0);
    await editor.press('Control+Enter');
    const saved = await save(page, app, profile);
    assert.equal(saved.elements.find(item => item.id === label.id)?.style.fontSize, 31.125);
    assert.equal(saved.elements.find(item => item.id === label.id)?.containerId, box.id);
  });
});
