import { makeElement, modeStyle, type Mode, type Point, type SceneElement, type Style } from './scene';

export type ChartData = { title: string; labels: string[]; values: number[] };
export type ChartType = 'bar' | 'line';

function number(cell: string): number | null {
  const value = cell.trim().replace(/[$€£¥%,]/g, '');
  if (!/^[-+]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseRow(line: string, separator: string): string[] {
  const result: string[] = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < line.length; index++) {
    const character = line[index];
    if (character === '"' && quoted && line[index + 1] === '"') {
      index++;
      current += '"';
    } else if (character === '"') {
      quoted = !quoted;
    } else if (character === separator && !quoted) {
      result.push(current.trim());
      current = '';
    } else {
      current += character;
    }
  }
  return [...result, current.trim()];
}

export function parseChartData(text: string): ChartData | null {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2 || lines.length > 120 || text.length > 16_000) return null;
  const separator = text.includes('\t') ? '\t' : ',';
  let rows = lines.map((line) => parseRow(line, separator));
  let columns = rows[0].length;
  if (rows.some((row) => row.length !== columns)) return null;
  if (columns > 2 && rows.length === 2) {
    rows = rows[0].map((cell, index) => [cell, rows[1][index]]);
    columns = 2;
  }
  if (columns > 2) return null;
  const numeric = (index: number) => rows.slice(1).every((row) => number(row[index]) !== null);
  const valueIndex = columns === 2 && numeric(1) ? 1 : numeric(0) ? 0 : -1;
  if (valueIndex < 0) return null;
  const header = number(rows[0][valueIndex]) === null;
  const data = header ? rows.slice(1) : rows;
  if (data.length < 2) return null;
  return {
    title: header ? rows[0][valueIndex] : '',
    labels: data.map((row, index) => columns === 2 ? row[1 - valueIndex] : String(index + 1)),
    values: data.map((row) => number(row[valueIndex])!),
  };
}

export function chartElements(data: ChartData, mode: Mode, at: Point, type: ChartType): SceneElement[] {
  const group = crypto.randomUUID();
  const defaultStyle = { ...modeStyle(mode), endHead: 'none' as const };
  const tint = mode === 'professional' ? '#77a28b' : '#40c057';
  const height = 220;
  const step = 62;
  const padding = 32;
  const left = at.x + padding;
  const top = at.y + (data.title ? 46 : 8);
  const width = step * data.values.length;
  const minimum = Math.min(0, ...data.values);
  const maximum = Math.max(0, ...data.values);
  const range = maximum - minimum || 1;
  const position = (value: number) => top + height * (maximum - value) / range;
  const zero = position(0);
  const elements: SceneElement[] = [];

  function line(points: Point[], style: Partial<Style> = {}) {
    const x = Math.min(...points.map((point) => point.x));
    const y = Math.min(...points.map((point) => point.y));
    elements.push(makeElement('line', mode, {
      x, y, width: Math.max(...points.map((point) => point.x)) - x,
      height: Math.max(...points.map((point) => point.y)) - y,
    }, { groupIds: [group], points: points.map((point) => ({ x: point.x - x, y: point.y - y })),
      style: { ...defaultStyle, ...style, arrowStyle: 'sharp' } }));
  }

  function text(label: string, x: number, y: number, width: number, size = 13) {
    elements.push(makeElement('text', mode, { x, y, width, height: size * 1.25 }, {
      text: label, groupIds: [group], style: { ...defaultStyle, textAlign: 'center', fontSize: size },
    }));
  }

  line([{ x: left, y: top }, { x: left, y: top + height }], { opacity: 45, strokeWidth: 1 });
  line([{ x: left, y: zero }, { x: left + width, y: zero }], { opacity: 45, strokeWidth: 1 });
  if (data.title) text(data.title, left, at.y, width, 22);
  const chartPoints: Point[] = [];
  data.values.forEach((value, index) => {
    const x = left + step * index + step / 2;
    const y = position(value);
    text(data.labels[index].slice(0, 12), x - step / 2, top + height + 13, step);
    text(String(value), x - step / 2, y + (value < 0 ? 5 : -21), step);
    if (type === 'bar' && value !== 0) {
      elements.push(makeElement('rectangle', mode, { x: x - 17, y: Math.min(y, zero), width: 34, height: Math.abs(y - zero) }, {
        groupIds: [group], style: { ...defaultStyle, fill: tint, stroke: tint },
      }));
    }
    if (type === 'line') {
      chartPoints.push({ x, y });
      elements.push(makeElement('ellipse', mode, { x: x - 3, y: y - 3, width: 6, height: 6 }, {
        groupIds: [group], style: { ...defaultStyle, fill: tint, stroke: tint },
      }));
    }
  });
  if (type === 'line') line(chartPoints, { stroke: tint });
  return elements;
}
