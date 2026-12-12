import { useState } from 'react';
import { editableFlowchart } from '../core/mermaid';
import { makeElement, type Point, type Scene } from '../core/scene';
import { Dialog } from './WorkDialogs';
import { errorMessage } from './useDocument';

async function renderOtherDiagram(text: string, scene: Scene, at: Point): Promise<Scene> {
  const { default: mermaid } = await import('mermaid');
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    htmlLabels: false,
    theme: 'neutral',
    suppressErrorRendering: true,
  });
  const id = 'frog-mermaid-' + crypto.randomUUID();
  const { svg } = await mermaid.render(id, text);
  const document = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const graphic = document.documentElement;
  if (graphic.localName !== 'svg') throw new Error('Could not render the diagram.');
  const viewBox = graphic.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
  const width = Math.max(1, viewBox?.[2] || 600);
  const height = Math.max(1, viewBox?.[3] || 400);
  if (![width, height].every(Number.isFinite)) throw new Error('The diagram dimensions are invalid.');

  graphic.setAttribute('width', String(width));
  graphic.setAttribute('height', String(height));
  graphic.querySelectorAll('script, foreignObject, iframe').forEach(element => element.remove());
  for (const element of graphic.querySelectorAll('*')) {
    for (const attribute of Array.from(element.attributes)) {
      if (attribute.name.startsWith('on') || (attribute.localName === 'href' && !attribute.value.startsWith('#'))) {
        element.removeAttributeNode(attribute);
      }
    }
  }

  const image = new Blob([new XMLSerializer().serializeToString(graphic)], { type: 'image/svg+xml' });
  const portableDataURL = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(image);
  });

  const fileId = crypto.randomUUID();
  const scale = Math.min(1, 760 / Math.max(width, height));
  const element = makeElement('image', scene.mode, { ...at, width: width * scale, height: height * scale }, {
    fileId, name: 'Mermaid diagram',
  });
  return {
    ...scene,
    elements: [...scene.elements, element],
    files: { ...scene.files, [fileId]: { dataURL: portableDataURL, mimeType: 'image/svg+xml' } },
  };
}

export function MermaidDialog({ scene, at, dismiss, apply }: {
  scene: Scene;
  at: Point;
  dismiss: () => void;
  apply: (next: Scene) => void;
}) {
  const [source, setSource] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function insert() {
    setBusy(true);
    setError('');
    try {
      if (source.length > 32_000) throw new Error('Use a Mermaid diagram under 32,000 characters.');
      const result = editableFlowchart(source, scene, at) ?? await renderOtherDiagram(source, scene, at);
      apply(result);
      dismiss();
    } catch (error) {
      setError('Could not read the Mermaid diagram. ' + errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return <Dialog title="Insert Mermaid diagram" dismiss={dismiss}>
    <label className="form-field">Mermaid source
      <textarea autoFocus aria-label="Mermaid source" rows={10} spellCheck={false} value={source}
        onChange={event => setSource(event.target.value)} placeholder={'flowchart LR\n  A[Start] --> B[Finish]'} />
    </label>
    {error && <p className="error-message" role="alert">{error}</p>}
    <div className="dialog-footer">
      <div className="dialog-spacer" />
      <button type="button" onClick={dismiss}>Cancel</button>
      <button type="button" className="primary" disabled={busy || !source.trim()} onClick={() => void insert()}>
        {busy ? 'Rendering…' : 'Insert diagram'}
      </button>
    </div>
  </Dialog>;
}
