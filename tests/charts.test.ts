import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as charts from '../src/core/charts';
import { emptyScene } from '../src/core/scene';

test('Pasted spreadsheet cells produce grouped editable bars and lines with a shared zero baseline', () => {
  assert.equal(typeof Reflect.get(charts, 'parseChartData'), 'function', 'Numeric clipboard data must be chartable');
  const data = charts.parseChartData('Quarter\tChange\nQ1\t-3\nQ2\t6\nQ3\t0');
  assert.deepEqual(data, { title: 'Change', labels: ['Q1', 'Q2', 'Q3'], values: [-3, 6, 0] });
  assert.equal(charts.parseChartData('Hi\nBye'), null);
  const scene = emptyScene();
  assert.ok(data);
  const bars = charts.chartElements(data, scene.mode, { x: 10, y: 20 }, 'bar');
  const [down, up] = bars.filter((element) => element.kind === 'rectangle');
  assert.equal(down.y, up.y + up.height);
  assert.ok(Math.abs(down.height - up.height / 2) < 1e-10);
  assert.ok(bars.every((element) => element.groupIds[0] === down.groupIds[0]));
  const line = charts.chartElements(data, scene.mode, { x: 10, y: 20 }, 'line');
  assert.ok(line.some((element) => element.points?.length === 3));
});
