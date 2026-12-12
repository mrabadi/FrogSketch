import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { _electron as electron, type Page } from 'playwright';

async function withEditor(run: (page: Page) => Promise<void>) {
  const profile = await mkdtemp(path.join(tmpdir(), 'frogsketch-contextual-'));
  const app = await electron.launch({
    args: [process.env.FROGSKETCH_E2E_APP ?? '.'],
    env: { ...process.env, FROGSKETCH_USER_DATA: profile },
  });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(2200);
    await page.waitForURL(url => url.pathname.endsWith('/renderer/index.html'), { waitUntil: 'domcontentloaded', timeout: 12000 });
    await run(page);
  } finally {
    await app.evaluate(({ app: desktop }) => desktop.exit(0)).catch(() => {});
    await app.close().catch(() => {});
    await rm(profile, { recursive: true, force: true });
  }
}

test('drawing tools reveal their own properties and apply style before drawing', async () => {
  await withEditor(async page => {
    const canvas = page.getByRole('application', { name: 'Drawing canvas' });
    const inspector = page.getByRole('complementary', { name: 'Properties', exact: true });
    await canvas.waitFor();
    assert.equal(await inspector.count(), 0, 'The idle canvas should be clear');
    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    await inspector.getByRole('heading', { name: 'Rectangle', exact: true }).waitFor();
    await inspector.getByRole('button', { name: 'Background #e6f0ec', exact: true }).click();
    await inspector.getByRole('group', { name: 'Fill', exact: true }).waitFor();
    assert.equal(await inspector.getByLabel('Font', { exact: true }).count(), 0);
    assert.equal(await inspector.getByLabel('Start arrowhead', { exact: true }).count(), 0);
    const surface = (await canvas.boundingBox())!;
    await page.mouse.click(surface.x + 260, surface.y + 180);
    await canvas.locator('[data-kind=rectangle] rect[fill="#e6f0ec"]').waitFor();

    await page.getByRole('button', { name: 'Arrow', exact: true }).click();
    await inspector.getByRole('heading', { name: 'Arrow', exact: true }).waitFor();
    await inspector.getByLabel('Start arrowhead', { exact: true }).waitFor();
    assert.equal(await inspector.getByRole('button', { name: 'Background', exact: true }).count(), 0);
    assert.equal(await inspector.getByLabel('Font', { exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await inspector.getByLabel('Font', { exact: true }).waitFor();
    assert.equal(await inspector.getByLabel('Start arrowhead', { exact: true }).count(), 0);
    assert.equal(await inspector.getByLabel('Stroke width', { exact: true }).count(), 0);

    await page.getByRole('button', { name: 'Hand', exact: true }).click();
    await inspector.waitFor({ state: 'hidden' });
  });
});

test('the left-side Stroke picker exposes legacy quick colors, family shades, and editable Hex', async () => {
  await withEditor(async page => {
    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    const inspector = page.getByRole('complementary', { name: 'Properties', exact: true });
    const stroke = inspector.getByRole('button', { name: 'Stroke', exact: true });
    await stroke.waitFor();
    const location = (await inspector.boundingBox())!;
    assert.ok(location.x < 35 && location.width <= 230, 'Styles should be on the left beside the canvas');
    assert.equal(await inspector.getByRole('group', { name: 'Stroke quick colors' }).getByRole('button').count(), 5);
    await stroke.click();
    const picker = page.getByRole('dialog', { name: 'Stroke colors' });
    const colors = picker.getByRole('group', { name: 'Colors', exact: true });
    assert.deepEqual(await colors.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getAttribute('data-color-family'))),
      ['transparent', 'white', 'gray', 'black', 'bronze', 'cyan', 'blue', 'violet', 'grape', 'pink', 'green', 'teal', 'yellow', 'orange', 'red']);
    await picker.press('z');
    const shades = picker.getByRole('group', { name: 'Shades', exact: true });
    assert.equal(await shades.getByRole('button').count(), 5);
    await page.keyboard.press('Tab');
    assert.equal(await shades.getByRole('button', { name: 'Green shade 5', exact: true }).evaluate(button => document.activeElement === button), true);
    await shades.getByRole('button', { name: 'Green shade 3', exact: true }).click();
    assert.equal(await stroke.getAttribute('data-color'), '#a5c9b8');
    const hex = picker.getByRole('textbox', { name: 'Hex code', exact: true });
    assert.equal(await hex.inputValue(), 'a5c9b8');
    await hex.fill('31556a');
    assert.equal(await stroke.getAttribute('data-color'), '#31556a');
    await hex.press('Enter');
    assert.equal(await stroke.getAttribute('data-color'), '#31556a');
    await picker.waitFor({ state: 'hidden' });
    assert.equal(await stroke.evaluate(button => button === document.activeElement), true, 'Closing the menu returns keyboard focus');
  });
});

test('the color picker can sample the artwork without changing the current tool or selection', async () => {
  await withEditor(async page => {
    await page.evaluate(() => Object.defineProperty(window, 'EyeDropper', { value: undefined, configurable: true }));
    const canvas = page.getByRole('application', { name: 'Drawing canvas' });
    const inspector = page.getByRole('complementary', { name: 'Properties', exact: true });
    const pose = (await canvas.boundingBox())!;
    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    await inspector.getByRole('button', { name: 'Background #e6f0ec', exact: true }).click();
    await page.mouse.click(pose.x + 310, pose.y + 185);
    const stroke = inspector.getByRole('button', { name: 'Stroke', exact: true });
    await stroke.click();
    await page.getByRole('button', { name: 'Pick color from canvas', exact: true }).click();
    await page.getByText('Click a color on the canvas.', { exact: true }).waitFor();
    await page.mouse.click(pose.x + 370, pose.y + 217);
    await page.getByRole('dialog', { name: 'Stroke colors' }).waitFor({ state: 'hidden' });
    assert.equal(await stroke.getAttribute('data-color'), '#e6f0ec');
    assert.equal(await canvas.locator('[data-kind=rectangle]').count(), 1);
    assert.equal(await page.getByRole('button', { name: 'Select', exact: true }).getAttribute('aria-pressed'), 'true');
  });
});

test('selection styles show mixed colors and expose Fill, Layers, Align, and Distribute', async () => {
  await withEditor(async page => {
    const canvas = page.getByRole('application', { name: 'Drawing canvas' });
    const inspector = page.getByRole('complementary', { name: 'Properties', exact: true });
    const pose = (await canvas.boundingBox())!;
    const tool = (name: string) => page.getByRole('button', { name, exact: true });

    await tool('Rectangle').click();
    await inspector.getByRole('button', { name: 'Stroke #994a55', exact: true }).click();
    await inspector.getByRole('button', { name: 'Background #e6f0ec', exact: true }).click();
    await inspector.getByRole('group', { name: 'Fill', exact: true }).getByRole('button', { name: 'Hachure', exact: true }).click();
    await page.mouse.click(pose.x + 265, pose.y + 155);
    const rectangle = canvas.locator('[data-kind=rectangle]');
    assert.match(await rectangle.locator('rect').first().getAttribute('fill') ?? '', /^url\(/);
    await inspector.getByRole('button', { name: 'Background transparent', exact: true }).click();
    assert.equal(await rectangle.locator('rect').first().getAttribute('fill'), 'transparent');
    await inspector.getByRole('group', { name: 'Fill', exact: true }).waitFor({ state: 'hidden' });

    await tool('Diamond').click();
    await inspector.getByRole('button', { name: 'Stroke #356078', exact: true }).click();
    await page.mouse.click(pose.x + 435, pose.y + 345);
    await tool('Ellipse').click();
    await inspector.getByRole('button', { name: 'Stroke #2f6b57', exact: true }).click();
    await page.mouse.click(pose.x + 625, pose.y + 425);
    await page.keyboard.press('Control+a');
    assert.equal(await inspector.getByRole('button', { name: 'Stroke', exact: true }).getAttribute('data-color'), 'mixed');
    const align = inspector.getByRole('group', { name: 'Align', exact: true });
    await align.getByRole('button', { name: 'Align left', exact: true }).click();
    const positions = await canvas.locator('[data-kind]').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().left));
    assert.ok(Math.max(...positions) - Math.min(...positions) < 3);
    await align.getByRole('button', { name: 'Distribute vertically', exact: true }).click();
    const boxes = await canvas.locator('[data-kind]').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().toJSON()));
    assert.ok(Math.abs((boxes[1].y - boxes[0].bottom) - (boxes[2].y - boxes[1].bottom)) < 3);
    await page.mouse.click(pose.x + 795, pose.y + 175);
    await page.mouse.click(pose.x + 300, pose.y + 175);
    await inspector.getByRole('group', { name: 'Layers', exact: true }).getByRole('button', { name: 'Bring to front', exact: true }).click();
    assert.equal(await canvas.locator('[data-kind]').last().getAttribute('data-kind'), 'rectangle');
  });
});

test('text tools and bound labels expose typography and horizontal and vertical alignment', async () => {
  await withEditor(async page => {
    const canvas = page.getByRole('application', { name: 'Drawing canvas' });
    const inspector = page.getByRole('complementary', { name: 'Properties', exact: true });
    const pose = (await canvas.boundingBox())!;
    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    await page.mouse.move(pose.x + 290, pose.y + 170);
    await page.mouse.down();
    await page.mouse.move(pose.x + 560, pose.y + 330, { steps: 5 });
    await page.mouse.up();
    await page.mouse.dblclick(pose.x + 425, pose.y + 250);
    const text = page.getByRole('textbox', { name: 'Edit canvas text', exact: true });
    await text.fill('Bound typography');
    await text.press('Control+Enter');
    await inspector.getByLabel('Font', { exact: true }).selectOption('Excalifont');
    const label = canvas.locator('[data-kind=text] text');
    assert.match(await label.getAttribute('font-family') ?? '', /Excalifont/);
    const before = (await label.boundingBox())!;
    await inspector.getByRole('group', { name: 'Vertical text align' }).getByRole('button', { name: 'Align text bottom', exact: true }).click();
    assert.ok((await label.boundingBox())!.y - before.y > 35, 'Text moves within its rectangle');
    await inspector.getByRole('group', { name: 'Text align', exact: true }).getByRole('button', { name: 'Align text right', exact: true }).click();
    assert.equal(await label.getAttribute('text-anchor'), 'end');
  });
});

test('changing a selected arrow to Elbow reroutes it without moving its endpoints', async () => {
  await withEditor(async page => {
    const canvas = page.getByRole('application', { name: 'Drawing canvas' });
    const inspector = page.getByRole('complementary', { name: 'Properties', exact: true });
    const surface = (await canvas.boundingBox())!;
    await page.getByRole('button', { name: 'Arrow', exact: true }).click();
    const arrowType = inspector.getByRole('group', { name: 'Arrow type', exact: true });
    await arrowType.getByRole('button', { name: 'Sharp', exact: true }).click();
    await page.mouse.move(surface.x + 340, surface.y + 165);
    await page.mouse.down();
    await page.mouse.move(surface.x + 580, surface.y + 275, { steps: 5 });
    await page.mouse.up();
    const path = canvas.locator('[data-kind=arrow] path').first();
    const straight = (await path.getAttribute('d'))!.split('L');
    assert.equal(straight.length, 2);
    await arrowType.getByRole('button', { name: 'Elbow', exact: true }).click();
    const elbow = (await path.getAttribute('d'))!.split('L');
    assert.equal(elbow.length, 4, 'Elbow routing should add two corners');
    assert.equal(elbow[0], straight[0]);
    assert.equal(elbow.at(-1), straight.at(-1));
    await page.keyboard.press('Control+z');
    assert.equal(await path.getAttribute('d'), straight.join('L'));
  });
});

test('changing an outline leaves a new shape unfilled and keeps an explicit fill independent', async () => {
  await withEditor(async page => {
    const canvas = page.getByRole('application', { name: 'Drawing canvas' });
    const props = page.getByRole('complementary', { name: 'Properties', exact: true });
    const surface = (await canvas.boundingBox())!;
    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    await props.getByRole('button', { name: 'Stroke #2f6b57', exact: true }).click();
    await page.mouse.click(surface.x + 310, surface.y + 190);
    const rectangle = canvas.locator('[data-kind=rectangle]').locator('rect').first();
    assert.equal(await rectangle.getAttribute('stroke'), '#2f6b57');
    assert.equal(await rectangle.getAttribute('fill'), 'transparent', 'Changing Stroke must not add a fill');

    await props.getByRole('button', { name: 'Background #e6f0ec', exact: true }).click();
    await props.getByRole('button', { name: 'Stroke #356078', exact: true }).click();
    assert.equal(await rectangle.getAttribute('stroke'), '#356078');
    assert.equal(await rectangle.getAttribute('fill'), '#e6f0ec', 'Changing Stroke must preserve an explicit Background');
    await props.getByRole('button', { name: 'Background transparent', exact: true }).click();
    await props.getByRole('button', { name: 'Stroke #994a55', exact: true }).click();
    assert.equal(await rectangle.getAttribute('fill'), 'transparent', 'Explicit transparency remains in effect');
  });
});

test('explicit stroke and background color choices carry from a selected object to other drawing tools', async () => {
  await withEditor(async page => {
    const canvas = page.getByRole('application', { name: 'Drawing canvas' });
    const props = page.getByRole('complementary', { name: 'Properties', exact: true });
    const surface = (await canvas.boundingBox())!;
    const tool = (name: string) => page.getByRole('button', { name, exact: true });

    await tool('Rectangle').click();
    await props.getByRole('group', { name: 'Stroke width', exact: true }).waitFor();
    await page.mouse.click(surface.x + 330, surface.y + 180);
    await props.getByRole('button', { name: 'Stroke #994a55', exact: true }).click();
    await props.getByRole('button', { name: 'Background #e6f0ec', exact: true }).click();
    await tool('Diamond').click();
    await page.mouse.click(surface.x + 530, surface.y + 195);

    const diamond = canvas.locator('[data-kind=diamond] path');
    assert.equal(await diamond.getAttribute('stroke'), '#994a55');
    assert.equal(await diamond.getAttribute('fill'), '#e6f0ec');
    await props.getByRole('button', { name: 'Stroke #356078', exact: true }).click();
    await props.getByRole('button', { name: 'Background transparent', exact: true }).click();
    await tool('Ellipse').click();
    await page.mouse.click(surface.x + 560, surface.y + 350);
    const ellipse = canvas.locator('[data-kind=ellipse] ellipse');
    assert.equal(await ellipse.getAttribute('stroke'), '#356078');
    assert.equal(await ellipse.getAttribute('fill'), 'transparent');
    assert.equal(await canvas.locator('[data-kind=rectangle] rect').getAttribute('fill'), '#e6f0ec');
  });
});

test('a shape tool remembers both its selected-object edits and its creation settings', async () => {
  await withEditor(async page => {
    const canvas = page.getByRole('application', { name: 'Drawing canvas' });
    const props = page.getByRole('complementary', { name: 'Properties', exact: true });
    const surface = (await canvas.boundingBox())!;
    const tool = (name: string) => page.getByRole('button', { name, exact: true });
    const option = (group: string, name: string) =>
      props.getByRole('group', { name: group, exact: true }).getByRole('button', { name, exact: true });

    await tool('Rectangle').click();
    await option('Stroke width', 'Bold').click();
    await page.mouse.click(surface.x + 320, surface.y + 180);
    await option('Stroke style', 'Dashed').click();
    await option('Edges', 'Round').click();

    await tool('Diamond').click();
    await option('Stroke width', 'Thin').click();
    await page.mouse.click(surface.x + 520, surface.y + 185);
    assert.equal(await canvas.locator('[data-kind=diamond] path').getAttribute('stroke-dasharray'), null);

    await tool('Rectangle').click();
    assert.equal(await option('Stroke width', 'Bold').getAttribute('aria-pressed'), 'true');
    assert.equal(await option('Stroke style', 'Dashed').getAttribute('aria-pressed'), 'true');
    assert.equal(await option('Edges', 'Round').getAttribute('aria-pressed'), 'true');
    await page.mouse.click(surface.x + 560, surface.y + 350);
    const second = canvas.locator('[data-kind=rectangle] rect').last();
    assert.equal(await second.getAttribute('stroke-width'), '4');
    assert.equal(await second.getAttribute('stroke-dasharray'), '16 12');
    assert.equal(await second.getAttribute('rx'), '12');
  });
});

test('the outline of a selected thin rectangle stays visibly in the chosen stroke color', async () => {
  await withEditor(async page => {
    const canvas = page.getByRole('application', { name: 'Drawing canvas' });
    const properties = page.getByRole('complementary', { name: 'Properties', exact: true });
    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    await properties.getByRole('button', { name: 'Thin', exact: true }).click();
    const surface = (await canvas.boundingBox())!;
    await page.mouse.click(surface.x + 330, surface.y + 220);
    await properties.getByRole('button', { name: 'Stroke #994a55', exact: true }).click();
    const outline = canvas.locator('[data-kind=rectangle] rect').first();
    assert.equal(await outline.getAttribute('stroke'), '#994a55');
    const edge = (await outline.boundingBox())!;
    const screenshot = await page.screenshot({ scale: 'css' });
    const pixels = await page.evaluate(async ({ data, x, y }) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + data;
      await image.decode();
      const sample = document.createElement('canvas');
      sample.width = 1;
      sample.height = 2;
      const context = sample.getContext('2d')!;
      context.drawImage(image, -x, -y + 1);
      return Array.from(context.getImageData(0, 0, 1, 2).data);
    }, { data: screenshot.toString('base64'), x: Math.round(edge.x + edge.width * .3), y: Math.round(edge.y) });
    assert.ok(pixels[0] > pixels[1] + 20 || pixels[4] > pixels[5] + 20,
      'The red object edge should be visible under the selection: ' + pixels.join(','));
  });
});
