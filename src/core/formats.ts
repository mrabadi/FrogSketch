import { emptyScene, modeStyle, type Head, type Kind, type Mode, type Point, type Scene, type SceneElement, type SceneFile, type Style } from './scene';

type RecordData = Record<string, unknown>;
type DrawingFormat = 'rbbt' | 'excalidraw';
const imageMediaType = /^image\/(?:png|jpeg|webp|gif|bmp|svg\+xml|avif|x-icon)$/i;
const colorPattern = /^(?:#[0-9a-f]{3,8}|(?:rgba?|hsla?)\([0-9.,% /+-]+\)|[a-z]+)$/i;
const maxDrawingBytes = 128 * 1024 * 1024;
const kinds = new Set<Kind>(['rectangle', 'diamond', 'ellipse', 'arrow', 'line', 'freedraw', 'text', 'image', 'embeddable', 'unknown']);
const heads = new Set<Head>(['none', 'arrow', 'triangle', 'triangle_outline', 'bar', 'dot', 'diamond', 'diamond_outline',
  'circle', 'circle_outline', 'crowfoot_one', 'crowfoot_many', 'crowfoot_one_or_many']);
const fontIds = new Map([
  [1, 'Virgil'], [2, 'Helvetica'], [3, 'Cascadia'], [4, 'Assistant'], [5, 'Excalifont'],
  [6, 'Nunito'], [7, 'Lilita One'], [8, 'Comic Shanns'], [9, 'Liberation Sans'], [10, 'Verdana'],
  [11, 'Ubuntu'], [100, 'Xiaolai'],
]);

const record = (value: unknown): RecordData =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as RecordData : {};
const str = (value: unknown, fallback = '') => typeof value === 'string' ? value : fallback;
const optionalString = (value: unknown) => str(value) || undefined;
const finite = (value: unknown, fallback = 0) => typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const color = (value: unknown, fallback: string) => typeof value === 'string' && colorPattern.test(value) ? value : fallback;
const inSet = <T extends string>(value: unknown, choices: readonly T[], fallback: T) => choices.includes(value as T) ? value as T : fallback;

function without(source: RecordData, keys: string[]): RecordData {
  const omitted = new Set(keys);
  return Object.fromEntries(Object.entries(source).filter(([key]) => !omitted.has(key)));
}

function binding(value: unknown): SceneElement['startBinding'] {
  const data = record(value);
  return typeof data.elementId === 'string' ? { ...data, elementId: data.elementId } : undefined;
}

function point(value: unknown): Point {
  if (Array.isArray(value)) return { x: finite(value[0]), y: finite(value[1]) };
  const data = record(value);
  return { x: finite(data.x), y: finite(data.y) };
}

function readElbowWaypoints(data: RecordData): Point[] | undefined {
  if (Array.isArray(data.elbowWaypoints)) return data.elbowWaypoints.map(point);
  if (!data.elbowed || !Array.isArray(data.fixedSegments)) return;
  const anchors = data.fixedSegments.map(record)
    .filter(segment => Array.isArray(segment.start) && Array.isArray(segment.end))
    .sort((first, second) => finite(first.index) - finite(second.index))
    .flatMap(segment => [point(segment.start), point(segment.end)]);
  return anchors.length ? anchors.filter((anchor, index) => !index ||
    anchor.x !== anchors[index - 1].x || anchor.y !== anchors[index - 1].y) : undefined;
}

function legacyFixedSegments(element: SceneElement) {
  const { points, elbowWaypoints } = element;
  if (element.style.arrowStyle !== 'elbow' || !elbowWaypoints?.length || !points) return null;
  const pinned = new Set(elbowWaypoints.map(({ x, y }) => x + ',' + y));
  return points.slice(1).flatMap((end, index) => {
    const start = points[index];
    if (!pinned.has(start.x + ',' + start.y) || !pinned.has(end.x + ',' + end.y)) return [];
    return [{ index: index + 1, start: [start.x, start.y], end: [end.x, end.y] }];
  });
}

function head(value: unknown): Head {
  return heads.has(value as Head) ? value as Head : 'none';
}

function sharedStyle(input: RecordData, defaults: Style): Style {
  return {
    stroke: color(input.stroke, defaults.stroke),
    fill: color(input.fill, defaults.fill),
    fillStyle: inSet(input.fillStyle, ['solid', 'hachure', 'cross-hatch', 'dots', 'zigzag'], defaults.fillStyle),
    strokeStyle: inSet(input.strokeStyle, ['solid', 'dashed', 'dotted'], defaults.strokeStyle),
    strokeWidth: Math.max(0, finite(input.strokeWidth, defaults.strokeWidth)),
    roughness: Math.max(0, finite(input.roughness, defaults.roughness)),
    opacity: Math.max(0, Math.min(100, finite(input.opacity, defaults.opacity))),
    fontFamily: str(input.fontFamily, defaults.fontFamily),
    fontSize: Math.max(1, finite(input.fontSize, defaults.fontSize)),
    textAlign: inSet(input.textAlign, ['left', 'center', 'right'], defaults.textAlign),
    arrowStyle: inSet(input.arrowStyle, ['elbow', 'round', 'sharp'], defaults.arrowStyle),
    startHead: head(input.startHead),
    endHead: head(input.endHead),
  };
}

function readElement(input: unknown, mode: Mode, legacy: boolean): SceneElement {
  const data = record(input);
  const rawKind = legacy ? data.type : data.kind;
  if (typeof rawKind !== 'string' || !Object.keys(data).length) throw new Error('The scene contains an invalid drawing object.');
  const kind = rawKind === 'iframe' ? 'embeddable' :
    kinds.has(rawKind as Kind) ? rawKind as Kind : 'unknown';
  const width = finite(data.width);
  const height = finite(data.height);
  const crop = record(data.crop);
  const imageScale = legacy ? data.scale : data.imageScale;
  const original = without(legacy ? data : record(data.legacy), ['frameId']);
  const defaults = modeStyle(mode);
  const font = str(data.fontFamilyName) || fontIds.get(finite(data.fontFamily, -1));
  const style = legacy ? sharedStyle({
    ...data, stroke: data.strokeColor, fill: data.backgroundColor, fontFamily: font,
    arrowStyle: data.elbowed ? 'elbow' : data.roundness ? 'round' : 'sharp',
    startHead: data.startArrowhead, endHead: data.endArrowhead,
  }, defaults) : sharedStyle(record(data.style), defaults);

  return {
    id: str(data.id) || crypto.randomUUID(),
    kind,
    x: finite(data.x) + Math.min(0, width),
    y: finite(data.y) + Math.min(0, height),
    width: Math.abs(width),
    height: Math.abs(height),
    angle: finite(data.angle),
    groupIds: Array.isArray(data.groupIds) ? data.groupIds.filter((value): value is string => typeof value === 'string') : [],
    style,
    containerId: optionalString(data.containerId),
    fileId: optionalString(data.fileId),
    text: typeof data.text === 'string' ? data.text : undefined,
    originalText: typeof data.originalText === 'string' ? data.originalText : undefined,
    textFollowsStroke: typeof data.textFollowsStroke === 'boolean' ? data.textFollowsStroke : undefined,
    verticalAlign: data.verticalAlign === 'top' || data.verticalAlign === 'middle' || data.verticalAlign === 'bottom'
      ? data.verticalAlign : undefined,
    points: Array.isArray(data.points) ? data.points.map(point) : undefined,
    elbowWaypoints: kind === 'arrow' ? readElbowWaypoints(data) : undefined,
    pressures: Array.isArray(data.pressures) ? data.pressures.map((value) => finite(value, 0.5)) : undefined,
    locked: data.locked === true || undefined,
    startBinding: binding(data.startBinding),
    endBinding: binding(data.endBinding),
    link: optionalString(data.link),
    name: optionalString(data.name),
    lineHeight: typeof data.lineHeight === 'number' ? Math.max(0.2, finite(data.lineHeight, 1.25)) : undefined,
    cornerRadius: legacy && data.roundness ? finite(record(data.roundness).value, 8) :
      typeof data.cornerRadius === 'number' ? Math.max(0, finite(data.cornerRadius)) : undefined,
    imageScale: Array.isArray(imageScale) ? [finite(imageScale[0], 1), finite(imageScale[1], 1)] : undefined,
    crop: typeof crop.naturalWidth === 'number' && typeof crop.naturalHeight === 'number' ? {
      ...point(crop), width: Math.max(1, finite(crop.width, 1)), height: Math.max(1, finite(crop.height, 1)),
      naturalWidth: Math.max(1, finite(crop.naturalWidth, 1)), naturalHeight: Math.max(1, finite(crop.naturalHeight, 1)),
    } : undefined,
    legacy: Object.keys(original).length ? original : undefined,
  };
}

function readElements(inputs: unknown[], mode: Mode, legacy: boolean): SceneElement[] {
  const discarded = new Set<string>();
  const elements = inputs.flatMap(input => {
    const data = record(input);
    const kind = legacy ? data.type : data.kind;
    if (kind !== 'frame' && kind !== 'magicframe') return [readElement(data, mode, legacy)];
    const id = optionalString(data.id);
    if (id) discarded.add(id);
    return [];
  });
  if (!discarded.size) return elements;
  const missing = (id?: string) => !!id && discarded.has(id);
  return elements.map(element => ({
    ...element,
    containerId: missing(element.containerId) ? undefined : element.containerId,
    startBinding: missing(element.startBinding?.elementId) ? undefined : element.startBinding,
    endBinding: missing(element.endBinding?.elementId) ? undefined : element.endBinding,
  }));
}

function filesFrom(input: unknown, legacy: boolean): Record<string, SceneFile> {
  const entries = Object.entries(record(input)).flatMap(([id, asset]) => {
    const data = record(asset);
    const dataURL = str(data.dataURL);
    const declaredType = str(data.mimeType);
    const imageType = /^data:([^;,]+)(?:;[^,]+)?,/i.exec(dataURL)?.[1];
    if (!imageType || !imageMediaType.test(imageType)) return [];
    const item: SceneFile = {
      dataURL,
      mimeType: imageMediaType.test(declaredType) ? declaredType : imageType,
      legacy: legacy ? without(data, ['dataURL', 'mimeType']) : data.legacy ? record(data.legacy) : undefined,
    };
    return [[id, item]];
  });
  return Object.fromEntries(entries);
}

function nativeScene(data: RecordData): Scene {
  if (data.version !== 1) throw new Error('This FrogSketch file uses a drawing version this app cannot open.');
  const scene = record(data.scene);
  if (!Array.isArray(scene.elements)) throw new Error('This FrogSketch file is missing its drawing.');
  const mode = scene.mode === 'sketch' ? 'sketch' : 'professional';
  return {
    id: str(scene.id) || crypto.randomUUID(),
    mode,
    background: color(scene.background, '#ffffff'),
    elements: readElements(scene.elements, mode, false),
    files: filesFrom(scene.files, false),
    legacy: scene.legacy ? record(scene.legacy) : undefined,
  };
}

function legacyScene(data: RecordData): Scene {
  if (!Array.isArray(data.elements)) throw new Error('This file does not contain an editable drawing.');
  const settings = record(data.appState);
  const mode = settings.frogSketchMode === 'sketch' || (!settings.frogSketchMode && settings.currentItemFontFamily === 5)
    ? 'sketch' : 'professional';
  return {
    ...emptyScene(mode),
    background: color(settings.viewBackgroundColor, '#ffffff'),
    elements: readElements(data.elements.filter(item => !record(item).isDeleted), mode, true),
    files: filesFrom(data.files, true),
    legacy: without(data, ['elements', 'files']),
  };
}

export async function decodeDrawing(bytes: Uint8Array, filename = ''): Promise<Scene> {
  try {
    if (bytes.length > maxDrawingBytes) throw new Error('The drawing exceeds 128 MB.');
    const contents = await extractDrawing(bytes, filename);
    const data = record(JSON.parse(contents));
    const scene = data.type === 'frogsketch' ? nativeScene(data) :
      data.type === 'excalidraw' || (Array.isArray(data.elements) && !data.type) ? legacyScene(data) : null;
    if (!scene) throw new Error('This file does not contain an editable FrogSketch or Excalidraw drawing.');
    if (new Set(scene.elements.map((element) => element.id)).size !== scene.elements.length) {
      throw new Error('The drawing contains duplicate object identifiers.');
    }
    return scene;
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error('The drawing data is damaged or invalid JSON.', { cause: error });
    throw error;
  }
}

function legacyElement(element: SceneElement, index: number, boundElements: Array<{ id: string; type: string }>) {
  const { style, legacy } = element;
  const fontId = [...fontIds].find(([, name]) => name === style.fontFamily)?.[0] ??
    (typeof legacy?.fontFamily === 'number' ? legacy.fontFamily : 2);
  const type = element.kind === 'unknown' ? str(legacy?.type, 'rectangle') : element.kind === 'embeddable' &&
    legacy?.type === 'iframe' ? 'iframe' : element.kind;
  const common = {
    ...legacy, type, id: element.id,
    x: element.x, y: element.y, width: element.width, height: element.height, angle: element.angle,
    strokeColor: style.stroke, backgroundColor: style.fill, strokeWidth: style.strokeWidth,
    strokeStyle: style.strokeStyle, roughness: style.roughness, opacity: style.opacity, fillStyle: style.fillStyle,
    groupIds: element.groupIds, boundElements,
    locked: !!element.locked, isDeleted: false, link: element.link ?? null,
    index: `c${index.toString(36).padStart(3, '0')}`,
    version: finite(legacy?.version, 1),
    versionNonce: finite(legacy?.versionNonce, 0),
    textFollowsStroke: element.textFollowsStroke,
    seed: finite(legacy?.seed, 1),
    updated: finite(legacy?.updated, 1),
    roundness: element.cornerRadius ? { ...record(legacy?.roundness), type: 3, value: element.cornerRadius } : null,
  };
  if (element.kind === 'text') return {
    ...common, fontFamily: fontId, fontFamilyName: style.fontFamily, fontSize: style.fontSize,
    text: element.text ?? '', originalText: element.originalText ?? element.text ?? '', textAlign: style.textAlign,
    verticalAlign: element.verticalAlign ?? str(legacy?.verticalAlign, 'middle'), containerId: element.containerId ?? null,
    lineHeight: element.lineHeight ?? 1.25, autoResize: legacy?.autoResize !== false,
  };
  if (element.kind === 'line' || element.kind === 'arrow' || element.kind === 'freedraw') return {
    ...common, points: (element.points ?? []).map(({ x, y }) => [x, y]),
    pressures: element.pressures, simulatePressure: !element.pressures?.length,
    startBinding: element.startBinding ?? null, endBinding: element.endBinding ?? null,
    startArrowhead: style.startHead === 'none' ? null : style.startHead,
    endArrowhead: style.endHead === 'none' ? null : style.endHead,
    elbowed: style.arrowStyle === 'elbow',
    ...(element.kind === 'arrow' && {
      elbowWaypoints: element.elbowWaypoints,
      fixedSegments: legacyFixedSegments(element),
    }),
    roundness: style.arrowStyle === 'round' ? { type: 2 } : null,
  };
  if (element.kind === 'image') return { ...common, fileId: element.fileId ?? null,
    status: 'saved', scale: element.imageScale ?? [1, 1], crop: element.crop ?? null };
  return common;
}

function legacyElements(elements: SceneElement[]) {
  const bindings = new Map<string, Array<{ id: string; type: string }>>();
  for (const element of elements) {
    const targets = new Set([element.containerId, element.startBinding?.elementId, element.endBinding?.elementId]);
    for (const target of targets) {
      if (!target) continue;
      const entries = bindings.get(target) ?? [];
      entries.push({ id: element.id, type: element.kind === 'text' ? 'text' : 'arrow' });
      bindings.set(target, entries);
    }
  }
  return elements.map((element, index) => legacyElement(element, index, bindings.get(element.id) ?? []));
}

export function encodeDrawing(scene: Scene, format: DrawingFormat): string {
  if (format === 'rbbt') return JSON.stringify({ type: 'frogsketch', version: 1, scene });
  return JSON.stringify({
    ...scene.legacy, type: 'excalidraw', version: 2, source: 'FrogSketch',
    elements: legacyElements(scene.elements),
    appState: { ...record(scene.legacy?.appState), viewBackgroundColor: scene.background, frogSketchMode: scene.mode },
    files: Object.fromEntries(Object.entries(scene.files).map(([id, file]) => [id, {
      ...file.legacy, id, mimeType: file.mimeType, dataURL: file.dataURL, created: finite(file.legacy?.created, 1),
    }])),
  }, null, 2);
}

export function decodeLibrary(bytes: Uint8Array): SceneElement[][] {
  if (bytes.length > maxDrawingBytes) throw new Error('The library exceeds 128 MB.');
  const data = record(JSON.parse(new TextDecoder().decode(bytes)));
  const items = data.libraryItems ?? data.library;
  if (data.type !== 'excalidrawlib' || !Array.isArray(items) || ![1, 2].includes(finite(data.version))) {
    throw new Error('This file does not contain a supported drawing library.');
  }
  return items.flatMap((item) => {
    const elements = Array.isArray(item) ? item : record(item).elements;
    return Array.isArray(elements) ? [readElements(elements, 'professional', true)] : [];
  });
}

export function encodeLibrary(items: SceneElement[][]): string {
  return JSON.stringify({ type: 'excalidrawlib', version: 2, source: 'FrogSketch',
    libraryItems: items.map((elements) => ({
      id: crypto.randomUUID(), status: 'unpublished', created: Date.now(), elements: legacyElements(elements),
    })),
  }, null, 2);
}

function binaryString(bytes: Uint8Array): string {
  const parts = [];
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    parts.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
  }
  return parts.join('');
}

function binaryBytes(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(value, (character) => character.charCodeAt(0));
}

async function decompress(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const decoder = new TextDecoder();
  const pieces = [];
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.length;
      if (size > maxDrawingBytes) throw new Error('The embedded drawing exceeds 128 MB.');
      pieces.push(decoder.decode(chunk.value, { stream: true }));
    }
    pieces.push(decoder.decode());
    return pieces.join('');
  } finally {
    await reader.cancel();
  }
}

async function decodePayload(payload: string, rawPayload?: Uint8Array): Promise<string> {
  const data = record(JSON.parse(payload));
  if (data.type === 'excalidraw' || data.type === 'frogsketch') {
    if (!rawPayload) return payload;
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(rawPayload);
    } catch {
      return payload;
    }
  }
  if (data.encoding !== 'bstring' || typeof data.encoded !== 'string') {
    throw new Error('This image uses an unsupported editable drawing encoding.');
  }
  const bytes = binaryBytes(data.encoded);
  return data.compressed ? decompress(bytes) : new TextDecoder().decode(bytes);
}

function decodeSvgPayload(binary: string): Promise<string> {
  const envelope = record(JSON.parse(binary));
  const bytes = binaryBytes(binary);
  // Older FrogSketch SVGs UTF-8-encoded the outer envelope as well as the scene.
  const originalFrogSketch = envelope.version === '1' && envelope.compressed === false &&
    typeof envelope.encoded === 'string' && /"source"\s*:\s*"FrogSketch"/.test(envelope.encoded);
  return originalFrogSketch ? decodePayload(new TextDecoder().decode(bytes)) : decodePayload(binary, bytes);
}

const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
const sceneMime = 'application/vnd.excalidraw+json';

async function extractDrawing(bytes: Uint8Array, filename: string): Promise<string> {
  if (pngSignature.every((byte, index) => bytes[index] === byte)) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let offset = 8; offset + 12 <= bytes.length;) {
      const length = view.getUint32(offset);
      const next = offset + length + 12;
      if (next > bytes.length) throw new Error('The PNG file is incomplete.');
      const type = binaryString(bytes.subarray(offset + 4, offset + 8));
      if (type === 'tEXt') {
        const packet = bytes.subarray(offset + 8, next - 4);
        const split = packet.indexOf(0);
        if (split > 0 && binaryString(packet.subarray(0, split)) === sceneMime) {
          const payload = packet.subarray(split + 1);
          return decodePayload(binaryString(payload), payload);
        }
      }
      offset = next;
    }
    throw new Error('This PNG has no editable drawing. Use Insert Image to place it on the canvas.');
  }

  const source = new TextDecoder().decode(bytes);
  if (/\.svg$/i.test(filename) || /^\s*<(?:(?:\?xml|!--)[\s\S]*?<)?svg\b/.test(source)) {
    const payload = source.includes(`payload-type:${sceneMime}`) &&
      /<!--\s*payload-start\s*-->\s*([a-z\d+/=\s]+?)\s*<!--\s*payload-end\s*-->/i.exec(source)?.[1];
    if (!payload) throw new Error('This SVG has no editable drawing. Use Insert Image to place it on the canvas.');
    const binary = atob(payload.replace(/\s/g, ''));
    return /payload-version:2\b/.test(source) ? decodeSvgPayload(binary) :
      new TextDecoder().decode(binaryBytes(binary));
  }
  return source;
}

export function legacySvgMetadata(scene: Scene): string {
  const json = encodeDrawing(scene, 'excalidraw');
  const encoded = binaryString(new TextEncoder().encode(json));
  const payload = btoa(JSON.stringify({ version: '2', encoding: 'bstring', compressed: false, encoded }));
  return `<metadata><!-- payload-type:${sceneMime} --><!-- payload-version:2 --><!-- payload-start -->${payload}<!-- payload-end --></metadata>`;
}

export function legacyPngMetadata(png: Uint8Array<ArrayBuffer>, scene: Scene): Uint8Array<ArrayBuffer> {
  const json = encodeDrawing(scene, 'excalidraw');
  const encoded = binaryString(new TextEncoder().encode(json));
  const payload = binaryBytes(`${sceneMime}\0${JSON.stringify({ version: '1', encoding: 'bstring', compressed: false, encoded })}`);
  const chunk = new Uint8Array(payload.length + 12);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, payload.length);
  chunk.set([116, 69, 88, 116], 4);
  chunk.set(payload, 8);
  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, -4)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  view.setUint32(chunk.length - 4, crc ^ 0xffffffff);
  const endOffset = png.length - 12;
  const output = new Uint8Array(png.length + chunk.length);
  output.set(png.subarray(0, endOffset));
  output.set(chunk, endOffset);
  output.set(png.subarray(endOffset), endOffset + chunk.length);
  return output;
}
