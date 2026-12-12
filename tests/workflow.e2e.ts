import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { _electron as electron, type Page } from 'playwright';

async function withEditor(run: (page: Page) => Promise<void>) {
  const profile = await mkdtemp(path.join(tmpdir(), 'frogsketch-workflow-'));
  const app = await electron.launch({
    args: [process.env.FROGSKETCH_E2E_APP ?? '.'],
    env: { ...process.env, FROGSKETCH_USER_DATA: profile },
  });
  try {
    const page = await app.firstWindow();
    await page.waitForURL(url => url.pathname.endsWith('/renderer/index.html'), { waitUntil: 'domcontentloaded' });
    page.setDefaultTimeout(4000);
    await page.getByRole('application', { name: 'Drawing canvas' }).waitFor();
    await run(page);
  } finally {
    await app.evaluate(({ app: desktop }) => desktop.exit(0)).catch(() => {});
    await app.close().catch(() => {});
    await rm(profile, { force: true, recursive: true });
  }
}

test('menu labels share a left edge regardless of checkmarks, shortcuts, and submenu indicators', () => withEditor(async (page) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('menu', { name: 'Settings', exact: true });
  const positions = await settings.locator('.menu-row > button > span:not([aria-hidden])').evaluateAll(nodes =>
    nodes.map((node) => ({ label: node.textContent, left: node.getBoundingClientRect().left })));
  assert.ok(positions.length >= 4);
  const first = positions[0].left;
  for (const row of positions) {
    assert.ok(Math.abs(row.left - first) < 1,
      `${row.label} begins at ${row.left}, while ${positions[0].label} begins at ${first}`);
  }

  await page.getByRole('button', { name: 'File', exact: true }).click();
  const file = page.getByRole('menu', { name: 'File', exact: true });
  const rows = await file.locator('.menu-row > button').evaluateAll(buttons =>
    buttons.map((button) => ({
      label: button.querySelector('span:not([aria-hidden])')?.getBoundingClientRect().left,
      shortcut: button.querySelector('kbd')?.getBoundingClientRect().right,
    })));
  assert.ok(rows.every(row => row.label === rows[0].label));
  const shortcuts = rows.flatMap(row => row.shortcut === undefined ? [] : [row.shortcut]);
  assert.ok(shortcuts.length >= 2 && shortcuts.every(right => Math.abs(right - shortcuts[0]) < 1));
}));

async function drag(page: Page, x: number, y: number, dx: number, dy: number) {
  const surface = await page.getByRole('application', { name: 'Drawing canvas' }).boundingBox();
  assert.ok(surface);
  await page.mouse.move(surface.x + x, surface.y + y);
  await page.mouse.down();
  await page.mouse.move(surface.x + x + dx, surface.y + y + dy, { steps: 5 });
  await page.mouse.up();
}

async function selectionCommand(page: Page, name: string) {
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Edit selection', exact: true }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

test('pasting a shape style preserves custom bound text and includes rounded edges', () => withEditor(async page => {
  const canvas = page.getByRole('application', { name: 'Drawing canvas' });
  const properties = page.getByRole('complementary', { name: 'Properties', exact: true });
  const rectangle = page.getByRole('button', { name: 'Rectangle', exact: true });
  const area = (await canvas.boundingBox())!;
  await rectangle.click();
  await properties.getByRole('group', { name: 'Stroke width', exact: true }).waitFor();
  await drag(page, 305, 155, 170, 90);
  await rectangle.click();
  await drag(page, 540, 280, 175, 110);

  await page.mouse.dblclick(area.x + 625, area.y + 315);
  const editor = page.getByRole('textbox', { name: 'Edit canvas text', exact: true });
  await editor.fill('Custom');
  await properties.getByLabel('Font', { exact: true }).selectOption('Excalifont');
  await properties.getByRole('group', { name: 'Font size', exact: true }).getByRole('button', { name: 'Very large', exact: true }).click();
  await properties.getByRole('button', { name: 'Stroke #356078', exact: true }).click();
  await editor.press('Control+Enter');

  await page.mouse.click(area.x + 355, area.y + 185);
  await properties.getByRole('button', { name: 'Stroke #994a55', exact: true }).click();
  await properties.getByRole('group', { name: 'Edges', exact: true }).getByRole('button', { name: 'Round', exact: true }).click();
  await selectionCommand(page, 'Copy style');
  await page.mouse.click(area.x + 565, area.y + 305);
  await selectionCommand(page, 'Paste style');

  const label = canvas.locator('[data-kind=text] text');
  assert.match(await label.getAttribute('font-family') ?? '', /Excalifont/);
  assert.equal(await label.getAttribute('font-size'), '36');
  assert.equal(await label.getAttribute('fill'), '#356078');
  const target = canvas.locator('[data-kind=rectangle] rect').last();
  assert.equal(await target.getAttribute('stroke'), '#994a55');
  assert.equal(await target.getAttribute('rx'), '12');
  await page.keyboard.press('Control+z');
  assert.equal(await target.getAttribute('stroke'), '#222624');
}));

test('locked objects survive keyboard and context deletion until explicitly unlocked', () => withEditor(async page => {
  const canvas = page.getByRole('application', { name: 'Drawing canvas' });
  const area = (await canvas.boundingBox())!;
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await page.getByRole('group', { name: 'Stroke width', exact: true }).waitFor();
  await drag(page, 325, 180, 130, 90);
  await selectionCommand(page, 'Lock');
  const shape = canvas.locator('[data-kind=rectangle]');
  await page.keyboard.press('Delete');
  assert.equal(await shape.count(), 1);

  await page.mouse.click(area.x + 365, area.y + 210, { button: 'right' });
  assert.ok(await page.getByRole('menuitem', { name: 'Delete', exact: true }).isDisabled());
  await page.getByRole('menuitem', { name: 'Edit selection', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Unlock', exact: true }).click();
  await page.mouse.click(area.x + 365, area.y + 210);
  await page.keyboard.press('Delete');
  assert.equal(await shape.count(), 0);
}));

test('locking a line immediately disables its open point editor', () => withEditor(async page => {
  const area = (await page.getByRole('application', { name: 'Drawing canvas' }).boundingBox())!;
  await page.getByRole('button', { name: 'Line', exact: true }).click();
  await drag(page, 310, 180, 200, 100);
  await page.mouse.click(area.x + 410, area.y + 230, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit line points', exact: true }).click();
  const vertices = page.locator('[data-point-index]');
  assert.equal(await vertices.count(), 2);
  await selectionCommand(page, 'Lock');
  assert.equal(await vertices.count(), 0);
}));

test('view-only mode protects drawing settings and still permits canvas navigation', () => withEditor(async page => {
  await page.getByRole('button', { name: 'View', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'View only', exact: true }).click();
  const mode = page.getByLabel('Drawing mode', { exact: true });
  assert.ok(await mode.isDisabled(), 'The creation mode is stored with the drawing');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  assert.ok(await page.getByRole('menuitemcheckbox', { name: 'Sketch', exact: true }).isDisabled());
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: 'Reset zoom', exact: true }).innerText(), '120%');
  await page.getByRole('button', { name: 'View', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'View only', exact: true }).click();
  await mode.selectOption('sketch');
  assert.equal(await mode.inputValue(), 'sketch');
}));

test('opening and closing a context submenu by keyboard keeps focus in the right menu', () => withEditor(async (page) => {
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await drag(page, 345, 185, 130, 90);
  const canvas = page.getByRole('application', { name: 'Drawing canvas' });
  const surface = await canvas.boundingBox();
  assert.ok(surface);
  await page.mouse.click(surface.x + 405, surface.y + 218, { button: 'right' });
  const menu = page.getByRole('menu', { name: 'Canvas commands', exact: true });
  const edit = menu.getByRole('menuitem', { name: 'Edit selection', exact: true });
  await edit.focus();
  await page.keyboard.press('ArrowRight');
  const submenu = menu.getByRole('menu', { name: 'Edit selection', exact: true });
  assert.equal(await submenu.count(), 1, 'ArrowRight opens a contextual submenu');
  assert.equal(await submenu.getByRole('menuitem', { name: 'Duplicate', exact: true }).evaluate(node => node === document.activeElement), true);

  await page.keyboard.press('ArrowLeft');
  assert.equal(await submenu.count(), 0);
  assert.equal(await edit.evaluate(node => node === document.activeElement), true);
  const artwork = canvas.locator('[data-kind=rectangle]');
  const initial = (await artwork.boundingBox())!.x;
  await page.keyboard.press('ArrowLeft');
  assert.equal((await artwork.boundingBox())!.x, initial, 'Menu navigation must not move canvas objects');
  await page.keyboard.press('Escape');
  assert.equal(await menu.count(), 0);
}));

test('a drawn shape switches to Select unless the tool is locked for repeated drawing', () => withEditor(async (page) => {
  const canvas = page.getByRole('application', { name: 'Drawing canvas' });
  const rectangle = page.getByRole('button', { name: 'Rectangle', exact: true });
  await rectangle.click();
  await drag(page, 325, 165, 128, 85);
  assert.equal(await canvas.getAttribute('data-tool'), 'select', 'Shape creation should return to the selection tool');
  assert.ok(await canvas.locator('[data-handle]').count() >= 4, 'The new object should be selected for editing');

  await page.keyboard.press('q');
  const lock = page.getByRole('button', { name: 'Keep selected tool active', exact: true });
  assert.equal(await lock.getAttribute('aria-pressed'), 'true');
  await rectangle.click();
  await drag(page, 565, 165, 105, 80);
  await drag(page, 565, 300, 120, 95);
  assert.equal(await canvas.getAttribute('data-tool'), 'rectangle', 'A locked tool stays active');
  assert.equal(await canvas.locator('[data-kind="rectangle"]').count(), 3);

  await lock.click();
  assert.equal(await lock.getAttribute('aria-pressed'), 'false');
  await drag(page, 770, 320, 100, 65);
  assert.equal(await canvas.getAttribute('data-tool'), 'select');
}));

test('successive clicks add connector vertices and finalize as one Undo step', () => withEditor(async (page) => {
  const canvas = page.getByRole('application', { name: 'Drawing canvas' });
  const surface = await canvas.boundingBox();
  assert.ok(surface);
  const click = (x: number, y: number) => page.mouse.click(surface.x + x, surface.y + y);
  const line = canvas.locator('[data-kind=line]');
  const undo = page.getByRole('button', { name: 'Undo', exact: true });

  await page.getByRole('button', { name: 'Line', exact: true }).click();
  await click(300, 150);
  assert.equal(await undo.isDisabled(), true, 'The first point does not commit a standalone line');
  await click(445, 150);
  await click(470, 245);
  await page.keyboard.press('Enter');
  assert.equal(await line.count(), 1);
  assert.equal(await line.locator('path').getAttribute('d'), 'M0,0L145,0L170,95');
  assert.equal(await canvas.getAttribute('data-tool'), 'select');
  await page.keyboard.press('Control+z');
  assert.equal(await line.count(), 0);
  assert.equal(await undo.isDisabled(), true, 'Undo removes the entire connector together');

  await page.getByRole('button', { name: 'Line', exact: true }).click();
  await click(310, 200);
  await click(410, 220);
  await page.keyboard.press('Escape');
  assert.equal(await line.count(), 0);
  assert.equal(await undo.isDisabled(), true, 'Escaping a draft does not add a history step');
}));

test('a click within a selection focuses the clicked object while a drag moves the selection', () => withEditor(async (page) => {
  const canvas = page.getByRole('application', { name: 'Drawing canvas' });
  const rectangle = page.getByRole('button', { name: 'Rectangle', exact: true });
  await rectangle.click();
  await drag(page, 290, 185, 105, 76);
  await rectangle.click();
  await drag(page, 540, 190, 120, 80);
  const surface = await canvas.boundingBox();
  assert.ok(surface);
  const click = (x: number, y: number) => page.mouse.click(surface.x + x, surface.y + y);
  await click(335, 218);
  await page.keyboard.down('Shift');
  await click(600, 228);
  await page.keyboard.up('Shift');
  const outline = canvas.locator('rect.selection-outline');
  const selectionWidth = Number(await outline.getAttribute('width'));
  assert.ok(selectionWidth > 370 && selectionWidth < 390, 'The selection frame surrounds both objects');

  await drag(page, 600, 228, 35, 35);
  assert.equal(Number(await outline.getAttribute('width')), selectionWidth);
  await click(635, 263);
  assert.equal(Number(await outline.getAttribute('width')), selectionWidth - 250, 'A click narrows the existing selection');
}));

test('dragging a padded resize handle changes the actual edges by the pointer movement', () => withEditor(async (page) => {
  const canvas = page.getByRole('application', { name: 'Drawing canvas' });
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await page.getByRole('group', { name: 'Stroke width', exact: true }).waitFor();
  await drag(page, 345, 185, 120, 75);
  const shape = canvas.locator('[data-kind=rectangle] rect');
  assert.equal(await shape.getAttribute('width'), '120');
  const handle = (await canvas.locator('[data-handle=se]').boundingBox())!;
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 30, y + 20, { steps: 5 });
  await page.mouse.up();
  assert.equal(await shape.getAttribute('width'), '150');
  assert.equal(await shape.getAttribute('height'), '95');
}));

test('line point editing adds a midpoint and deletes only the selected vertex', () => withEditor(async (page) => {
  const canvas = page.getByRole('application', { name: 'Drawing canvas' });
  const surface = await canvas.boundingBox();
  assert.ok(surface);
  await page.getByRole('button', { name: 'Line', exact: true }).click();
  await drag(page, 320, 165, 200, 0);
  await page.mouse.click(surface.x + 410, surface.y + 165, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit line points', exact: true }).click();
  const insertion = canvas.locator('[data-segment-index="1"]');
  assert.equal(await insertion.count(), 1, 'Line editing offers a handle for adding a point between existing vertices');
  const box = await insertion.boundingBox();
  assert.ok(box);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 85, { steps: 5 });
  await page.mouse.up();
  const line = canvas.locator('[data-kind="line"]');
  assert.equal(await line.locator('path').getAttribute('d'), 'M0,0L100,85L200,0');
  await page.keyboard.press('Delete');
  assert.equal(await line.locator('path').getAttribute('d'), 'M0,0L200,0');
  await page.keyboard.press('Control+z');
  assert.equal(await line.locator('path').getAttribute('d'), 'M0,0L100,85L200,0');
}));

test('closing a line back at its starting point creates a fillable outline', () => withEditor(async (page) => {
  const canvas = page.getByRole('application', { name: 'Drawing canvas' });
  const surface = await canvas.boundingBox();
  assert.ok(surface);
  await page.getByRole('button', { name: 'Line', exact: true }).click();
  for (const [x, y] of [[290, 160], [480, 185], [380, 300], [290, 160]]) {
    await page.mouse.click(surface.x + x, surface.y + y);
  }
  assert.equal(await canvas.getAttribute('data-tool'), 'select', 'Clicking the first point closes the outline');
  const inspector = page.getByRole('complementary', { name: 'Properties', exact: true });
  await inspector.getByRole('button', { name: 'Background #e6f0ec', exact: true }).click();
  const artwork = canvas.locator('[data-kind="line"]');
  assert.match(await artwork.locator('path[fill="#e6f0ec"]').getAttribute('d') ?? '', /Z$/);
  await inspector.getByRole('group', { name: 'Fill', exact: true }).getByRole('button', { name: 'Hachure', exact: true }).click();
  assert.match(await artwork.locator('path[fill^="url("]').getAttribute('d') ?? '', /Z$/);
}));

test('Zoom to fit leaves selected artwork clear of the left controls in a compact window', () => withEditor(async (page) => {
  await page.setViewportSize({ width: 820, height: 630 });
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await drag(page, 300, 145, 380, 220);
  await page.getByRole('button', { name: 'Codex', exact: true }).click();
  await page.getByRole('button', { name: 'Zoom to fit', exact: true }).click();
  const image = await page.locator('[data-kind="rectangle"]').boundingBox();
  const controls = await page.getByRole('complementary', { name: 'Properties', exact: true }).boundingBox();
  const canvas = await page.getByRole('application', { name: 'Drawing canvas' }).boundingBox();
  assert.ok(image && controls && canvas);
  assert.ok(image.x >= controls.x + controls.width + 10,
    'Fitted artwork should be visible beside the controls. Left edge was ' + image.x);
  assert.ok(image.x + image.width <= canvas.x + canvas.width - 10);
}));

test('all fill and stroke choices render, including rough strokes on rounded rectangles', () => withEditor(async (page) => {
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await drag(page, 325, 170, 180, 110);
  const props = page.getByRole('complementary', { name: 'Properties', exact: true });
  const artwork = page.getByRole('application', { name: 'Drawing canvas' }).locator('[data-kind="rectangle"]');
  const option = (group: string, name: string) => props.getByRole('group', { name: group, exact: true }).getByRole('button', { name, exact: true });
  await props.getByRole('button', { name: 'Background #e6f0ec', exact: true }).click();

  const fill = artwork.locator('rect').first();
  const patterns = new Set<string>();
  for (const value of ['Hachure', 'Cross-hatch', 'Solid', 'Zigzag', 'Dots']) {
    const button = option('Fill', value);
    await button.click();
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    if (value === 'Solid') assert.equal(await fill.getAttribute('fill'), '#e6f0ec');
    else {
      assert.match(await fill.getAttribute('fill') ?? '', /^url\(/);
      patterns.add(await artwork.locator('pattern').innerHTML());
    }
  }
  assert.equal(patterns.size, 4, 'The four patterned fills have distinct SVG marks');
  for (const [name, width] of [['Thin', '1'], ['Medium', '2'], ['Bold', '4']]) {
    await option('Stroke width', name).click();
    assert.equal(await fill.getAttribute('stroke-width'), width);
  }
  for (const [name, pattern] of [['Dashed', '16 12'], ['Dotted', '0 10'], ['Solid', null]] as const) {
    await option('Stroke style', name).click();
    assert.equal(await fill.getAttribute('stroke-dasharray'), pattern);
  }
  await option('Edges', 'Round').click();
  assert.equal(await fill.getAttribute('rx'), '12');
  const outlines = artwork.locator('g[stroke] > path');
  await option('Sloppiness', 'Artist').click();
  const first = await outlines.first().getAttribute('d');
  assert.ok((first?.match(/M/g) ?? []).length >= 2, 'Rounded objects retain both rough pencil strokes');
  await option('Sloppiness', 'Cartoonist').click();
  assert.notEqual(await outlines.first().getAttribute('d'), first);
  await option('Sloppiness', 'Architect').click();
  assert.equal(await outlines.count(), 0);
}));

test('dragging an elbow arrow endpoint keeps the other endpoint anchored', () => withEditor(async (page) => {
  const canvas = page.getByRole('application', { name: 'Drawing canvas' });
  const surface = await canvas.boundingBox();
  assert.ok(surface);
  await page.getByRole('button', { name: 'Arrow', exact: true }).click();
  await drag(page, 320, 200, 220, 0);
  await page.mouse.click(surface.x + 420, surface.y + 200, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit line points', exact: true }).click();
  const handles = canvas.locator('[data-point-index]');
  const start = await handles.first().boundingBox();
  const end = await handles.last().boundingBox();
  assert.ok(start && end);
  const x = start.x + start.width / 2;
  const y = start.y + start.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 80, { steps: 6 });
  await page.mouse.up();

  const moved = await handles.last().boundingBox();
  assert.ok(moved && Math.abs(moved.x - end.x) < 1 && Math.abs(moved.y - end.y) < 1,
    'Dragging one endpoint must leave the opposite endpoint in place');
  const stroke = canvas.locator('[data-kind="arrow"] g[stroke] > path').first();
  assert.equal(await stroke.getAttribute('d'), 'M0,80L110,80L110,0L220,0');
}));

test('dragging a selected elbow segment repositions the bend without moving its endpoints', () => withEditor(async (page) => {
  const canvas = page.getByRole('application', { name: 'Drawing canvas' });
  await page.getByRole('button', { name: 'Arrow', exact: true }).click();
  await page.getByRole('group', { name: 'Arrow type', exact: true }).waitFor();
  await drag(page, 320, 210, 220, 140);
  const stroke = canvas.locator('[data-kind="arrow"] g[stroke] > path').first();
  assert.equal(await stroke.getAttribute('d'), 'M0,0L110,0L110,140L220,140');
  const segments = canvas.locator('[data-elbow-segment]');
  assert.equal(await segments.count(), 3, 'A selected elbow exposes one drag handle per segment');
  const middle = (await segments.nth(1).boundingBox())!;
  const x = middle.x + middle.width / 2;
  const y = middle.y + middle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 35, y + 15, { steps: 5 });
  assert.equal(await stroke.getAttribute('d'), 'M0,0L145,0L145,140L220,140', 'Only the perpendicular drag component affects the bend');
  await page.mouse.up();
  const moved = await stroke.getAttribute('d');
  await page.keyboard.press('Control+z');
  assert.equal(await stroke.getAttribute('d'), 'M0,0L110,0L110,140L220,140');
  await page.keyboard.press('Control+Shift+z');
  assert.equal(await stroke.getAttribute('d'), moved);
}));

test('an elbow endpoint snaps straight when dragged close to the opposite endpoint’s axis', () => withEditor(async page => {
  const canvas = page.getByRole('application', { name: 'Drawing canvas' });
  await page.getByRole('button', { name: 'Arrow', exact: true }).click();
  await page.getByRole('group', { name: 'Arrow type', exact: true }).waitFor();
  await drag(page, 330, 200, 240, 55);
  const path = canvas.locator('[data-kind=arrow] g[stroke] > path').first();
  assert.equal(await path.getAttribute('d'), 'M0,0L120,0L120,55L240,55');
  const end = (await canvas.locator('[data-point-index]').last().boundingBox())!;
  const x = end.x + end.width / 2;
  const y = end.y + end.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 52, { steps: 7 });
  assert.equal(await path.getAttribute('d'), 'M0,0L240,0');
  await page.mouse.up();
  assert.equal(await path.getAttribute('d'), 'M0,0L240,0');
}));

test('moving a dogleg’s middle segment back near its endpoint track straightens it', () => withEditor(async page => {
  const canvas = page.getByRole('application', { name: 'Drawing canvas' });
  await page.getByRole('button', { name: 'Arrow', exact: true }).click();
  await page.getByRole('group', { name: 'Arrow type', exact: true }).waitFor();
  await drag(page, 330, 200, 240, 0);
  const path = canvas.locator('[data-kind=arrow] g[stroke] > path').first();
  const segments = canvas.locator('[data-elbow-segment]');
  async function moveSegment(index: number, dy: number) {
    const box = (await segments.nth(index).boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + dy, { steps: 5 });
    await page.mouse.up();
  }
  await moveSegment(0, 30);
  assert.equal(await path.getAttribute('d'), 'M0,0L0,30L240,30L240,0', 'Free endpoints only need two turns to reach the edited segment');
  await moveSegment(1, -27);
  assert.equal(await path.getAttribute('d'), 'M0,0L240,0');
  await page.keyboard.press('Control+z');
  assert.equal(await path.getAttribute('d'), 'M0,0L0,30L240,30L240,0');
}));

test('double-clicking an edited segment removes a dogleg and restores a straight elbow', () => withEditor(async page => {
  const canvas = page.getByRole('application', { name: 'Drawing canvas' });
  await page.getByRole('button', { name: 'Arrow', exact: true }).click();
  await page.getByRole('group', { name: 'Arrow type', exact: true }).waitFor();
  await drag(page, 330, 200, 240, 0);
  const path = canvas.locator('[data-kind=arrow] g[stroke] > path').first();
  const segments = canvas.locator('[data-elbow-segment]');
  const box = (await segments.first().boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 50, { steps: 5 });
  await page.mouse.up();
  const dogleg = await path.getAttribute('d');
  assert.equal(dogleg, 'M0,0L0,50L240,50L240,0');
  await segments.nth(1).dblclick();
  assert.equal(await path.getAttribute('d'), 'M0,0L240,0');
  assert.equal(await page.getByRole('textbox', { name: 'Edit canvas text' }).count(), 0);
  await page.keyboard.press('Control+z');
  assert.equal(await path.getAttribute('d'), dogleg);
  await page.keyboard.press('Control+Shift+z');
  assert.equal(await path.getAttribute('d'), 'M0,0L240,0');
}));

test('removing a bend keeps the turns required by two right-side attachments', () => withEditor(async page => {
  await page.setViewportSize({ width: 1100, height: 760 });
  const canvas = page.getByRole('application', { name: 'Drawing canvas' });
  const tool = (name: string) => page.getByRole('button', { name, exact: true });
  await tool('Rectangle').click();
  await page.getByRole('group', { name: 'Stroke width', exact: true }).waitFor();
  await drag(page, 335, 150, 180, 120);
  await tool('Diamond').click();
  await drag(page, 360, 395, 190, 110);
  await tool('Arrow').click();
  await drag(page, 522, 210, 35, 240);
  const path = canvas.locator('[data-kind=arrow] g[stroke] > path').first();
  const automatic = await path.getAttribute('d');
  assert.equal(automatic?.match(/L/g)?.length, 3, 'The two right-facing ports require a U route');
  const middle = canvas.locator('[data-elbow-segment="1"]');
  const box = (await middle.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 75, y, { steps: 5 });
  await page.mouse.up();
  assert.notEqual(await path.getAttribute('d'), automatic);
  await middle.dblclick();
  assert.equal(await path.getAttribute('d'), automatic);

  await middle.dblclick();
  assert.equal(await path.getAttribute('d'), automatic, 'An automatic turn that the route still needs cannot be cleared');
}));

test('removing one edited bend keeps the other edited segment pinned', () => withEditor(async page => {
  const canvas = page.getByRole('application', { name: 'Drawing canvas' });
  await page.getByRole('button', { name: 'Arrow', exact: true }).click();
  await page.getByRole('group', { name: 'Arrow type', exact: true }).waitFor();
  await drag(page, 330, 200, 240, 0);
  const path = canvas.locator('[data-kind=arrow] g[stroke] > path').first();
  const segments = canvas.locator('[data-elbow-segment]');
  async function moveFirstSegment(dx: number, dy: number) {
    const box = (await segments.first().boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 5 });
    await page.mouse.up();
  }
  await moveFirstSegment(0, 80);
  await moveFirstSegment(40, 0);
  const pinned = canvas.locator('[data-elbow-segment][data-pinned=true]');
  assert.equal(await pinned.count(), 2);
  const vertical = canvas.locator('[data-elbow-segment][data-pinned=true][data-axis=y]');
  const fixedX = await vertical.getAttribute('cx');
  await canvas.locator('[data-elbow-segment][data-pinned=true][data-axis=x]').dblclick();
  assert.equal(await pinned.count(), 1);
  assert.equal(await vertical.getAttribute('cx'), fixedX);
  await vertical.dblclick();
  assert.equal(await path.getAttribute('d'), 'M0,0L240,0');
}));
