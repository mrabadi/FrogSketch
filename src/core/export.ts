import { boundsOf, rotated, selectedElements, type Bounds, type Head, type Point, type Scene, type SceneElement } from './scene';

export type ExportOptions = {
  ids?: ReadonlySet<string>;
  padding?: number;
  background?: boolean;
  scale?: number;
  embedScene?: boolean;
};

export function arrowSize(element: SceneElement): number {
  return Math.max(9, element.style.strokeWidth * 4);
}

function arrowHeadBounds(element: SceneElement, head: Head, tip: Point, neighbor: Point): Bounds | null {
  if (head === 'none') return null;
  const radius = arrowSize(element);
  const half = radius * (head === 'dot' ? 0.25 : 0.43);
  const length = head === 'bar' || head === 'crowfoot_one' ? 1 :
    head === 'circle' || head === 'circle_outline' || head === 'dot' ? half * 2 : radius;
  const angle = Math.atan2(tip.y - neighbor.y, tip.x - neighbor.x);
  const marks = head === 'arrow' || head === 'triangle' || head === 'triangle_outline'
    ? [{ x: 0, y: 0 }, { x: -length, y: -half }, { x: -length, y: half }]
    : [{ x: 0, y: -half }, { x: 0, y: half }, { x: -length, y: -half }, { x: -length, y: half }];
  const points = marks.map((mark) => {
    const local = rotated(mark, { x: 0, y: 0 }, angle);
    return { x: local.x + tip.x, y: local.y + tip.y };
  });
  return boundsOf([{ ...element, points }]);
}

function paintedBounds(element: SceneElement): Bounds {
  const bounds = boundsOf([element])!;
  const outline = element.kind === 'image' || element.kind === 'text' ? 0 :
    element.style.stroke === 'transparent' ? 0 : element.style.strokeWidth / 2;
  const outset = outline + element.style.roughness * (outline ? 3.5 : 0);
  const top = element.kind === 'frame' && element.name ? outset + 18 : outset;
  let left = bounds.x - outset;
  let above = bounds.y - top;
  let right = bounds.x + bounds.width + outset;
  let bottom = bounds.y + bounds.height + outset;
  if (element.kind === 'arrow' || element.kind === 'line') {
    const points = element.points ?? [{ x: 0, y: 0 }, { x: element.width, y: element.height }];
    const first = points[0];
    const last = points.at(-1);
    if (first && last) {
      const next = points.find((point) => point.x !== first.x || point.y !== first.y) ?? last;
      const previous = points.findLast((point) => point.x !== last.x || point.y !== last.y) ?? first;
      const heads = [arrowHeadBounds(element, element.style.startHead, first, next),
        arrowHeadBounds(element, element.style.endHead, last, previous)];
      for (const head of heads) {
        if (!head) continue;
        left = Math.min(left, head.x - outline);
        above = Math.min(above, head.y - outline);
        right = Math.max(right, head.x + head.width + outline);
        bottom = Math.max(bottom, head.y + head.height + outline);
      }
    }
  }
  return { x: left, y: above, width: right - left, height: bottom - above };
}

export function exportLayout(scene: Scene, options: ExportOptions) {
  const elements = (options.ids ? selectedElements(scene, options.ids) : scene.elements)
    .filter((element) => element.style.opacity > 0);
  if (!elements.length) throw new Error('Draw or select something to export.');
  const padding = Math.max(0, Math.min(2048, Math.round(options.padding ?? 0)));
  const scale = Math.min(3, Math.max(1, Math.round(options.scale ?? 1)));
  if (!Number.isFinite(padding) || !Number.isFinite(scale)) throw new Error('Use a valid padding and scale.');

  const regions = elements.map(paintedBounds);
  const x = Math.floor(regions.reduce((min, region) => Math.min(min, region.x), Infinity) - padding);
  const y = Math.floor(regions.reduce((min, region) => Math.min(min, region.y), Infinity) - padding);
  const right = Math.ceil(regions.reduce((max, region) => Math.max(max, region.x + region.width), -Infinity) + padding);
  const bottom = Math.ceil(regions.reduce((max, region) => Math.max(max, region.y + region.height), -Infinity) + padding);
  const bounds = { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) };
  const width = bounds.width * scale;
  const height = bounds.height * scale;
  if (width > 16384 || height > 16384 || width * height > 25_000_000 || !Number.isFinite(width * height)) {
    throw new Error('This export is too large. Reduce the scale or select fewer objects.');
  }
  return { bounds, width, height, elements };
}
