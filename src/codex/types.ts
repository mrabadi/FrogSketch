import type { Bounds, ConnectorSide, Kind, Mode, Style } from '../core/scene';

export interface CodexModel {
  id: string;
  name: string;
  efforts: string[];
  defaultEffort: string;
  tiers: { id: string; name: string }[];
  isDefault: boolean;
}

export interface CodexState {
  status: 'disconnected' | 'connecting' | 'signing-in' | 'connected';
  models: CodexModel[];
  message?: string;
}

export interface CodexDrawingContext {
  mode?: Mode;
  background?: string;
  selectedIds?: readonly string[];
  viewport?: Bounds;
  creationStyles?: Partial<Record<Kind, Style>>;
}

export interface CodexRequest extends CodexDrawingContext {
  prompt: string;
  documentId: string;
  revision: number;
  elements: readonly unknown[];
  model?: string;
  effort?: string;
  serviceTier?: string;
}

export interface CodexElementFields {
  kind: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  text?: string;
  stroke?: string;
  fill?: string;
  fontSize?: number;
  startElementId?: string;
  endElementId?: string;
  startPort?: ConnectorSide;
  endPort?: ConnectorSide;
  points?: { x: number; y: number }[];
}

export type CodexOperation =
  | { type: 'add'; element: CodexElementFields & { label?: string }; ref?: string }
  | { type: 'update'; id: string; changes: Partial<Omit<CodexElementFields, 'kind'>> }
  | { type: 'remove'; id: string };

export interface CodexProposal {
  documentId: string;
  revision: number;
  summary: string;
  operations: CodexOperation[];
  creationStyles?: CodexDrawingContext['creationStyles'];
}

export interface CodexResult {
  text: string;
  proposal: CodexProposal | null;
}

export type CodexEvent = { type: 'state'; state: CodexState } | { type: 'delta'; text: string };

export interface CodexBridge {
  connect(): Promise<CodexState>;
  send(request: CodexRequest): Promise<CodexResult>;
  stop(): Promise<void>;
  disconnect(): Promise<void>;
  subscribe(listener: (event: CodexEvent) => void): () => void;
}
