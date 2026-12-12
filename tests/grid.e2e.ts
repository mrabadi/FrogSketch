import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { _electron as electron } from 'playwright';

test('visible grid dots match snapping coordinates at default zoom and after zooming and panning', async () => {
  const profile = await mkdtemp(path.join(tmpdir(), 'frogsketch-grid-'));
  try {
    const app = await electron.launch({
      args: [`--user-data-dir=${profile}`, process.env.FROGSKETCH_E2E_APP ?? '.'],
      env: { ...process.env, FROGSKETCH_USER_DATA: profile },
    });
    try {
      const page = await app.firstWindow();
      page.setDefaultTimeout(4000);
      await page.setViewportSize({ width: 1024, height: 700 });
      const canvas = page.getByRole('application', { name: 'Drawing canvas' });
      await page.getByRole('button', { name: 'View', exact: true }).click();
      await page.getByRole('menuitemcheckbox', { name: 'Grid', exact: true }).click();

      async function assertDotAtSnappedPoint() {
        const sample = await canvas.evaluate(element => {
          const bounds = element.getBoundingClientRect();
          const transform = element.querySelector('g')!.transform.baseVal;
          const pan = transform.getItem(0).matrix;
          const zoom = transform.getItem(1).matrix.a;
          // Every other snap point is also visible when zooming far out.
          const sampleX = Math.round((bounds.width / 2 - pan.e) / zoom / 40) * 40;
          const sampleY = Math.round((bounds.height / 2 - pan.f) / zoom / 40) * 40;
          return {
            x: Math.floor(bounds.x + pan.e + sampleX * zoom),
            y: Math.floor(bounds.y + pan.f + sampleY * zoom),
            zoom, panX: pan.e, panY: pan.f,
          };
        });
        const screenshot = await page.screenshot({ scale: 'css' });
        const hasDot = await app.evaluate(({ nativeImage }, { x, y, png }) => {
          const image = nativeImage.createFromBuffer(Buffer.from(png, 'base64'));
          const { width } = image.getSize();
          const pixels = image.toBitmap();
          return [-1, 0, 1].some(row => [-1, 0, 1].some(column => {
            const offset = ((y + row) * width + x + column) * 4;
            return pixels[offset] + pixels[offset + 1] + pixels[offset + 2] < 735;
          }));
        }, { x: sample.x, y: sample.y, png: screenshot.toString('base64') });
        assert.ok(hasDot, `Expected a visible dot at snapped screen coordinate ${sample.x}, ${sample.y} at ${sample.zoom}× zoom`);
        return sample;
      }

      const initial = await assertDotAtSnappedPoint();
      assert.equal(initial.zoom, 1);
      await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
      const center = (await canvas.boundingBox())!;
      await page.mouse.move(center.x + 480, center.y + 300);
      await page.mouse.down({ button: 'middle' });
      await page.mouse.move(center.x + 537, center.y + 337, { steps: 5 });
      await page.mouse.up({ button: 'middle' });
      const adjusted = await assertDotAtSnappedPoint();
      assert.notEqual(adjusted.zoom, initial.zoom);
      assert.notEqual(adjusted.panX, initial.panX);
      assert.notEqual(adjusted.panY, initial.panY);

      const zoomOut = page.getByRole('button', { name: 'Zoom out', exact: true });
      for (let step = 0; step < 11; step++) await zoomOut.click();
      const reduced = await assertDotAtSnappedPoint();
      assert.ok(reduced.zoom < 0.25);
    } finally {
      await app.evaluate(({ app: desktop }) => desktop.exit(0)).catch(() => {});
      await app.close().catch(() => {});
    }
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
});
