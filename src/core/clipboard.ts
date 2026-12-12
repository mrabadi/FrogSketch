import { decodeDrawing, encodeDrawing } from './formats';
import { selectedElements } from './scene';
import type { Scene } from './scene';

const legacyClipboard = 'excalidraw/clipboard';
const legacyApiClipboard = 'excalidraw-api/clipboard';

export function encodeClipboardSelection(scene: Scene, ids: ReadonlySet<string>) {
  const elements = selectedElements(scene, ids);
  if (!elements.length) return null;
  const assetIds = new Set(elements.map(element => element.fileId).filter(Boolean));
  const files = Object.fromEntries(Object.entries(scene.files).filter(([id]) => assetIds.has(id)));
  const selection = { ...scene, legacy: undefined, elements, files };
  const legacy = JSON.parse(encodeDrawing(selection, 'excalidraw'));
  return {
    drawing: encodeDrawing(selection, 'rbbt'),
    text: JSON.stringify({ type: legacyClipboard, elements: legacy.elements, files: legacy.files }),
  };
}

export async function decodeClipboardScene({ drawing, text }: { drawing?: string; text?: string }): Promise<Scene | null> {
  const encoder = new TextEncoder();
  if (drawing) {
    const decoded = await decodeDrawing(encoder.encode(drawing), 'clipboard.rbbt').catch(() => null);
    if (decoded) return decoded;
  }
  const source = text?.trim();
  if (!source?.startsWith('{')) return null;
  try {
    const data = JSON.parse(source);
    const legacySelection = data.type === legacyClipboard || data.type === legacyApiClipboard;
    const document = legacySelection ? JSON.stringify({ ...data, type: 'excalidraw', version: 2 }) : source;
    return await decodeDrawing(encoder.encode(document), 'clipboard.excalidraw');
  } catch {
    return null;
  }
}
