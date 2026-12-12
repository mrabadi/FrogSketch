import { boundsOf, duplicateElements, editableSelection, ExactSelection, makeElement, moveElements, reflowArrowBindings, rotated, selectedElements } from '../core/scene';
import type { Bounds, Mode, Point, Scene, SceneElement, Style } from '../core/scene';

export function withSelection(scene: Scene, selection: ReadonlySet<string>, update: (element: SceneElement) => SceneElement,
  { allowLocked = false } = {}) {
  const chosen = allowLocked ? selectedElements(scene, selection) : editableSelection(scene, selection);
  if (!chosen.length) return scene;
  const ids = new Set(chosen.map(element => element.id));
  const elements = scene.elements.map(element => ids.has(element.id) ? update(element) : element);
  return elements.some((element, index) => element !== scene.elements[index]) ? { ...scene, elements } : scene;
}

export function withoutElements(scene: Scene, selection: ReadonlySet<string>) {
  const ids = new Set(editableSelection(scene, selection).map(element => element.id));
  if (!ids.size) return scene;
  return { ...scene, elements: scene.elements.filter(element => !ids.has(element.id)).map(element => ({
    ...element,
    containerId: element.containerId && ids.has(element.containerId) ? undefined : element.containerId,
    startBinding: element.startBinding && ids.has(element.startBinding.elementId) ? undefined : element.startBinding,
    endBinding: element.endBinding && ids.has(element.endBinding.elementId) ? undefined : element.endBinding,
  })) };
}

export function appendCopy(scene: Scene, incoming: SceneElement[], files: Scene['files'], point?: Point) {
  const initial = boundsOf(incoming);
  const delta = initial && point ? { x: point.x - initial.x, y: point.y - initial.y } : { x: 18, y: 18 };
  const cloned = duplicateElements({ ...scene, elements: incoming, files }, new Set(incoming.map(element => element.id)), delta).elements.slice(incoming.length);
  return { ...scene, elements: [...scene.elements, ...cloned], files: { ...scene.files, ...files } };
}

export function orderElements(scene: Scene, selection: ReadonlySet<string>, direction: 'front' | 'forward' | 'back' | 'backward') {
  const chosen = editableSelection(scene, selection);
  if (!chosen.length) return scene;
  const ids = new Set(chosen.map(element => element.id));
  const rest = scene.elements.filter(element => !ids.has(element.id));
  if (direction === 'front') return { ...scene, elements: [...rest, ...chosen] };
  if (direction === 'back') return { ...scene, elements: [...chosen, ...rest] };

  const elements = [...scene.elements];
  if (direction === 'forward') {
    for (let index = elements.length - 2; index >= 0; index--) {
      if (ids.has(elements[index].id) && !ids.has(elements[index + 1].id)) [elements[index], elements[index + 1]] = [elements[index + 1], elements[index]];
    }
  } else {
    for (let index = 1; index < elements.length; index++) {
      if (ids.has(elements[index].id) && !ids.has(elements[index - 1].id)) [elements[index], elements[index - 1]] = [elements[index - 1], elements[index]];
    }
  }
  return { ...scene, elements };
}

type Alignment = 'left' | 'x-center' | 'right' | 'top' | 'y-center' | 'bottom';
function arrangementUnits(scene: Scene, selection: ReadonlySet<string>) {
  const chosen = editableSelection(scene, selection);
  const exact = selection instanceof ExactSelection;
  const parents = new Map(chosen.map(element => [element.id, element.id]));
  const groupOwners = new Map<string, string>();
  function root(id: string): string {
    const parent = parents.get(id)!;
    if (parent === id) return id;
    const leader = root(parent);
    parents.set(id, leader);
    return leader;
  }
  for (const element of chosen) {
    const neighbors = [element.containerId];
    if (!exact) {
      for (const group of element.groupIds) {
        const owner = groupOwners.get(group);
        if (owner) neighbors.push(owner);
        else groupOwners.set(group, element.id);
      }
    }
    for (const other of neighbors) {
      if (other && parents.has(other)) parents.set(root(element.id), root(other));
    }
  }

  const groups = new Map<string, SceneElement[]>();
  for (const element of chosen) {
    const key = root(element.id);
    const members = groups.get(key);
    if (members) members.push(element);
    else groups.set(key, [element]);
  }
  return [...groups.values()].map((elements) => {
    const ids = new ExactSelection(elements.map(element => element.id));
    const outer = elements.filter(element => !(element.containerId && ids.has(element.containerId)));
    return { ids, bounds: boundsOf(outer.length ? outer : elements)! };
  });
}

export function arrangeableObjectCount(scene: Scene, selection: ReadonlySet<string>): number {
  return arrangementUnits(scene, selection).length;
}

export function arrangementBounds(scene: Scene, selection: ReadonlySet<string>) {
  return arrangementUnits(scene, selection).map(unit => unit.bounds);
}

export function selectionSpacing(scene: Scene, selection: ReadonlySet<string>) {
  const bounds = arrangementBounds(scene, selection);
  if (bounds.length < 2) return null;
  function measure(axis: 'x' | 'y') {
    const size = axis === 'x' ? 'width' : 'height';
    const sorted = [...bounds].sort((left, right) => left[axis] - right[axis]);
    const gaps = sorted.slice(1).map((box, index) => box[axis] - (sorted[index][axis] + sorted[index][size]));
    const first = gaps[0];
    return gaps.every(gap => gap >= 0 && Math.abs(gap - first) < 1e-6) ? first : undefined;
  }
  return { x: measure('x'), y: measure('y') };
}

export function alignElements(scene: Scene, selection: ReadonlySet<string>, align: Alignment) {
  const units = arrangementUnits(scene, selection);
  if (units.length < 2) return scene;
  const left = Math.min(...units.map(unit => unit.bounds.x));
  const top = Math.min(...units.map(unit => unit.bounds.y));
  const right = Math.max(...units.map(unit => unit.bounds.x + unit.bounds.width));
  const bottom = Math.max(...units.map(unit => unit.bounds.y + unit.bounds.height));
  const bounds = { x: left, y: top, width: right - left, height: bottom - top };
  const edges: Record<Alignment, (bounds: Bounds) => number> = {
    left: box => box.x, 'x-center': box => box.x + box.width / 2, right: box => box.x + box.width,
    top: box => box.y, 'y-center': box => box.y + box.height / 2, bottom: box => box.y + box.height,
  };
  const horizontal = ['left', 'x-center', 'right'].includes(align);
  let result = scene;
  for (const unit of units) {
    const shift = edges[align](bounds) - edges[align](unit.bounds);
    result = moveElements(result, unit.ids, { x: horizontal ? shift : 0, y: horizontal ? 0 : shift });
  }
  return result;
}

export function distributeElements(scene: Scene, selection: ReadonlySet<string>, axis: 'x' | 'y', spacing?: number) {
  const sorted = arrangementUnits(scene, selection).sort((left, right) => left.bounds[axis] - right.bounds[axis]);
  if (sorted.length < (spacing === undefined ? 3 : 2)) return scene;
  if (spacing !== undefined && (!Number.isFinite(spacing) || spacing < 0)) return scene;
  const size = axis === 'x' ? 'width' : 'height';
  const first = sorted[0].bounds;
  const last = sorted.at(-1)!.bounds;
  const occupied = sorted.reduce((total, unit) => total + unit.bounds[size], 0);
  const gap = spacing ?? (last[axis] + last[size] - first[axis] - occupied) / (sorted.length - 1);
  let next = first[axis];
  let result = scene;
  for (const unit of sorted) {
    const shift = next - unit.bounds[axis];
    if (!Number.isFinite(shift)) return scene;
    result = moveElements(result, unit.ids, { x: axis === 'x' ? shift : 0, y: axis === 'y' ? shift : 0 });
    next += unit.bounds[size] + gap;
  }
  return result;
}

export function flipElements(scene: Scene, selection: ReadonlySet<string>, axis: 'x' | 'y') {
  const chosen = editableSelection(scene, selection);
  const box = boundsOf(chosen);
  if (!box) return scene;
  const size = axis === 'x' ? 'width' : 'height';
  const reflected = withSelection(scene, selection, element => ({
    ...element,
    [axis]: box[axis] * 2 + box[size] - element[axis] - element[size],
    angle: -element.angle,
    points: element.points?.map(point => ({ ...point, [axis]: element[size] - point[axis] })),
    elbowWaypoints: element.elbowWaypoints?.map(point => ({ ...point, [axis]: element[size] - point[axis] })),
    imageScale: element.kind === 'image' ? [axis === 'x' ? -(element.imageScale?.[0] ?? 1) : element.imageScale?.[0] ?? 1, axis === 'y' ? -(element.imageScale?.[1] ?? 1) : element.imageScale?.[1] ?? 1] : element.imageScale,
  }));
  return reflowArrowBindings(scene, reflected, { axis, ids: new Set(chosen.map(element => element.id)) });
}

export function resizeElements(scene: Scene, selection: ReadonlySet<string>, original: Bounds, resized: Bounds) {
  if (original.x === resized.x && original.y === resized.y && original.width === resized.width && original.height === resized.height) return scene;
  const xScale = resized.width / Math.max(1, original.width);
  const yScale = resized.height / Math.max(1, original.height);
  const resizedScene = withSelection(scene, selection, element => ({
    ...element,
    x: resized.x + (element.x - original.x) * xScale,
    y: resized.y + (element.y - original.y) * yScale,
    width: element.width * xScale,
    height: element.height * yScale,
    points: element.points?.map(point => ({ x: point.x * xScale, y: point.y * yScale })),
    elbowWaypoints: element.elbowWaypoints?.map(point => ({ x: point.x * xScale, y: point.y * yScale })),
  }));
  return reflowArrowBindings(scene, resizedScene);
}

export function rotateElements(scene: Scene, selection: ReadonlySet<string>, pivot: Point, rotation: number) {
  if (!rotation) return scene;
  const rotatedScene = withSelection(scene, selection, element => {
    const center = rotated({ x: element.x + element.width / 2, y: element.y + element.height / 2 }, pivot, rotation);
    return { ...element, x: center.x - element.width / 2, y: center.y - element.height / 2, angle: element.angle + rotation };
  });
  return reflowArrowBindings(scene, rotatedScene);
}

export function textMeasure(style: Style) {
  const context = document.createElement('canvas').getContext('2d');
  if (context) context.font = style.fontSize + 'px "' + style.fontFamily.replaceAll('"', '') + '", sans-serif';
  return (line: string) => context?.measureText(line).width ?? line.length * style.fontSize * 0.58;
}

export function textElement(mode: Mode, content: string, at: Point, style: Style, existing?: SceneElement): SceneElement {
  const font = existing?.style ?? style;
  const lines = content.split(/\r?\n/);
  const measure = textMeasure(font);
  const width = lines.reduce((maximum, line) => Math.max(maximum, measure(line)), 12);
  const height = font.fontSize * (existing?.lineHeight ?? 1.25) * lines.length;
  const element = makeElement('text', mode, { ...at, width, height }, { style: font, text: content });
  return existing ? { ...existing, text: content, width, height } : element;
}

export function imageData(bytes: Uint8Array, mime: string): Promise<{ dataURL: string; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the image.'));
    reader.onload = () => {
      const dataURL = String(reader.result);
      const image = new Image();
      image.onload = () => resolve({ dataURL, width: image.naturalWidth, height: image.naturalHeight });
      image.onerror = () => reject(new Error('Choose a supported image file.'));
      image.src = dataURL;
    };
    reader.readAsDataURL(new Blob([bytes.slice().buffer as ArrayBuffer], { type: mime }));
  });
}
