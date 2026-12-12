import {
  boundsOf, centerOf, connectorBindingGap, connectorFixedPoint, connectorPorts, makeElement, moveElements, nearConnectorOutline,
  reflowArrowBindings, rotated, routeBoundArrow, type ConnectorSide, type Kind, type Point, type Scene, type SceneElement,
} from '../core/scene';
import { codexColor } from './appearance';
import type { CodexElementFields, CodexOperation, CodexProposal, CodexRequest } from './types';

type Fields = Record<string, unknown>;

const editableKinds = ['rectangle', 'diamond', 'ellipse', 'text', 'arrow', 'line', 'freedraw'];
const labelKinds = ['rectangle', 'diamond', 'ellipse', 'arrow', 'line'];
const geometryKeys = ['x', 'y', 'width', 'height'] as const;
const appearanceKeys = ['stroke', 'fill', 'fontSize'] as const;
const bindingKeys = ['startElementId', 'endElementId'] as const;
const ports: readonly ConnectorSide[] = ['top', 'right', 'bottom', 'left'];

const elementProperties: Fields = {
  kind: { type: 'string', enum: editableKinds },
  x: { type: 'number' }, y: { type: 'number' },
  width: { type: 'number', minimum: 0 }, height: { type: 'number', minimum: 0 },
  text: { type: 'string', maxLength: 4000 }, label: { type: 'string', maxLength: 4000 },
  stroke: { type: 'string', description: 'Current palette family ID such as blue, or a six-digit hex color or transparent. Omit to keep the current tool color.' },
  fill: { type: 'string', description: 'Current palette family ID such as blue for its background swatch, a six-digit hex color, or transparent. Omit to keep the current tool fill.' },
  fontSize: { type: 'number', minimum: 1, maximum: 512 },
  startElementId: { type: 'string', description: 'Existing element ID or an earlier add.ref for the source shape.' },
  endElementId: { type: 'string', description: 'Existing element ID or an earlier add.ref for the destination shape.' },
  startPort: { type: 'string', enum: ports, description: 'Optional shape-local side on the source. Requires startElementId.' },
  endPort: { type: 'string', enum: ports, description: 'Optional shape-local side on the destination. Requires endElementId.' },
  points: {
    type: 'array', minItems: 2, maxItems: 256,
    description: 'Polyline points relative to x and y. The default is a straight line from origin to width, height.',
    items: {
      type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } },
      required: ['x', 'y'], additionalProperties: false,
    },
  },
};
const patchProperties = Object.fromEntries(Object.entries(elementProperties)
  .filter(([name]) => name !== 'kind' && name !== 'label'));

const operationSchema = {
  oneOf: [
    {
      type: 'object', additionalProperties: false, required: ['type', 'element'],
      properties: {
        type: { const: 'add' },
        ref: { type: 'string', description: 'Optional unique name for referencing this new element later in the proposal.' },
        element: {
          type: 'object', properties: elementProperties,
          required: ['kind'], additionalProperties: false,
          anyOf: [
            { required: [...geometryKeys] },
            { properties: { kind: { const: 'arrow' } }, required: ['startElementId', 'endElementId'] },
          ],
        },
      },
    },
    {
      type: 'object', additionalProperties: false, required: ['type', 'id', 'changes'],
      properties: {
        type: { const: 'update' }, id: { type: 'string' },
        changes: { type: 'object', properties: patchProperties, additionalProperties: false },
      },
    },
    {
      type: 'object', additionalProperties: false, required: ['type', 'id'],
      properties: { type: { const: 'remove' }, id: { type: 'string' } },
    },
  ],
};

export const proposalTool = {
  type: 'function',
  name: 'scene_v1_propose',
  description: [
    'Stage one atomic proposal for the user to review.',
    'Read the revision before proposing. Coordinates are scene pixels.',
    'An add can create a shape with a bound label. Give an arrow both element references and omit geometry to connect shapes automatically.',
    'A successful call replaces this turn’s previous proposal. Use one batch for related edits.',
  ].join(' '),
  inputSchema: {
    type: 'object', additionalProperties: false, required: ['summary', 'expectedRevision', 'operations'],
    properties: {
      summary: { type: 'string', maxLength: 280 },
      expectedRevision: { type: 'integer', minimum: 0 },
      operations: { type: 'array', minItems: 1, maxItems: 64, items: operationSchema },
    },
  },
};

function object(value: unknown): Fields {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {};
}

function onlyKeys(fields: Fields, keys: readonly string[]): void {
  if (Object.keys(fields).some(name => !keys.includes(name))) {
    throw new Error('Only the declared proposal fields are supported.');
  }
}

function identifier(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128;
}

function coordinate(value: unknown, minimum = -1_000_000, maximum = 1_000_000): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum;
}

function checkElementFields(fields: Fields, kind: string, adding: boolean, visible: Map<string, Fields>): void {
  onlyKeys(fields, Object.keys(adding ? elementProperties : patchProperties));
  const automatic = adding && kind === 'arrow' && bindingKeys.every(key => identifier(fields[key])) &&
    !geometryKeys.some(key => key in fields) && !('points' in fields);
  for (const key of geometryKeys) {
    const minimum = key === 'width' || key === 'height' ? 0 : -1_000_000;
    if (!automatic && (adding || key in fields) && !coordinate(fields[key], minimum)) {
      throw new Error('Supply finite x, y, width, and height, or omit all coordinates and points for an arrow with both endpoint references.');
    }
  }
  for (const key of ['text', 'label'] as const) {
    if (!(key in fields)) continue;
    const value = fields[key];
    if (typeof value !== 'string' || value.length > 4000) {
      throw new Error('Text and labels must be strings up to 4,000 characters.');
    }
    if (key === 'label' && !labelKinds.includes(kind)) throw new Error('This shape cannot have a bound label.');
    if (key === 'text' && kind !== 'text') {
      throw new Error('Use label for shape text or update the existing text element.');
    }
  }
  for (const key of ['stroke', 'fill'] as const) {
    if (!(key in fields)) continue;
    const value = fields[key];
    if (typeof value !== 'string' || !codexColor(value, 'professional', key)) {
      throw new Error('Use a palette family ID, six-digit hex, or transparent for colors.');
    }
  }
  if ('fontSize' in fields && !coordinate(fields.fontSize, 1, 512)) {
    throw new Error('Font size must be between 1 and 512.');
  }
  if ('points' in fields) {
    if (!['line', 'arrow', 'freedraw'].includes(kind) || !Array.isArray(fields.points) ||
        fields.points.length < 2 || fields.points.length > 256) {
      throw new Error('A line, arrow, or freehand path may contain 2 to 256 points.');
    }
    for (const value of fields.points) {
      const point = object(value);
      onlyKeys(point, ['x', 'y']);
      if (!coordinate(point.x) || !coordinate(point.y)) throw new Error('Each point needs finite x and y coordinates.');
    }
  }
  for (const key of bindingKeys) {
    if (!(key in fields)) continue;
    const target = fields[key];
    if (!['line', 'arrow'].includes(kind) || !identifier(target) ||
        !['rectangle', 'diamond', 'ellipse', 'text', 'image'].includes(String(visible.get(target)?.kind))) {
      throw new Error('A connector must reference an existing shape or a shape added earlier in this proposal.');
    }
  }
  for (const [portKey, bindingKey] of [['startPort', 'startElementId'], ['endPort', 'endElementId']] as const) {
    if (!(portKey in fields)) continue;
    const port = fields[portKey];
    if (kind !== 'arrow' || !identifier(fields[bindingKey]) || !ports.some(side => side === port)) {
      throw new Error(portKey + ' must be top, right, bottom, or left and include ' + bindingKey + ' on the same arrow operation.');
    }
  }
}

export function validateProposal(
  value: unknown,
  request: Pick<CodexRequest, 'documentId' | 'revision' | 'elements' | 'creationStyles'>,
): CodexProposal {
  const args = object(value);
  onlyKeys(args, ['summary', 'expectedRevision', 'operations']);
  if (args.expectedRevision !== request.revision) throw new Error('Read the current drawing revision before proposing changes.');
  if (typeof args.summary !== 'string' || !args.summary.trim() || args.summary.length > 280) {
    throw new Error('Describe the proposal in 280 characters or fewer.');
  }
  if (!Array.isArray(args.operations) || !args.operations.length || args.operations.length > 64) {
    throw new Error('A proposal must contain between 1 and 64 operations.');
  }
  const visible = new Map<string, Fields>();
  for (const value of request.elements) {
    const element = object(value);
    if (identifier(element.id)) visible.set(element.id, element);
  }
  for (const operationValue of args.operations) {
    const operation = object(operationValue);
    if (operation.type === 'add') {
      onlyKeys(operation, ['type', 'element', 'ref']);
      const element = object(operation.element);
      if (typeof element.kind !== 'string' || !editableKinds.includes(element.kind)) {
        throw new Error('Only drawing shapes, paths, and text can be added.');
      }
      checkElementFields(element, element.kind, true, visible);
      if (operation.ref !== undefined) {
        if (!identifier(operation.ref) || visible.has(operation.ref)) {
          throw new Error('Each added shape reference must be unique.');
        }
        visible.set(operation.ref, element);
      }
      continue;
    }
    if (operation.type !== 'update' && operation.type !== 'remove') throw new Error('Unknown scene operation.');
    onlyKeys(operation, operation.type === 'update' ? ['type', 'id', 'changes'] : ['type', 'id']);
    const target = identifier(operation.id) ? visible.get(operation.id) : undefined;
    if (!target || target.locked || !editableKinds.includes(String(target.kind))) {
      throw new Error('The proposal targets a missing, locked, or unsupported element.');
    }
    const id = operation.id as string;
    if (operation.type === 'remove') {
      visible.delete(id);
      for (const [childId, child] of visible) {
        if (child.containerId === id) visible.delete(childId);
      }
      continue;
    }
    const changes = object(operation.changes);
    if (!Object.keys(changes).length) throw new Error('An update needs at least one change.');
    checkElementFields(changes, String(target.kind), false, visible);
  }

  return {
    documentId: request.documentId, revision: request.revision,
    summary: args.summary.trim(), operations: structuredClone(args.operations) as CodexOperation[],
    ...(request.creationStyles && { creationStyles: structuredClone(request.creationStyles) }),
  };
}

function resizedPoints(element: SceneElement, width: number, height: number): SceneElement['points'] {
  if (['line', 'arrow', 'freedraw'].includes(element.kind) && !element.points?.length) {
    return [{ x: 0, y: 0 }, { x: width, y: height }];
  }
  if (width === element.width && height === element.height) return element.points;
  return element.points?.map(({ x, y }) => ({
    x: element.width ? x * width / element.width : x,
    y: element.height ? y * height / element.height : y,
  }));
}

function changeElement(
  element: SceneElement,
  changes: Partial<CodexElementFields>,
  resolve: (id: string) => string,
  mode: Scene['mode'],
): SceneElement {
  const { x = element.x, y = element.y, width = element.width, height = element.height } = changes;
  const next = { ...element, x, y, width, height, style: { ...element.style } };
  if (changes.text !== undefined) {
    next.text = changes.text;
    next.originalText = undefined;
  }
  if (changes.startElementId !== undefined) next.startBinding = { elementId: resolve(changes.startElementId) };
  if (changes.endElementId !== undefined) next.endBinding = { elementId: resolve(changes.endElementId) };
  for (const key of appearanceKeys) {
    if (key === 'fontSize') next.style.fontSize = changes.fontSize ?? element.style.fontSize;
    else if (changes[key] !== undefined) next.style[key] = codexColor(changes[key], mode, key) ?? element.style[key];
  }
  const points = changes.points ?? resizedPoints(element, width, height);
  if (points) next.points = points;
  return next;
}

function facingPort(shape: SceneElement, other: Point, fallback: 'right' | 'left') {
  const center = centerOf(shape);
  const direction = { x: other.x - center.x, y: other.y - center.y };
  if (!direction.x && !direction.y) direction.x = fallback === 'right' ? 1 : -1;
  const alignment = ({ outward }: ReturnType<typeof connectorPorts>[number]) =>
    outward.x * direction.x + outward.y * direction.y;
  return connectorPorts(shape).reduce((best, port) => alignment(port) > alignment(best) ? port : best);
}

function fitConnector(element: SceneElement, points: Point[]): SceneElement {
  const box = boundsOf([{ ...element, angle: 0, points }])!;
  const center = rotated(centerOf(box), centerOf(element), element.angle);
  const rebase = ({ x, y }: Point) => ({ x: x + element.x - box.x, y: y + element.y - box.y });
  return {
    ...element, ...box, x: center.x - box.width / 2, y: center.y - box.height / 2,
    points: points.map(rebase), elbowWaypoints: element.elbowWaypoints?.map(rebase),
  };
}

function layOutConnector(scene: Scene, element: SceneElement, fields: Partial<CodexElementFields>, automatic: boolean) {
  if (element.kind !== 'arrow' || !element.points || !bindingKeys.some(key => fields[key] !== undefined)) return element;
  const points = [...element.points];
  const last = points.length - 1;
  const elbow = element.style.arrowStyle === 'elbow';
  const source = scene.elements.find(shape => shape.id === element.startBinding?.elementId);
  const destination = scene.elements.find(shape => shape.id === element.endBinding?.elementId);
  const center = centerOf(element);
  const world = (point: Point) => rotated({ x: element.x + point.x, y: element.y + point.y }, center, element.angle);
  const firstProbe = world(points[0]);
  const lastProbe = world(points[last]);
  const attached = (shape: SceneElement | undefined, probe: Point, toward: Point, start: boolean): SceneElement['startBinding'] => {
    if (!shape || fields[start ? 'startElementId' : 'endElementId'] === undefined) return;
    const requested = fields[start ? 'startPort' : 'endPort'];
    const port = requested ? connectorPorts(shape).find(port => port.side === requested)! : facingPort(shape, toward, start ? 'right' : 'left');
    const point = !requested && !automatic && nearConnectorOutline(shape, probe) ? probe : {
      x: port.contact.x + connectorBindingGap * port.outward.x,
      y: port.contact.y + connectorBindingGap * port.outward.y,
    };
    const unrotated = rotated(point, center, -element.angle);
    points[start ? 0 : last] = { x: unrotated.x - element.x, y: unrotated.y - element.y };
    if (!elbow) return { elementId: shape.id };
    return { elementId: shape.id, focus: 0, gap: 0, fixedPoint: connectorFixedPoint(shape, point) };
  };
  const startBinding = attached(source, firstProbe, destination ? centerOf(destination) : lastProbe, true) ?? element.startBinding;
  const endBinding = attached(destination, lastProbe, source ? centerOf(source) : firstProbe, false) ?? element.endBinding;
  const elbowWaypoints = elbow && fields.points ? points.slice(1, -1) : element.elbowWaypoints;
  const connected = { ...element, points, startBinding, endBinding, elbowWaypoints };
  return fitConnector(connected, elbow ? routeBoundArrow(scene, connected) : points);
}

function withoutElement(elements: SceneElement[], id: string): SceneElement[] {
  return elements.filter(element => element.id !== id && element.containerId !== id).map(element => {
    const startBinding = element.startBinding?.elementId === id ? undefined : element.startBinding;
    const endBinding = element.endBinding?.elementId === id ? undefined : element.endBinding;
    if (startBinding === element.startBinding && endBinding === element.endBinding) {
      return element;
    }
    return { ...element, startBinding, endBinding };
  });
}

export function applyProposal(scene: Scene, proposal: CodexProposal, currentRevision: number): Scene {
  if (proposal.documentId !== scene.id || proposal.revision !== currentRevision) {
    throw new Error('The drawing changed. Ask Codex for a new proposal.');
  }
  const { operations } = validateProposal({
    summary: proposal.summary, expectedRevision: proposal.revision, operations: proposal.operations,
  }, { documentId: scene.id, revision: currentRevision, elements: scene.elements });

  let elements = [...scene.elements];
  const references = new Map<string, string>();
  const resolve = (reference: string) => references.get(reference) ?? reference;
  for (const operation of operations) {
    if (operation.type === 'add') {
      const fields = operation.element;
      const { x = 0, y = 0, width = 0, height = 0 } = fields;
      const kind = fields.kind as Kind;
      const defaults = proposal.creationStyles?.[kind];
      const base = makeElement(kind, scene.mode, { x, y, width, height });
      if (defaults) base.style = { ...defaults, endHead: kind === 'arrow' ? defaults.endHead : 'none' };
      const added = changeElement(base, fields, resolve, scene.mode);
      const element = layOutConnector({ ...scene, elements }, added, fields, fields.x === undefined);
      if (operation.ref) references.set(operation.ref, element.id);
      elements.push(element);
      if (fields.label) {
        const { x, y, width, height, style } = element;
        const labelHeight = style.fontSize * 1.25 * fields.label.split('\n').length;
        const labelY = y + height / 2 - (element.points ? labelHeight + 5 : labelHeight / 2);
        elements.push(makeElement('text', scene.mode, { x, y: labelY, width, height: labelHeight }, {
          text: fields.label, containerId: element.id, textFollowsStroke: true, style: { ...style, textAlign: 'center' },
        }));
      }
    } else if (operation.type === 'remove') {
      elements = withoutElement(elements, resolve(operation.id));
    } else {
      const id = resolve(operation.id);
      const { changes } = operation;
      const target = elements.find(element => element.id === id);
      if (target) {
        const delta = { x: (changes.x ?? target.x) - target.x, y: (changes.y ?? target.y) - target.y };
        elements = moveElements({ ...scene, elements }, new Set([id]), delta).elements;
      }
      const beforeUpdate = { ...scene, elements };
      elements = elements.map(element => element.id === id
        ? layOutConnector(beforeUpdate, changeElement(element, changes, resolve, scene.mode), changes, false)
        : element);
      if (target && target.kind !== 'arrow' &&
          ((changes.width ?? target.width) !== target.width || (changes.height ?? target.height) !== target.height)) {
        elements = reflowArrowBindings(beforeUpdate, { ...scene, elements }).elements;
      }
    }
  }
  return { ...scene, elements };
}
