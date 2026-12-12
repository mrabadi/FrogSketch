import { boundsOf, duplicateElements, makeElement, moveElements, rotated, selectedElements } from '../core/scene';
import type { Bounds, Mode, Point, Scene, SceneElement, Style } from '../core/scene';

export function withSelection(scene: Scene, selection: ReadonlySet<string>, update: (element: SceneElement) => SceneElement) {
  const ids = new Set(selectedElements(scene, selection).map(element => element.id));
  return { ...scene, elements: scene.elements.map(element => ids.has(element.id) ? update(element) : element) };
}

export function withoutElements(scene: Scene, selection: ReadonlySet<string>) {
  const ids = new Set(selectedElements(scene, selection).map(element => element.id));
  return { ...scene, elements: scene.elements.filter(element => !ids.has(element.id)).map(element => ({
    ...element,
    frameId: element.frameId && ids.has(element.frameId) ? undefined : element.frameId,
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
  const chosen = selectedElements(scene, selection);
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
export function alignElements(scene: Scene, selection: ReadonlySet<string>, align: Alignment) {
  const chosen = selectedElements(scene, selection);
  const bounds = boundsOf(chosen);
  if (!bounds) return scene;
  const edges: Record<Alignment, (bounds: Bounds) => number> = {
    left: box => box.x, 'x-center': box => box.x + box.width / 2, right: box => box.x + box.width,
    top: box => box.y, 'y-center': box => box.y + box.height / 2, bottom: box => box.y + box.height,
  };
  const horizontal = ['left', 'x-center', 'right'].includes(align);
  let result = scene;
  for (const element of chosen) {
    const box = boundsOf([element]);
    if (!box) continue;
    const shift = edges[align](bounds) - edges[align](box);
    result = moveElements({ ...result, elements: result.elements.map(item => item.id === element.id ? { ...item, groupIds: [] } : item) }, new Set([element.id]), { x: horizontal ? shift : 0, y: horizontal ? 0 : shift });
  }
  return { ...result, elements: result.elements.map(element => ({ ...element, groupIds: scene.elements.find(item => item.id === element.id)?.groupIds ?? [] })) };
}

export function distributeElements(scene: Scene, selection: ReadonlySet<string>, axis: 'x' | 'y') {
  const sorted = selectedElements(scene, selection).sort((left, right) => left[axis] - right[axis]);
  if (sorted.length < 3) return scene;
  const size = axis === 'x' ? 'width' : 'height';
  const first = sorted[0];
  const last = sorted.at(-1)!;
  const space = last[axis] + last[size] - first[axis] - sorted.reduce((total, item) => total + item[size], 0);
  let next = first[axis];
  const positions = new Map(sorted.map(element => {
    const position = next;
    next += element[size] + space / (sorted.length - 1);
    return [element.id, position];
  }));
  return withSelection(scene, selection, element => ({ ...element, [axis]: positions.get(element.id) ?? element[axis] }));
}

export function flipElements(scene: Scene, selection: ReadonlySet<string>, axis: 'x' | 'y') {
  const box = boundsOf(selectedElements(scene, selection));
  if (!box) return scene;
  const size = axis === 'x' ? 'width' : 'height';
  return withSelection(scene, selection, element => ({
    ...element,
    [axis]: box[axis] * 2 + box[size] - element[axis] - element[size],
    angle: -element.angle,
    points: element.points?.map(point => ({ ...point, [axis]: element[size] - point[axis] })),
    imageScale: element.kind === 'image' ? [axis === 'x' ? -(element.imageScale?.[0] ?? 1) : element.imageScale?.[0] ?? 1, axis === 'y' ? -(element.imageScale?.[1] ?? 1) : element.imageScale?.[1] ?? 1] : element.imageScale,
  }));
}

export function resizeElements(scene: Scene, selection: ReadonlySet<string>, original: Bounds, resized: Bounds) {
  const xScale = resized.width / Math.max(1, original.width);
  const yScale = resized.height / Math.max(1, original.height);
  return withSelection(scene, selection, element => ({
    ...element,
    x: resized.x + (element.x - original.x) * xScale,
    y: resized.y + (element.y - original.y) * yScale,
    width: element.width * xScale,
    height: element.height * yScale,
    points: element.points?.map(point => ({ x: point.x * xScale, y: point.y * yScale })),
  }));
}

export function rotateElements(scene: Scene, selection: ReadonlySet<string>, pivot: Point, rotation: number) {
  return withSelection(scene, selection, element => {
    const center = rotated({ x: element.x + element.width / 2, y: element.y + element.height / 2 }, pivot, rotation);
    return { ...element, x: center.x - element.width / 2, y: center.y - element.height / 2, angle: element.angle + rotation };
  });
}

export function textElement(mode: Mode, content: string, at: Point, style: Style, existing?: SceneElement): SceneElement {
  const font = existing?.style ?? style;
  const context = document.createElement('canvas').getContext('2d');
  if (context) context.font = font.fontSize + 'px "' + font.fontFamily.replaceAll('"', '') + '", sans-serif';
  const lines = content.split(/\r?\n/);
  const width = Math.max(12, ...lines.map(line => context?.measureText(line).width ?? line.length * font.fontSize * 0.58));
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
