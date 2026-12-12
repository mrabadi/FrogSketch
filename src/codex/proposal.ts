import { makeElement, moveElements, type Kind, type Scene, type SceneElement } from '../core/scene';
import type { CodexElementFields, CodexOperation, CodexProposal, CodexRequest } from './types';

type Fields = Record<string, unknown>;

const editableKinds = ['rectangle', 'diamond', 'ellipse', 'text', 'arrow', 'line', 'freedraw', 'frame'];
const labelKinds = ['rectangle', 'diamond', 'ellipse', 'arrow', 'line'];
const geometryKeys = ['x', 'y', 'width', 'height'] as const;
const appearanceKeys = ['stroke', 'fill', 'fontSize'] as const;
const bindingKeys = ['startElementId', 'endElementId'] as const;

const elementProperties: Fields = {
  kind: { type: 'string', enum: editableKinds },
  x: { type: 'number' }, y: { type: 'number' },
  width: { type: 'number', minimum: 0 }, height: { type: 'number', minimum: 0 },
  text: { type: 'string', maxLength: 4000 }, label: { type: 'string', maxLength: 4000 },
  stroke: { type: 'string', description: 'A six-digit hex color or transparent.' },
  fill: { type: 'string', description: 'A six-digit hex color or transparent.' },
  fontSize: { type: 'number', minimum: 1, maximum: 512 },
  startElementId: { type: 'string' }, endElementId: { type: 'string' },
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
          required: ['kind', ...geometryKeys], additionalProperties: false,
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
    'An add can create a shape with a bound label. An arrow can reference existing IDs or earlier add refs.',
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
  for (const key of geometryKeys) {
    const minimum = key === 'width' || key === 'height' ? 0 : -1_000_000;
    if ((adding || key in fields) && !coordinate(fields[key], minimum)) {
      throw new Error('Geometry must be finite and dimensions must be nonnegative.');
    }
  }
  for (const key of ['text', 'label'] as const) {
    if (!(key in fields)) continue;
    const value = fields[key];
    if (typeof value !== 'string' || value.length > 4000) {
      throw new Error('Text and labels must be strings up to 4,000 characters.');
    }
    if (key === 'label' && !labelKinds.includes(kind)) throw new Error('This shape cannot have a bound label.');
    if (key === 'text' && kind !== 'text' && kind !== 'frame') {
      throw new Error('Use label for shape text or update the existing text element.');
    }
  }
  for (const key of ['stroke', 'fill'] as const) {
    if (!(key in fields)) continue;
    const value = fields[key];
    if (typeof value !== 'string' || !/^(#[0-9a-f]{6}|transparent)$/i.test(value)) {
      throw new Error('Colors must be six-digit hex or transparent.');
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
}

export function validateProposal(
  value: unknown,
  request: Pick<CodexRequest, 'documentId' | 'revision' | 'elements'>,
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
        throw new Error('Only drawing shapes, paths, frames, and text can be added.');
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
): SceneElement {
  const { x = element.x, y = element.y, width = element.width, height = element.height } = changes;
  const next = { ...element, x, y, width, height, style: { ...element.style } };
  if (changes.text !== undefined) {
    if (element.kind === 'frame') next.name = changes.text;
    else {
      next.text = changes.text;
      next.originalText = undefined;
    }
  }
  if (changes.startElementId !== undefined) next.startBinding = { elementId: resolve(changes.startElementId) };
  if (changes.endElementId !== undefined) next.endBinding = { elementId: resolve(changes.endElementId) };
  for (const key of appearanceKeys) {
    if (key === 'fontSize') next.style.fontSize = changes.fontSize ?? element.style.fontSize;
    else next.style[key] = changes[key] ?? element.style[key];
  }
  const points = changes.points ?? resizedPoints(element, width, height);
  if (points) next.points = points;
  return next;
}

function withoutElement(elements: SceneElement[], id: string): SceneElement[] {
  return elements.filter(element => element.id !== id && element.containerId !== id).map(element => {
    const frameId = element.frameId === id ? undefined : element.frameId;
    const startBinding = element.startBinding?.elementId === id ? undefined : element.startBinding;
    const endBinding = element.endBinding?.elementId === id ? undefined : element.endBinding;
    if (frameId === element.frameId && startBinding === element.startBinding && endBinding === element.endBinding) {
      return element;
    }
    return { ...element, frameId, startBinding, endBinding };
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
      const { x, y, width, height } = fields;
      const element = changeElement(makeElement(fields.kind as Kind, scene.mode, { x, y, width, height }), fields, resolve);
      if (operation.ref) references.set(operation.ref, element.id);
      elements.push(element);
      if (fields.label) {
        const { x, y, width, height, style } = element;
        const labelHeight = style.fontSize * 1.25 * fields.label.split('\n').length;
        const labelY = y + height / 2 - (element.points ? labelHeight + 5 : labelHeight / 2);
        elements.push(makeElement('text', scene.mode, { x, y: labelY, width, height: labelHeight }, {
          text: fields.label, containerId: element.id, style: { ...style, textAlign: 'center' },
        }));
      }
    } else if (operation.type === 'remove') {
      elements = withoutElement(elements, resolve(operation.id));
    } else {
      const id = resolve(operation.id);
      const target = elements.find(element => element.id === id);
      if (target) {
        const delta = { x: (operation.changes.x ?? target.x) - target.x, y: (operation.changes.y ?? target.y) - target.y };
        elements = moveElements({ ...scene, elements }, new Set([id]), delta).elements;
      }
      elements = elements.map(element => element.id === id ? changeElement(element, operation.changes, resolve) : element);
    }
  }
  return { ...scene, elements };
}
