type DrawingLink = { kind: 'external'; url: string } | { kind: 'element'; id: string };

const elementPrefix = '#element=';
const legacyElementPrefix = 'frogsketch://element/';

export function elementLink(id: string): string {
  return elementPrefix + encodeURIComponent(id);
}

export function parseDrawingLink(value: unknown): DrawingLink | null {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) return null;
  const text = value.trim();
  const prefix = [elementPrefix, legacyElementPrefix].find(item => text.startsWith(item));
  if (prefix) {
    try {
      const id = decodeURIComponent(text.slice(prefix.length));
      return id.trim() && !/[\u0000-\u001f\u007f]/.test(id) ? { kind: 'element', id } : null;
    } catch {
      return null;
    }
  }
  if (!/^https?:\/\//i.test(text)) return null;
  try {
    const target = new URL(text);
    return target.hostname ? { kind: 'external', url: target.href } : null;
  } catch {
    return null;
  }
}

export function externalDrawingUrl(value: unknown): string | null {
  const target = parseDrawingLink(value);
  return target?.kind === 'external' ? target.url : null;
}
