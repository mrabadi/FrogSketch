import type { CodexBridge } from '../codex/types';

export type DrawingFile = {
  id: string;
  name: string;
  path: string;
};

export type OpenedDrawing = {
  file: DrawingFile;
  data: Uint8Array;
};

export type RecoveredDrawing = {
  data: Uint8Array;
  filename: string;
  dirty: boolean;
  file: DrawingFile | null;
};

export type ClipboardContents = {
  png?: Uint8Array;
  text?: string;
  drawing?: string;
};

export type ExportFormat = 'png' | 'svg' | 'pdf';

export interface DesktopBridge {
  openDrawing(request?: { recentId?: string; ingressId?: string }): Promise<OpenedDrawing | null>;
  activateDrawing(id: string | null): Promise<void>;
  saveDrawing(request: { data: Uint8Array; fileId: string | null; saveAs?: boolean; suggestedName?: string }): Promise<DrawingFile | null>;
  saveLibrary(request: { data: Uint8Array }): Promise<{ name: string; path: string } | null>;
  listRecents(): Promise<DrawingFile[]>;
  saveRecovery(recovery: { data: Uint8Array; dirty: boolean } | null, fileId: string | null): Promise<void>;
  loadRecovery(): Promise<RecoveredDrawing | null>;
  pickImage(): Promise<{ name: string; mimeType: string; data: Uint8Array } | null>;
  exportImage(request: { format: ExportFormat; data: Uint8Array; suggestedName?: string }): Promise<{ name: string; path: string } | null>;
  copy(contents: ClipboardContents): Promise<void>;
  readClipboard(): Promise<ClipboardContents>;
  confirmDiscard(): Promise<'save' | 'discard' | 'cancel'>;
  showItem(fileId: string): Promise<void>;
  openLink(url: string): Promise<void>;
  quit(): Promise<void>;
  completeClose(allow: boolean): Promise<void>;
  onCloseRequest(callback: () => void): () => void;
  onOpenRequest(callback: (ingressId: string) => void): () => void;
  codex: CodexBridge;
}

declare global {
  interface Window {
    frogSketch?: DesktopBridge;
  }
}
