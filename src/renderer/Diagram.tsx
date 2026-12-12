import { useId } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { arrowSize, exportLayout, type ExportOptions } from '../core/export';
import { legacyPngMetadata, legacySvgMetadata } from '../core/formats';
import { isClosedLine, type Head, type Point, type Scene, type SceneElement, type SceneFile } from '../core/scene';
import '../../assets/fonts/fonts.css';
import fontRules from '../../assets/fonts/fonts.css?raw';

const embeddedFonts = import.meta.glob('../../assets/fonts/*.woff2', {
  eager: true, import: 'default', query: '?inline',
}) as Record<string, string>;

const inlineFontRules = fontRules.replace(/url\("\.\/([^"]+)"\)/g, (source, filename: string) =>
  embeddedFonts[`../../assets/fonts/${filename}`] ? `url("${embeddedFonts[`../../assets/fonts/${filename}`]}")` : source);

export function fontStack(name: string): string {
  const safeName = name.replace(/[\\"\n\r]/g, '');
  if (name === 'Helvetica') return 'Helvetica, "Nimbus Sans", "Liberation Sans", Arial, sans-serif';
  if (name === 'Excalifont' || name === 'Virgil') return `"${name}", "Comic Sans MS", cursive`;
  if (name === 'Cascadia' || name === 'monospace') return '"Cascadia Code", "DejaVu Sans Mono", monospace';
  if (name === 'serif' || name === 'sans-serif') return name;
  return `"${safeName}", "Liberation Sans", sans-serif`;
}

function coordinate(point: Point) {
  return `${point.x},${point.y}`;
}

function linePath(points: Point[], rounded = false) {
  if (!points.length) return '';
  if (points.length === 1) return `M${coordinate(points[0])}l0.01,0`;
  const last = points.at(-1)!;
  if (!rounded || points.length < 3) return `M${points.map(coordinate).join('L')}`;

  const path = [`M${coordinate(points[0])}`];
  for (let index = 1; index < points.length - 1; index++) {
    const anchor = points[index];
    const toward = (other: Point) => {
      const dx = other.x - anchor.x;
      const dy = other.y - anchor.y;
      const distance = Math.hypot(dx, dy);
      const fraction = distance ? Math.min(0.45, 14 / distance) : 0;
      return { x: anchor.x + dx * fraction, y: anchor.y + dy * fraction };
    };
    path.push(`L${coordinate(toward(points[index - 1]))}Q${coordinate(anchor)} ${coordinate(toward(points[index + 1]))}`);
  }
  return `${path.join('')}L${coordinate(last)}`;
}

function shapeOutline(element: SceneElement): Point[] {
  const { width, height } = element;
  if (element.kind === 'ellipse') {
    return Array.from({ length: 28 }, (_, index) => {
      const angle = index * 2 * Math.PI / 28;
      return { x: width / 2 * (1 + Math.cos(angle)), y: height / 2 * (1 + Math.sin(angle)) };
    });
  }
  const vertices = element.kind === 'diamond'
    ? [{ x: width / 2, y: 0 }, { x: width, y: height / 2 }, { x: width / 2, y: height }, { x: 0, y: height / 2 }]
    : [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }];
  return vertices.flatMap((point, index) => {
    const next = vertices[(index + 1) % vertices.length];
    return [point, { x: (point.x + next.x) / 2, y: (point.y + next.y) / 2 }];
  });
}

function closedCurve(points: Point[]) {
  const midpoint = (first: Point, second: Point) =>
    coordinate({ x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 });
  const start = midpoint(points.at(-1)!, points[0]);
  const arcs = points.map((point, index) => `Q${coordinate(point)} ${midpoint(point, points[(index + 1) % points.length])}`);
  return `M${start}${arcs.join('')}Z`;
}

function pencilPerturbation(element: SceneElement, variant: number, limit: number) {
  const seed = Array.from(element.id).reduce((hash, letter) => (hash * 31 + letter.charCodeAt(0)) >>> 0, variant);
  const strength = Math.min(limit, Math.min(2, element.style.roughness) * 1.25);
  return (index: number, phase = 0) => {
    const value = Math.sin(seed * 0.1 + index * 43.9 + phase * 89.2) * 43758.5453;
    return (value - Math.floor(value) - 0.5) * strength * 2;
  };
}

function pencilOutline(element: SceneElement, points: Point[], variant: number, isClosed: boolean) {
  const perturb = pencilPerturbation(element, variant, isClosed ? Math.min(element.width, element.height) / 20 : Infinity);
  const polygon = isClosed && element.kind !== 'ellipse';
  const outline = points.map((point, index) => {
    // Polygon vertices and the ends of connectors are part of the scene geometry.
    if (polygon && index % 2 === 0) return point;
    if (!isClosed && (index === 0 || index === points.length - 1)) return point;
    return { x: point.x + perturb(index, 0), y: point.y + perturb(index, 1) };
  });
  if (isClosed && element.kind === 'ellipse') return closedCurve(outline);
  return linePath(outline, !isClosed && element.style.arrowStyle === 'round') + (isClosed ? 'Z' : '');
}

function roundedPencilOutline(element: SceneElement, variant: number) {
  const { width: w, height: h } = element;
  const radius = Math.min(element.cornerRadius ?? 0, w / 2, h / 2);
  const wobble = pencilPerturbation(element, variant, Math.min(w, h) / 20);
  return [
    `M${radius},0`,
    `Q${w / 2},${wobble(0)} ${w - radius},0 Q${w},0 ${w},${radius}`,
    `Q${w + wobble(1)},${h / 2} ${w},${h - radius} Q${w},${h} ${w - radius},${h}`,
    `Q${w / 2},${h + wobble(2)} ${radius},${h} Q0,${h} 0,${h - radius}`,
    `Q${wobble(3)},${h / 2} 0,${radius} Q0,0 ${radius},0 Z`,
  ].join(' ');
}

function Pattern({ element, id }: { element: SceneElement; id: string }) {
  const { fill, fillStyle } = element.style;
  return <pattern id={id} width="7" height="7" patternUnits="userSpaceOnUse">
    {fillStyle === 'dots' ? <circle cx="3.5" cy="3.5" r="1.05" fill={fill} /> :
      <path d={fillStyle === 'cross-hatch' ? 'M0 0l7 7M7 0L0 7' : fillStyle === 'zigzag'
        ? 'M0 3.5L3.5 0 7 3.5M0 7l3.5-3.5L7 7' : 'M-2 2l4-4M0 7L7 0M5 9l4-4'}
      fill="none" stroke={fill} strokeWidth="1.2" opacity="0.9" />}
  </pattern>;
}

function HeadShape({ kind, size, color }: { kind: Head; size: number; color: string }) {
  const half = size * 0.43;
  const open = kind.endsWith('_outline');
  const closedFill = open ? 'white' : color;
  if (kind === 'arrow') return <path d={`M${-size},${-half}L0,0 ${-size},${half}`} fill="none" />;
  if (kind === 'triangle' || kind === 'triangle_outline') {
    return <path d={`M0,0L${-size},${-half}V${half}Z`} fill={closedFill} />;
  }
  if (kind === 'diamond' || kind === 'diamond_outline') {
    return <path d={`M0,0L${-size / 2},${-half} ${-size},0 ${-size / 2},${half}Z`} fill={closedFill} />;
  }
  if (kind === 'dot' || kind === 'circle' || kind === 'circle_outline') {
    const radius = kind === 'dot' ? size * 0.25 : half;
    return <circle cx={-radius} r={radius} fill={closedFill} />;
  }
  if (kind === 'bar' || kind === 'crowfoot_one') return <path d={`M${-1},${-half}V${half}`} />;
  const mark = kind === 'crowfoot_one_or_many' ? `M${-size},${-half}V${half}` : '';
  return <path d={`M0,${-half}L${-size},0 0,${half}${mark}`} fill="none" />;
}

function ArrowEnd({ head, tip, neighbor, element }: { head: Head; tip: Point; neighbor: Point; element: SceneElement }) {
  if (head === 'none') return null;
  const angle = Math.atan2(tip.y - neighbor.y, tip.x - neighbor.x) * 180 / Math.PI;
  const { stroke, strokeWidth } = element.style;
  return <g transform={`translate(${tip.x} ${tip.y}) rotate(${angle})`} stroke={stroke} strokeWidth={strokeWidth}
    strokeLinecap="round" strokeLinejoin="round" fill="none">
    <HeadShape kind={head} size={arrowSize(element)} color={stroke} />
  </g>;
}

function strokeDash(element: SceneElement) {
  const { strokeStyle, strokeWidth } = element.style;
  return strokeStyle === 'dashed' ? `${strokeWidth * 4} ${strokeWidth * 3}` :
    strokeStyle === 'dotted' ? `0 ${strokeWidth * 2.5}` : undefined;
}

function penOutline(points: Point[], pressures: number[], width: number) {
  if (points.length < 2) return '';
  const left: Point[] = [];
  const right: Point[] = [];
  points.forEach((point, index) => {
    const previous = points[Math.max(0, index - 1)];
    const next = points[Math.min(points.length - 1, index + 1)];
    const angle = Math.atan2(next.y - previous.y, next.x - previous.x) + Math.PI / 2;
    const radius = width * (0.2 + 0.5 * Math.max(0, Math.min(1, pressures[index] ?? 0.5)));
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    left.push({ x: point.x + x, y: point.y + y });
    right.push({ x: point.x - x, y: point.y - y });
  });
  return linePath([...left, ...right.reverse()], true) + 'Z';
}

function LinearArtwork({ element, patternId }: { element: SceneElement; patternId: string }) {
  const points = element.points?.length ? element.points : [{ x: 0, y: 0 }, { x: element.width, y: element.height }];
  const { stroke, strokeWidth, roughness, startHead, endHead } = element.style;
  const pen = element.kind === 'freedraw';
  const pencil = roughness > 0 && !pen && points.length > 1;
  const closed = isClosedLine(element);
  const path = linePath(points, !closed && (element.style.arrowStyle === 'round' || pen)) + (closed ? 'Z' : '');
  const patterned = closed && element.style.fill !== 'transparent' && element.style.fillStyle !== 'solid';
  const pencilPoints = closed ? points.slice(0, -1).flatMap((point, index) => [
    point, { x: (point.x + points[index + 1].x) / 2, y: (point.y + points[index + 1].y) / 2 },
  ]) : points;
  const pressurePath = pen && element.pressures?.length ? penOutline(points, element.pressures, strokeWidth) : '';
  const endpoint = points.at(-1)!;
  const firstNeighbor = points.find((point) => point.x !== points[0].x || point.y !== points[0].y) ?? endpoint;
  const lastNeighbor = points.findLast((point) => point.x !== endpoint.x || point.y !== endpoint.y) ?? points[0];

  return <>
    {patterned && <defs><Pattern element={element} id={patternId} /></defs>}
    {closed && <path d={path} fill={patterned ? `url(#${patternId})` : element.style.fill} />}
    {pressurePath ? <path d={pressurePath} fill={stroke} /> : <g fill="none" stroke={stroke} strokeWidth={strokeWidth}
      strokeLinecap="round" strokeLinejoin="round" strokeDasharray={strokeDash(element)}>
      <path d={pencil ? pencilOutline(element, pencilPoints, 0, closed) : path} />
      {pencil && <path d={pencilOutline(element, pencilPoints, 1, closed)} opacity={0.48} strokeWidth={strokeWidth * 0.66} />}
    </g>}
    {!pen && !closed && points.length >= 2 && <>
      <ArrowEnd head={startHead} tip={points[0]} neighbor={firstNeighbor} element={element} />
      <ArrowEnd head={endHead} tip={endpoint} neighbor={lastNeighbor} element={element} />
    </>}
  </>;
}

function TextArtwork({ element }: { element: SceneElement }) {
  const { stroke, fontFamily, fontSize, textAlign } = element.style;
  const align = textAlign === 'center' ? { x: element.width / 2, anchor: 'middle' } as const :
    textAlign === 'right' ? { x: element.width, anchor: 'end' } as const : { x: 0, anchor: 'start' } as const;
  return <text y={fontSize} fill={stroke} fontFamily={fontStack(fontFamily)} fontSize={fontSize}
    textAnchor={align.anchor} xmlSpace="preserve">
    {(element.text ?? '').split('\n').map((line, index) =>
      <tspan key={index} x={align.x} dy={index === 0 ? 0 : fontSize * (element.lineHeight ?? 1.25)}>{line || ' '}</tspan>)}
  </text>;
}

function ImageArtwork({ element, file }: { element: SceneElement; file: SceneFile | undefined }) {
  const { width, height, crop, imageScale } = element;
  if (!file?.dataURL || !/^data:image\//i.test(file.dataURL)) {
    return <><rect width={width} height={height} fill="#e8ece9" stroke="#a3b2a9" />
      <text x="8" y="20" fill="#526358" fontSize="12">Missing image</text></>;
  }
  const scale = imageScale ?? [1, 1];
  const transform = `translate(${width / 2} ${height / 2}) scale(${scale[0]} ${scale[1]}) translate(${-width / 2} ${-height / 2})`;
  if (crop) return <g transform={transform}>
    <svg width={width} height={height} viewBox={`${crop.x} ${crop.y} ${crop.width} ${crop.height}`} preserveAspectRatio="none" overflow="hidden">
      <image href={file.dataURL} width={crop.naturalWidth} height={crop.naturalHeight} preserveAspectRatio="none" />
    </svg>
  </g>;
  return <image transform={transform} href={file.dataURL} width={width} height={height} preserveAspectRatio="none" />;
}

function Primitive({ element, fill, outline }: { element: SceneElement; fill: string; outline: string }) {
  const { width, height, kind, cornerRadius, style } = element;
  const props = {
    fill, stroke: outline, strokeWidth: style.strokeWidth, strokeDasharray: strokeDash(element),
    strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const,
  };
  if (kind === 'ellipse') return <ellipse cx={width / 2} cy={height / 2} rx={width / 2} ry={height / 2} {...props} />;
  if (kind === 'diamond') return <path d={`M${width / 2} 0L${width} ${height / 2} ${width / 2} ${height} 0 ${height / 2}Z`} {...props} />;
  return <rect width={width} height={height} rx={cornerRadius || undefined} {...props} />;
}

function shapeArtwork(element: SceneElement, patternId: string) {
  const { fill, fillStyle, roughness, stroke, strokeWidth } = element.style;
  const usePattern = fill !== 'transparent' && fill !== 'none' && fillStyle !== 'solid';
  const brush = usePattern ? `url(#${patternId})` : fill;
  if (!roughness) return <>
    {usePattern && <defs><Pattern element={element} id={patternId} /></defs>}
    <Primitive element={element} fill={brush} outline={stroke} />
  </>;
  const outline = element.kind === 'rectangle' && element.cornerRadius
    ? (variant: number) => roundedPencilOutline(element, variant)
    : (variant: number) => pencilOutline(element, shapeOutline(element), variant, true);
  return <>
    {usePattern && <defs><Pattern element={element} id={patternId} /></defs>}
    <Primitive element={element} fill={brush} outline="none" />
    <g fill="none" stroke={stroke} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={strokeDash(element)}>
      <path d={outline(0)} strokeWidth={strokeWidth} />
      <path d={outline(1)} strokeWidth={strokeWidth * 0.7} opacity="0.42" />
    </g>
  </>;
}

function contents(element: SceneElement, scene: Scene, pattern: string) {
  const { kind, width, height } = element;
  if (kind === 'text') return <TextArtwork element={element} />;
  if (kind === 'arrow' || kind === 'line' || kind === 'freedraw') return <LinearArtwork element={element} patternId={pattern} />;
  if (kind === 'image') return <ImageArtwork element={element} file={element.fileId ? scene.files[element.fileId] : undefined} />;
  if (kind === 'frame') return <>
    {element.name && <text y="-6" fontFamily="sans-serif" fontSize="13" fill="#52655a">{element.name}</text>}
    <rect width={width} height={height} rx="2" fill="none" stroke="#8e9f95" strokeWidth="1" />
  </>;
  if (kind === 'embeddable' || kind === 'unknown') return <>
    <rect width={width} height={height} rx="4" fill="#eef2ef" stroke="#8e9f95" strokeDasharray="5 3" />
    <text x="9" y={Math.min(height - 2, 22)} fill="#506456" fontFamily="sans-serif" fontSize="13">
      {kind === 'embeddable' ? element.link || 'Link' : 'Unsupported drawing object'}
    </text>
  </>;
  return shapeArtwork(element, pattern);
}

export function SceneArtwork({ scene, elements = scene.elements }: { scene: Scene; elements?: readonly SceneElement[] }) {
  const prefix = `frog-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const frameIds = new Map(elements.filter((element) => element.kind === 'frame')
    .map((frame, index) => [frame.id, `${prefix}-frame-${index}`]));
  return <>
    <defs>{elements.filter((element) => element.kind === 'frame').map((frame) =>
      <clipPath key={frame.id} id={frameIds.get(frame.id)}><rect x={frame.x} y={frame.y} width={frame.width} height={frame.height} /></clipPath>)}</defs>
    {elements.map((element, index) => {
      const { x, y, angle, width, height, id, kind } = element;
      const clip = element.frameId && frameIds.get(element.frameId);
      return <g key={id} clipPath={clip ? `url(#${clip})` : undefined} data-element-id={id} data-kind={kind}>
        <g transform={`translate(${x} ${y}) rotate(${angle * 180 / Math.PI} ${width / 2} ${height / 2})`}
          opacity={element.style.opacity / 100}>
          {contents(element, scene, `${prefix}-fill-${index}`)}
        </g>
      </g>;
    })}
  </>;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.addEventListener('load', () => resolve(image), { once: true });
    image.addEventListener('error', () => reject(new Error('The drawing could not be rendered.')), { once: true });
    image.src = url;
  });
}

async function rasterize(svg: string, width: number, height: number) {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const image = await loadImage(url);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('A canvas renderer is unavailable.');
    context.drawImage(image, 0, 0, width, height);
    const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
      (blob) => blob ? resolve(blob) : reject(new Error('The PNG could not be created.')), 'image/png'));
    return { png: new Uint8Array(await png.arrayBuffer()), context };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function deflate(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function makePdf(context: CanvasRenderingContext2D, width: number, height: number, points: Point) {
  const rgba = context.getImageData(0, 0, width, height).data;
  const rgb = new Uint8Array(width * height * 3);
  const alpha = new Uint8Array(width * height);
  for (let index = 0; index < alpha.length; index++) {
    const from = index * 4;
    const to = index * 3;
    rgb[to] = rgba[from];
    rgb[to + 1] = rgba[from + 1];
    rgb[to + 2] = rgba[from + 2];
    alpha[index] = rgba[from + 3];
  }

  const encoder = new TextEncoder();
  const [colors, mask] = await Promise.all([deflate(rgb), deflate(alpha)]);
  const draw = encoder.encode(`q\n${points.x} 0 0 ${points.y} 0 0 cm\n/Diagram Do\nQ`);
  const chunks: Uint8Array<ArrayBuffer>[] = [encoder.encode('%PDF-1.4\n% FrogSketch\n')];
  const offsets = [0];
  let size = chunks[0].byteLength;
  const append = (chunk: string | Uint8Array<ArrayBuffer>) => {
    const bytes = typeof chunk === 'string' ? encoder.encode(chunk) : chunk;
    chunks.push(bytes);
    size += bytes.length;
  };
  const object = (body: string, stream?: Uint8Array<ArrayBuffer>) => {
    const index = offsets.push(size) - 1;
    append(`${index} 0 obj\n`);
    if (stream) {
      append(`<<${body} /Length ${stream.length}>>\nstream\n`);
      append(stream);
      append('\nendstream\n');
    } else {
      append(`${body}\n`);
    }
    append('endobj\n');
  };
  object('<< /Type /Catalog /Pages 2 0 R >>');
  object('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${points.x} ${points.y}] /Resources << /XObject << /Diagram 4 0 R >> >> /Contents 6 0 R >>`);
  const image = `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /BitsPerComponent 8 /Filter /FlateDecode`;
  object(` ${image} /ColorSpace /DeviceRGB /SMask 5 0 R`, colors);
  object(` ${image} /ColorSpace /DeviceGray`, mask);
  object('', draw);
  const xref = size;
  append(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (const offset of offsets.slice(1)) append(`${String(offset).padStart(10, '0')} 00000 n \n`);
  append(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const pdf = new Uint8Array(size);
  let position = 0;
  for (const chunk of chunks) {
    pdf.set(chunk, position);
    position += chunk.length;
  }
  return pdf;
}

export async function exportGraphic(scene: Scene, options: ExportOptions = {}) {
  const { bounds, width, height, elements } = exportLayout(scene, options);
  const viewBox = `${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`;
  const bundledFamilies = new Set(elements.filter((element) => element.kind === 'text').map((element) => element.style.fontFamily));
  const exportFontRules = inlineFontRules.split('\n').filter((rule) => {
    const family = /font-family: ([^;]+);/.exec(rule)?.[1];
    return family && bundledFamilies.has(family);
  }).join('\n');
  const svg = renderToStaticMarkup(<svg xmlns="http://www.w3.org/2000/svg" width={bounds.width}
    height={bounds.height} viewBox={viewBox}>
    {exportFontRules && <style>{exportFontRules}</style>}
    {options.background && <rect {...bounds} fill={scene.background} />}
    <SceneArtwork scene={scene} elements={elements} />
  </svg>);
  const raster = await rasterize(svg, width, height);
  const pdf = await makePdf(raster.context, width, height, { x: bounds.width * 0.75, y: bounds.height * 0.75 });
  const fileIds = new Set(elements.map((element) => element.fileId));
  const embeddedScene = {
    ...scene, elements,
    files: Object.fromEntries(Object.entries(scene.files).filter(([id]) => fileIds.has(id))),
  };
  return {
    svg: options.embedScene ? `${svg.slice(0, -6)}${legacySvgMetadata(embeddedScene)}</svg>` : svg,
    png: options.embedScene ? legacyPngMetadata(raster.png, embeddedScene) : raster.png,
    pdf, width, height,
  };
}
