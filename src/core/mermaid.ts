import { makeElement, modeStyle, type Point, type Scene, type SceneElement } from './scene';

type ChartNode = { id: string; text: string; kind: 'rectangle' | 'ellipse' | 'diamond'; rounded?: boolean };
type ChartEdge = { from: string; to: string; mark: string; text?: string };

function statements(source: string): string[] {
  const result: string[] = [];
  let current = '';
  let depth = 0;
  let quoted = false;
  for (const character of source) {
    if ((character === '\n' || character === ';') && !depth && !quoted) {
      if (current.trim()) result.push(current.trim());
      current = '';
      continue;
    }
    current += character;
    if (character === '"') quoted = !quoted;
    if (quoted) continue;
    if ('([{'.includes(character)) depth++;
    if (')]}'.includes(character)) depth--;
  }
  if (current.trim()) result.push(current.trim());
  return result;
}

function chartNode(source: string): { node: ChartNode; rest: string } | null {
  const identifier = /^[a-z_][a-z\d_:]*(?:-[a-z\d_:]+)*/i.exec(source)?.[0];
  if (!identifier) return null;
  const rest = source.slice(identifier.length).trimStart();
  const shapes = [
    { start: '([', end: '])', kind: 'ellipse' },
    { start: '((', end: '))', kind: 'ellipse' },
    { start: '[', end: ']', kind: 'rectangle' },
    { start: '(', end: ')', kind: 'rectangle', rounded: true },
    { start: '{', end: '}', kind: 'diamond' },
  ] as const;
  for (const shape of shapes) {
    if (!rest.startsWith(shape.start)) continue;
    const end = rest.indexOf(shape.end, shape.start.length);
    if (end < 0) return null;
    const text = rest.slice(shape.start.length, end).trim().replace(/^"|"$/g, '').replace(/<br\s*\/?>/gi, '\n');
    return {
      node: { id: identifier, text, kind: shape.kind, rounded: 'rounded' in shape ? shape.rounded : undefined },
      rest: rest.slice(end + shape.end.length).trimStart(),
    };
  }
  return { node: { id: identifier, text: identifier, kind: 'rectangle' }, rest };
}

function parseFlowchart(source: string) {
  if (source.length > 32_000) return null;
  const [header, ...body] = statements(source.replace(/^\s*%%[^\n]*$/gm, ''));
  const direction = /^(?:flowchart|graph)\s+(TD|TB|BT|LR|RL)$/i.exec(header ?? '')?.[1].toUpperCase();
  if (!direction) return null;
  const nodes = new Map<string, ChartNode>();
  const edges: ChartEdge[] = [];
  function remember(node: ChartNode) {
    if (!nodes.has(node.id) || node.id !== node.text || node.kind !== 'rectangle' || node.rounded) {
      nodes.set(node.id, node);
    }
  }

  for (const line of body) {
    let current = chartNode(line);
    if (!current) return null;
    remember(current.node);
    while (current.rest) {
      const link = /^(<-->|-->|---|-\.->|==>|<--)\s*(?:\|([^|]*)\|\s*)?/.exec(current.rest);
      if (!link) return null;
      const next = chartNode(current.rest.slice(link[0].length));
      if (!next) return null;
      remember(next.node);
      edges.push({ from: current.node.id, to: next.node.id, mark: link[1], text: link[2] });
      current = next;
    }
  }

  return nodes.size && nodes.size <= 250 ? { nodes, edges, direction } : null;
}

function nodeLayers(nodes: Map<string, ChartNode>, edges: ChartEdge[]) {
  const ranks = new Map<string, number>();
  const pending = new Set(nodes.keys());
  let layer = 0;
  while (pending.size) {
    const incoming = new Set(edges.filter((edge) => edge.from !== edge.to && pending.has(edge.from)).map((edge) => edge.to));
    const ready = [...pending].filter((id) => !incoming.has(id));
    if (!ready.length) ready.push(pending.values().next().value!);
    for (const id of ready) {
      ranks.set(id, layer);
      pending.delete(id);
    }
    layer++;
  }
  return ranks;
}

function center(element: SceneElement, offset = { x: 0, y: 0 }): Point {
  return { x: element.x + element.width / 2 + offset.x, y: element.y + element.height / 2 + offset.y };
}

export function editableFlowchart(source: string, scene: Scene, at: Point): Scene | null {
  const parsed = parseFlowchart(source);
  if (!parsed) return null;
  const defaults = modeStyle(scene.mode);
  const { nodes, edges, direction } = parsed;
  const horizontal = direction === 'LR' || direction === 'RL';
  const forward = direction === 'RL' || direction === 'BT' ? -1 : 1;
  const ranks = nodeLayers(nodes, edges);
  const occupancy = new Map<number, number>();
  const shapes = new Map<string, SceneElement>();
  const labels: SceneElement[] = [];
  const group = crypto.randomUUID();
  for (const node of nodes.values()) {
    const rank = ranks.get(node.id)!;
    const width = Math.max(130, Math.max(...node.text.split('\n').map((line) => line.length)) * 10 + 28);
    const height = Math.max(62, node.text.split('\n').length * 23 + 20);
    const previous = occupancy.get(rank) ?? 0;
    const along = rank * (horizontal ? 235 : 148) * forward;
    const x = at.x + (horizontal ? along : previous * 225);
    const y = at.y + (horizontal ? previous * 118 : along);
    occupancy.set(rank, previous + 1);

    const shape = makeElement(node.kind, scene.mode, { x, y, width, height }, {
      cornerRadius: node.rounded ? 12 : undefined,
      groupIds: [group],
      style: { ...defaults, endHead: 'none', fill: scene.mode === 'professional' ? '#e6f0ec' : '#b2f2bb' },
    });
    shapes.set(node.id, shape);
    labels.push(makeElement('text', scene.mode, {
      x, y: y + (height - node.text.split('\n').length * 22.5) / 2 - 3, width, height,
    }, { text: node.text, containerId: shape.id, groupIds: [group],
      style: { ...defaults, endHead: 'none', fontSize: 18, textAlign: 'center' } }));
  }

  const connectors = edges.map((edge) => {
    const from = shapes.get(edge.from)!;
    const to = shapes.get(edge.to)!;
    const self = from === to;
    const sourcePort = center(from, horizontal ? { x: forward * from.width / 2, y: 0 } : { x: 0, y: forward * from.height / 2 });
    const targetPort = self ? center(to, { x: 0, y: -to.height / 2 }) :
      center(to, horizontal ? { x: -forward * to.width / 2, y: 0 } : { x: 0, y: -forward * to.height / 2 });
    const mid = { x: (sourcePort.x + targetPort.x) / 2, y: (sourcePort.y + targetPort.y) / 2 };
    const joints = self ? [{ x: from.x + from.width + 24, y: sourcePort.y },
      { x: from.x + from.width + 24, y: targetPort.y - 25 }, { x: targetPort.x, y: targetPort.y - 25 }] :
      horizontal ? [{ x: mid.x, y: sourcePort.y }, { x: mid.x, y: targetPort.y }] :
        [{ x: sourcePort.x, y: mid.y }, { x: targetPort.x, y: mid.y }];
    const points = [sourcePort, ...joints, targetPort];
    const x = Math.min(...points.map((point) => point.x));
    const y = Math.min(...points.map((point) => point.y));
    const width = Math.max(...points.map((point) => point.x)) - x;
    const height = Math.max(...points.map((point) => point.y)) - y;
    const connector = makeElement('arrow', scene.mode, { x, y, width, height }, {
      groupIds: [group],
      points: points.map((point) => ({ x: point.x - x, y: point.y - y })),
      startBinding: { elementId: from.id },
      endBinding: { elementId: to.id },
      style: { ...defaults, startHead: edge.mark.startsWith('<') ? defaults.endHead : 'none',
        endHead: edge.mark.endsWith('>') ? defaults.endHead : 'none',
        strokeStyle: edge.mark.includes('.') ? 'dashed' : 'solid' },
    });
    if (edge.text?.trim()) {
      labels.push(makeElement('text', scene.mode, { x: mid.x - 65, y: mid.y - 25, width: 130, height: 20 }, {
        text: edge.text.trim(), containerId: connector.id, groupIds: [group],
        style: { ...defaults, endHead: 'none', fontSize: 14, textAlign: 'center' },
      }));
    }
    return connector;
  });

  return { ...scene, elements: [...scene.elements, ...connectors, ...shapes.values(), ...labels] };
}
