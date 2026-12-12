import type { Bounds } from './scene';

export type GapGuide = { axis: 'x' | 'y'; from: number; to: number; cross: number };
type GapMatch = { offset: number; guides: GapGuide[] };

const directions = [
  { axis: 'x', size: 'width', cross: 'y', breadth: 'height' },
  { axis: 'y', size: 'height', cross: 'x', breadth: 'width' },
] as const;

export function matchSpacingGaps(moved: Bounds, anchors: readonly Bounds[], tolerance: number) {
  const matches: Partial<Record<'x' | 'y', GapMatch>> = {};
  for (const { axis, size, cross, breadth } of directions) {
    const lane = anchors.filter(box => box[cross] < moved[cross] + moved[breadth] &&
      box[cross] + box[breadth] > moved[cross]).sort((a, b) => a[axis] - b[axis]);
    let nearest = tolerance;
    for (let index = 1; index < lane.length; index++) {
      const first = lane[index - 1];
      const second = lane[index];
      const overlapStart = Math.max(first[cross], second[cross], moved[cross]);
      const overlapEnd = Math.min(first[cross] + first[breadth], second[cross] + second[breadth], moved[cross] + moved[breadth]);
      const firstEnd = first[axis] + first[size];
      const secondEnd = second[axis] + second[size];
      const gap = second[axis] - firstEnd;
      if (gap <= 0 || overlapStart >= overlapEnd) continue;

      const span = moved[size];
      const center = firstEnd + (gap - span) / 2;
      const candidates = [
        { start: first[axis] - gap - span, intervals: [[first[axis] - gap, first[axis]], [firstEnd, second[axis]]] },
        { start: secondEnd + gap, intervals: [[firstEnd, second[axis]], [secondEnd, secondEnd + gap]] },
      ];
      if (gap > span) candidates.push({ start: center, intervals: [[firstEnd, center], [center + span, second[axis]]] });
      for (const { start, intervals } of candidates) {
        const offset = start - moved[axis];
        if (Math.abs(offset) > nearest || lane.some(box => box[axis] < start + span && box[axis] + box[size] > start)) continue;
        nearest = Math.abs(offset);
        matches[axis] = {
          offset,
          guides: intervals.map(([from, to]) => ({ axis, from, to, cross: (overlapStart + overlapEnd) / 2 })),
        };
      }
    }
  }
  return matches;
}
