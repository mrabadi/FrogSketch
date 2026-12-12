import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { _electron as electron, type ElectronApplication, type Locator, type Page } from 'playwright';
import { decodeDrawing, encodeDrawing } from '../src/core/formats';
import { emptyScene, makeElement, modeStyle } from '../src/core/scene';

async function withEditor(run: (page: Page, app: ElectronApplication, profile: string) => Promise<void>) {
  const profile = await mkdtemp(path.join(tmpdir(), 'frogsketch-connectors-'));
  const app = await electron.launch({
    args: [process.env.FROGSKETCH_E2E_APP ?? '.'],
    env: { ...process.env, FROGSKETCH_USER_DATA: profile },
  });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(2200);
    await page.waitForURL(url => url.pathname.endsWith('/renderer/index.html'), { waitUntil: 'domcontentloaded', timeout: 12000 });
    await run(page, app, profile);
  } finally {
    await app.evaluate(({ app: desktop }) => desktop.exit(0)).catch(() => {});
    await app.close().catch(() => {});
    await rm(profile, { recursive: true, force: true });
  }
}

async function endpoints(path: Locator) {
  return path.evaluate(element => {
    const curve = element as SVGPathElement;
    const matrix = curve.getCTM()!;
    const start = curve.getPointAtLength(0).matrixTransform(matrix);
    const end = curve.getPointAtLength(curve.getTotalLength()).matrixTransform(matrix);
    return { start: { x: start.x, y: start.y }, end: { x: end.x, y: end.y } };
  });
}

async function routePoints(path: Locator) {
  return path.evaluate(item => {
    const matrix = (item as SVGPathElement).getCTM()!;
    return [...(item.getAttribute('d') ?? '').matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)].map(match => {
      const world = new DOMPoint(Number(match[1]), Number(match[2])).matrixTransform(matrix);
      return { x: world.x, y: world.y };
    });
  });
}

async function dragOnCanvas(page: Page, from: [number, number], to: [number, number]) {
  const canvas = (await page.getByRole('application', { name: 'Drawing canvas' }).boundingBox())!;
  await page.mouse.move(canvas.x + from[0], canvas.y + from[1]);
  await page.mouse.down();
  await page.mouse.move(canvas.x + to[0], canvas.y + to[1], { steps: 6 });
  await page.mouse.up();
}

test('moving a diamond and rebinding its elbow to the opposite port clears the old route', async () => {
  await withEditor(async (page, app, profile) => {
    await page.setViewportSize({ width: 1100, height: 850 });
    const canvas = page.getByRole('application', { name: 'Drawing canvas' });
    const tool = (name: string) => page.getByRole('button', { name, exact: true });
    await tool('Rectangle').click();
    await page.getByRole('group', { name: 'Stroke width', exact: true }).waitFor();
    await dragOnCanvas(page, [340, 130], [520, 310]);
    await tool('Diamond').click();
    await dragOnCanvas(page, [655, 145], [875, 295]);
    await tool('Arrow').click();
    await dragOnCanvas(page, [529, 220], [646, 220]);
    const arrow = canvas.locator('[data-kind=arrow] path').first();
    const attached = await endpoints(arrow);
    assert.deepEqual(attached, { start: { x: 525, y: 220 }, end: { x: 650, y: 220 } });

    await dragOnCanvas(page, [765, 220], [420, 550]);
    assert.deepEqual((await endpoints(arrow)).end, { x: 305, y: 550 });
    const departure = await arrow.evaluate(item => {
      const path = item as SVGPathElement;
      const hit = path.getPointAtLength(10).matrixTransform(path.getScreenCTM()!);
      return { x: hit.x, y: hit.y };
    });
    await page.mouse.click(departure.x, departure.y);
    await canvas.locator('[data-point-index]').last().waitFor();
    await dragOnCanvas(page, [305, 550], [538, 550]);
    const route = await routePoints(arrow);
    assert.equal(route.length, 4, 'The side-to-side elbow should have exactly two turns');
    assert.deepEqual(route[0], attached.start);
    assert.deepEqual(route[3], { x: 535, y: 550 });
    assert.ok(route[1].x > 535 && route[1].x === route[2].x && route[1].y === 220 && route[2].y === 550,
      'The connector must stay to the right of both shapes');

    const filename = path.join(profile, 'Rebound elbow.excalidraw');
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, filename);
    await tool('File').click();
    await page.getByRole('menuitem', { name: 'Save as Excalidraw…', exact: true }).click();
    await page.getByText('Saved Rebound elbow.excalidraw', { exact: true }).waitFor();
    const saved = JSON.parse(await readFile(filename, 'utf8'));
    const savedArrow = saved.elements.find((element: { type: string }) => element.type === 'arrow');
    assert.ok(savedArrow.startBinding.fixedPoint?.[0] > 1, 'The source keeps its right-side binding in Excalidraw');
    assert.ok(savedArrow.endBinding.fixedPoint?.[0] > 1, 'The saved binding reflects the new right-side port');
  });
});

test('a dragged elbow rail keeps the same position as the attached diamond passes the box', async () => {
  await withEditor(async page => {
    await page.setViewportSize({ width: 1100, height: 800 });
    const canvas = page.getByRole('application', { name: 'Drawing canvas' });
    const tool = (name: string) => page.getByRole('button', { name, exact: true });
    await tool('Rectangle').click();
    await page.getByRole('group', { name: 'Stroke width', exact: true }).waitFor();
    await dragOnCanvas(page, [350, 150], [580, 320]);
    await tool('Diamond').click();
    await dragOnCanvas(page, [425, 470], [585, 610]);
    await tool('Arrow').click();
    await dragOnCanvas(page, [589, 235], [594, 540]);
    const arrow = canvas.locator('[data-kind=arrow] path').first();
    const first = { x: 585, y: 235 };
    const checkRail = async (x: number, y: number) => assert.deepEqual(await routePoints(arrow), [
      first, { x, y: first.y }, { x, y }, { x: 590, y },
    ]);
    const automaticRail = (await routePoints(arrow))[1].x;
    await checkRail(automaticRail, 540);
    await dragOnCanvas(page, [505, 540], [505, 460]);
    await checkRail(automaticRail, 460);

    const box = (await canvas.boundingBox())!;
    await page.mouse.click(box.x + automaticRail, box.y + (235 + 460) / 2);
    const handle = await canvas.locator('[data-elbow-segment="1"]').boundingBox();
    assert.ok(handle);
    const x = handle.x + handle.width / 2;
    const y = handle.y + handle.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 130, y, { steps: 6 });
    await page.mouse.up();
    const pinned = automaticRail + 130;
    await checkRail(pinned, 460);

    await page.mouse.move(box.x + 505, box.y + 460);
    await page.mouse.down();
    const screenshot = process.env.FROGSKETCH_E2E_ELBOW_SCREENSHOT;
    for (const target of [400, 236, 234, 180]) {
      await page.mouse.move(box.x + 505, box.y + target, { steps: 8 });
      await checkRail(pinned, target);
      if (target === 400 && screenshot) await page.screenshot({ path: screenshot });
    }
    await page.mouse.move(box.x + 505, box.y + 235, { steps: 8 });
    await page.mouse.up();
    const aligned = await routePoints(arrow);
    assert.deepEqual(aligned[0], first);
    assert.deepEqual(aligned.at(-1), { x: 590, y: 235 });
    assert.equal(Math.max(...aligned.map(point => point.x)), pinned);
    await dragOnCanvas(page, [505, 235], [505, 380]);
    await checkRail(pinned, 380);
    await page.keyboard.press('Control+z');
    assert.deepEqual(await routePoints(arrow), aligned);
  });
});

test('a connected shape snaps into alignment when dragged within a few pixels of a straight elbow', async () => {
  await withEditor(async page => {
    await page.setViewportSize({ width: 1050, height: 740 });
    const canvas = page.getByRole('application', { name: 'Drawing canvas' });
    const tool = (name: string) => page.getByRole('button', { name: name, exact: true });
    await tool('Rectangle').click();
    await page.getByRole('group', { name: 'Stroke width', exact: true }).waitFor();
    await dragOnCanvas(page, [315, 150], [450, 250]);
    await tool('Rectangle').click();
    await dragOnCanvas(page, [650, 220], [795, 320]);
    await tool('Arrow').click();
    await dragOnCanvas(page, [458, 200], [643, 270]);
    const arrow = canvas.locator('[data-kind=arrow] path').first();
    const before = await endpoints(arrow);
    assert.deepEqual(before, { start: { x: 455, y: 200 }, end: { x: 645, y: 270 } });
    await dragOnCanvas(page, [725, 270], [725, 203]);
    assert.deepEqual(await endpoints(arrow), { start: before.start, end: { x: 645, y: 200 } });
    assert.equal((await arrow.getAttribute('d'))?.match(/L/g)?.length, 1);
    await page.keyboard.press('Control+z');
    assert.deepEqual(await endpoints(arrow), before);
  });
});

test('hover exposes four ports and prefers a nearby one while keeping free edge attachment', async () => {
  await withEditor(async page => {
    await page.setViewportSize({ width: 1050, height: 740 });
    const canvas = page.getByRole('application', { name: 'Drawing canvas' });
    const { x, y } = (await canvas.boundingBox())!;
    const tool = (name: string) => page.getByRole('button', { name, exact: true });
    await tool('Rectangle').click();
    await page.getByRole('complementary', { name: 'Properties', exact: true }).getByRole('heading', { name: 'Rectangle', exact: true }).waitFor();
    await page.mouse.move(x + 550, y + 210);
    await page.mouse.down();
    await page.mouse.move(x + 710, y + 330, { steps: 5 });
    await page.mouse.up();
    await canvas.locator('[data-kind=rectangle]').waitFor();
    await tool('Arrow').click();
    await page.mouse.move(x + 538, y + 277);
    const ports = canvas.locator('[data-anchor-port]');
    await ports.first().waitFor();
    assert.deepEqual(await ports.evaluateAll(items => items.map(item => [
      item.getAttribute('data-anchor-port'), Number(item.getAttribute('cx')), Number(item.getAttribute('cy')),
    ])), [['top', 630, 210], ['right', 710, 270], ['bottom', 630, 330], ['left', 550, 270]]);
    assert.equal(await canvas.locator('[data-anchor-port][data-active="true"]').getAttribute('data-anchor-port'), 'left');

    await page.mouse.move(x + 275, y + 185);
    await page.mouse.down();
    await page.mouse.move(x + 538, y + 277, { steps: 5 });
    await page.mouse.up();
    const snapped = (await endpoints(canvas.locator('[data-kind=arrow]').first().locator('path').first())).end;
    assert.ok(Math.abs(snapped.x - 545) < 1 && Math.abs(snapped.y - 270) < 1);

    await tool('Arrow').click();
    await page.mouse.move(x + 538, y + 295);
    await ports.first().waitFor();
    assert.equal(await canvas.locator('[data-anchor-port][data-active="true"]').count(), 0);
    await page.mouse.move(x + 275, y + 400);
    await page.mouse.down();
    await page.mouse.move(x + 538, y + 295, { steps: 5 });
    await page.mouse.up();
    const free = (await endpoints(canvas.locator('[data-kind=arrow]').last().locator('path').first())).end;
    assert.ok(Math.abs(free.x - 538) < 1 && Math.abs(free.y - 295) < 1);
  });
});

test('arrow hover and both attachment ends agree at the visible edge of the proximity band', async () => {
  await withEditor(async page => {
    await page.setViewportSize({ width: 1100, height: 800 });
    const canvas = page.getByRole('application', { name: 'Drawing canvas' });
    const box = (await canvas.boundingBox())!;
    const tool = (name: string) => page.getByRole('button', { name, exact: true });
    await tool('Rectangle').click();
    await page.getByRole('group', { name: 'Stroke width', exact: true }).waitFor();
    await dragOnCanvas(page, [330, 130], [490, 290]);
    await tool('Rectangle').click();
    await dragOnCanvas(page, [680, 130], [840, 290]);
    await tool('Arrow').click();

    const ports = canvas.locator('[data-anchor-port]');
    await page.mouse.move(box.x + 521, box.y + 210);
    await ports.first().waitFor();
    await page.mouse.move(box.x + 522, box.y + 210);
    await ports.first().waitFor({ state: 'detached' });
    await page.mouse.move(box.x + 458, box.y + 210);
    await ports.first().waitFor({ state: 'detached' });

    await dragOnCanvas(page, [521, 210], [649, 210]);
    const arrows = canvas.locator('[data-kind=arrow] path');
    assert.deepEqual(await endpoints(arrows.first()), { start: { x: 495, y: 210 }, end: { x: 675, y: 210 } });
    await tool('Arrow').click();
    await dragOnCanvas(page, [522, 220], [648, 220]);
    assert.deepEqual(await endpoints(canvas.locator('[data-kind=arrow]').last().locator('path').first()), {
      start: { x: 522, y: 220 }, end: { x: 648, y: 220 },
    });
  });
});

test('an elbow exits a rectangle port outward and enters a diamond port along its axis', async () => {
  await withEditor(async (page, app, profile) => {
    await page.setViewportSize({ width: 1050, height: 740 });
    const canvas = page.getByRole('application', { name: 'Drawing canvas' });
    const { x, y } = (await canvas.boundingBox())!;
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button('Rectangle').click();
    await page.getByRole('complementary', { name: 'Properties', exact: true }).getByRole('heading', { name: 'Rectangle', exact: true }).waitFor();
    await page.mouse.move(x + 300, y + 145);
    await page.mouse.down();
    await page.mouse.move(x + 460, y + 265, { steps: 6 });
    await page.mouse.up();
    await button('Diamond').click();
    await page.mouse.move(x + 540, y + 465);
    await page.mouse.down();
    await page.mouse.move(x + 710, y + 605, { steps: 6 });
    await page.mouse.up();
    await button('Arrow').click();
    await page.mouse.move(x + 474, y + 205);
    await page.mouse.down();
    await page.mouse.move(x + 625, y + 451, { steps: 6 });
    await page.mouse.up();
    const line = canvas.locator('[data-kind=arrow] path').first();
    const samples = await line.evaluate(item => {
      const path = item as SVGPathElement;
      const length = path.getTotalLength();
      return [0, 3, length - 3, length].map(offset => {
        const point = path.getPointAtLength(offset).matrixTransform(path.getCTM()!);
        return { x: point.x, y: point.y };
      });
    });
    const [first, after, before, last] = samples;
    assert.ok(after.x > first.x + 2 && Math.abs(after.y - first.y) < 1, 'The elbow must leave the rectangle headed right');
    assert.ok(last.y > before.y + 2 && Math.abs(last.x - before.x) < 1, 'The elbow must reach the diamond headed down');
    assert.ok(Math.abs(first.x - 465) < 1 && Math.abs(last.x - 625) < 1 && Math.abs(last.y - 460) < 1);

    const original = await line.getAttribute('d');
    const handle = (await canvas.locator('[data-elbow-segment="0"]').boundingBox())!;
    const midpoint = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
    await page.mouse.move(midpoint.x, midpoint.y);
    await page.mouse.down();
    await page.mouse.move(midpoint.x, midpoint.y + 40, { steps: 6 });
    await page.mouse.up();
    assert.notEqual(await line.getAttribute('d'), original);
    assert.deepEqual(await endpoints(line), { start: first, end: last }, 'Bend edits leave both attachment endpoints fixed');

    const filename = path.join(profile, 'Edited elbow.rbbt');
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, filename);
    await page.keyboard.press('Control+Shift+s');
    await page.getByText('Saved Edited elbow.rbbt', { exact: true }).waitFor();
    const saved = await decodeDrawing(await readFile(filename), filename);
    const elbow = saved.elements.find(element => element.kind === 'arrow')!;
    assert.equal(elbow.startBinding?.elementId, saved.elements.find(element => element.kind === 'rectangle')?.id);
    assert.equal(elbow.endBinding?.elementId, saved.elements.find(element => element.kind === 'diamond')?.id);
    const points = elbow.points!;
    assert.ok(points.length > 3 && points.every((point, index) =>
      index === 0 || (point.x === points[index - 1].x) !== (point.y === points[index - 1].y)), 'The saved bends are nonzero orthogonal segments');
  });
});

test('each arrowhead opens the four legacy icons with Professional Triangle selected', async () => {
  await withEditor(async page => {
    await page.getByRole('button', { name: 'Arrow', exact: true }).click();
    const end = page.getByRole('button', { name: 'End arrowhead', exact: true });
    await end.click();
    const picker = page.getByRole('dialog', { name: 'End arrowhead', exact: true });
    const primary = picker.getByRole('group', { name: 'Standard arrowheads', exact: true });
    const names = (root: Locator) => root.getByRole('button').evaluateAll(items => items.map(item => item.getAttribute('aria-label')));
    assert.deepEqual(await names(primary), ['None', 'Arrow', 'Triangle', 'Triangle (outline)']);
    assert.equal(await primary.getByRole('button', { name: 'Triangle', exact: true }).getAttribute('aria-pressed'), 'true');
    assert.equal(await picker.getByRole('button', { name: 'Bar', exact: true }).count(), 0);
    await picker.getByRole('button', { name: 'More options', exact: true }).click();
    const advanced = picker.getByRole('group', { name: 'Additional arrowheads', exact: true });
    assert.deepEqual(await names(advanced), [
      'Circle', 'Circle (outline)', 'Diamond', 'Diamond (outline)', 'Bar', "Crow's foot (one)", "Crow's foot (many)", "Crow's foot (one or many)",
    ]);
    await picker.getByRole('button', { name: 'Bar', exact: true }).click();
    await page.keyboard.press('Escape');
    await picker.waitFor({ state: 'hidden' });
    assert.equal(await end.getAttribute('data-arrowhead'), 'bar');
    assert.ok(await end.evaluate(trigger => trigger === document.activeElement));
    await page.getByRole('button', { name: 'Start arrowhead', exact: true }).click();
    const start = page.getByRole('dialog', { name: 'Start arrowhead', exact: true });
    assert.equal(await start.getByRole('button', { name: 'None', exact: true }).getAttribute('aria-pressed'), 'true');
  });
});

test('drawing near a shape shows a magnetic anchor and keeps both arrow endpoints attached after movement and Undo', async () => {
  await withEditor(async page => {
    const canvas = page.getByRole('application', { name: 'Drawing canvas' });
    const { x, y } = (await canvas.boundingBox())!;
    const tool = (name: string) => page.getByRole('button', { name, exact: true });
    async function draw(name: string, a: [number, number], b: [number, number]) {
      await tool(name).click();
      await page.mouse.move(x + a[0], y + a[1]);
      await page.mouse.down();
      await page.mouse.move(x + b[0], y + b[1], { steps: 4 });
      await page.mouse.up();
    }
    await draw('Rectangle', [300, 150], [460, 250]);
    await draw('Rectangle', [650, 230], [810, 330]);
    const rectangles = canvas.locator('[data-kind=rectangle]');
    const first = (await rectangles.first().getAttribute('data-element-id'))!;
    const second = (await rectangles.last().getAttribute('data-element-id'))!;
    await tool('Arrow').click();
    await page.mouse.move(x + 500, y + 200);
    assert.equal(await canvas.locator('[data-binding-target]').count(), 0, 'A distant shape should not highlight');
    await page.mouse.move(x + 480, y + 200);
    await canvas.locator('[data-binding-target="' + first + '"]').waitFor();
    await page.mouse.down();
    await page.mouse.move(x + 633, y + 280, { steps: 6 });
    const targetHint = canvas.locator('[data-binding-target="' + second + '"]');
    await targetHint.waitFor();
    await targetHint.locator('[data-binding-port]').waitFor();
    const arrow = canvas.locator('[data-kind=arrow] path').first();
    const preview = await endpoints(arrow);
    assert.ok(Math.abs(preview.end.x - 645) < 2);
    await page.mouse.up();
    await targetHint.waitFor({ state: 'hidden' });
    const attached = await endpoints(arrow);
    assert.ok(Math.abs(attached.start.x - 465) < 2);
    assert.ok(Math.abs(attached.end.x - 645) < 2);
    await page.mouse.move(x + 720, y + 280);
    await page.mouse.down();
    await page.mouse.move(x + 755, y + 330, { steps: 4 });
    await page.mouse.up();
    const moved = await endpoints(arrow);
    assert.ok(Math.abs(moved.start.x - attached.start.x) < 2 && Math.abs(moved.start.y - attached.start.y) < 2);
    assert.ok(Math.abs(moved.end.x - attached.end.x - 35) < 2 && Math.abs(moved.end.y - attached.end.y - 50) < 2);
    await page.keyboard.press('Control+z');
    assert.deepEqual(await endpoints(arrow), attached);

    await page.mouse.click(x + 725, y + 280);
    await page.getByText('Position and size', { exact: true }).click();
    const rotation = page.getByLabel('Rotation (°)', { exact: true });
    await rotation.fill('30');
    await rotation.press('Enter');
    const rotated = await endpoints(arrow);
    assert.ok(Math.abs(rotated.end.x - (730 - 85 * Math.cos(Math.PI / 6))) < 1.5);
    assert.ok(Math.abs(rotated.end.y - 237.5) < 1.5, 'Rotating a connected shape rotates the port as well');
    await page.keyboard.press('Control+z');
    assert.deepEqual(await endpoints(arrow), attached);
  });
});

test('dragging a connector endpoint rebinds to the actual rotated outline, then detaches when dragged away', async () => {
  await withEditor(async page => {
    const canvas = page.getByRole('application', { name: 'Drawing canvas' });
    const { x, y } = (await canvas.boundingBox())!;
    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    await page.mouse.move(x + 650, y + 265);
    await page.mouse.down();
    await page.mouse.move(x + 790, y + 365, { steps: 5 });
    await page.mouse.up();
    await page.getByText('Position and size', { exact: true }).click();
    const rotation = page.getByLabel('Rotation (°)', { exact: true });
    await rotation.fill('30');
    await rotation.press('Enter');
    const box = canvas.locator('[data-kind=rectangle]');
    const target = (await box.getAttribute('data-element-id'))!;
    await page.getByRole('button', { name: 'Arrow', exact: true }).click();
    await page.mouse.move(x + 370, y + 165);
    await page.mouse.down();
    await page.mouse.move(x + 565, y + 165, { steps: 5 });
    await page.mouse.up();
    await page.keyboard.down('Control');
    await page.mouse.dblclick(x + 460, y + 165);
    await page.keyboard.up('Control');
    const endpoint = canvas.locator('[data-point-index]').last();
    const handle = (await endpoint.boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();

    const cosine = Math.cos(Math.PI / 6);
    await page.mouse.move(x + 720 - 91 * cosine, y + 315 - 91 / 2, { steps: 6 });
    await canvas.locator('[data-binding-target="' + target + '"]').waitFor();
    await page.mouse.up();
    const arrow = canvas.locator('[data-kind=arrow] path').first();
    const attached = await endpoints(arrow);
    assert.ok(Math.abs(attached.end.x - (720 - 75 * cosine)) < 1.5);
    assert.ok(Math.abs(attached.end.y - (315 - 75 / 2)) < 1.5);
    const nextHandle = (await endpoint.boundingBox())!;
    await page.mouse.move(nextHandle.x + nextHandle.width / 2, nextHandle.y + nextHandle.height / 2);
    await page.mouse.down();
    await page.mouse.move(x + 595, y + 450, { steps: 7 });
    await page.mouse.up();
    const detached = await endpoints(arrow);
    assert.ok(Math.abs(detached.end.x - 595) < 2 && Math.abs(detached.end.y - 450) < 2);
    await page.mouse.move(x + 721, y + 315);
    await page.mouse.down();
    await page.mouse.move(x + 751, y + 345, { steps: 6 });
    await page.mouse.up();
    assert.deepEqual(await endpoints(arrow), detached, 'Moving the old target cannot pull a detached endpoint');
  });
});

test('an imported Dot stays serialized without becoming a picker choice', async () => {
  await withEditor(async (page, app, profile) => {
    const filename = path.join(profile, 'Older drawing.rbbt');
    const scene = emptyScene();
    scene.elements.push(makeElement('arrow', scene.mode, { x: 365, y: 175, width: 200, height: 0 }, {
      points: [{ x: 0, y: 0 }, { x: 200, y: 0 }],
      style: { ...modeStyle(scene.mode), endHead: 'dot' },
    }));
    await writeFile(filename, encodeDrawing(scene, 'rbbt'), 'utf8');
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
    }, filename);

    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Open…', exact: true }).click();
    const canvas = page.getByRole('application', { name: 'Drawing canvas' });
    await canvas.locator('[data-kind=arrow] path').first().waitFor({ state: 'attached' });
    const { x, y } = (await canvas.boundingBox())!;
    await page.mouse.click(x + 455, y + 175);
    const end = page.getByRole('button', { name: 'End arrowhead', exact: true });
    assert.equal(await end.getAttribute('data-arrowhead'), 'dot');
    await end.click();
    const picker = page.getByRole('dialog', { name: 'End arrowhead', exact: true });
    await picker.getByRole('button', { name: 'More options', exact: true }).click();
    assert.equal(await picker.getByRole('button', { name: 'Dot', exact: true }).count(), 0);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Stroke #994a55', exact: true }).click();
    await page.keyboard.press('Control+s');
    await page.getByText('Saved Older drawing.rbbt', { exact: true }).waitFor();
    const reopened = await decodeDrawing(await readFile(filename), filename);
    assert.equal(reopened.elements[0].style.stroke, '#994a55');
    assert.equal(reopened.elements[0].style.endHead, 'dot');
  });
});
