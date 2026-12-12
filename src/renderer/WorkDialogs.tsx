import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { boundsOf, convertScene, selectedElements } from '../core/scene';
import type { Mode, Scene } from '../core/scene';
import type { ExportFormat } from '../desktop/api';
import { SceneArtwork, exportGraphic } from './Diagram';
import { Icon } from './tools';
import { bytes, errorMessage } from './useDocument';

export function Dialog({ title, children, dismiss, wide = false }: { title: string; children: ReactNode; dismiss: () => void; wide?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return <dialog
    ref={dialog}
    className={'work-dialog' + (wide ? ' work-dialog-wide' : '')}
    aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); dismiss(); }}
    onClick={event => {
      if (event.target === event.currentTarget) {
        const rect = event.currentTarget.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dismiss();
      }
    }}
  >
    <div className="dialog-heading"><h2 id={heading}>{title}</h2><button className="icon-button" type="button" onClick={dismiss} aria-label="Close dialog"><Icon name="x" /></button></div>
    {children}
  </dialog>;
}

type Artwork = Awaited<ReturnType<typeof exportGraphic>>;

export function ExportDialog({ scene, selection, dismiss, write, copy }: {
  scene: Scene;
  selection: ReadonlySet<string>;
  dismiss: () => void;
  write: (format: ExportFormat, data: Uint8Array) => Promise<boolean>;
  copy: (data: Uint8Array) => Promise<void>;
}) {
  const [include, setInclude] = useState(selection.size ? 'selection' : 'drawing');
  const [padding, setPadding] = useState(0);
  const [background, setBackground] = useState(false);
  const [scale, setScale] = useState(1);
  const [embedScene, setEmbedScene] = useState(false);
  const [result, setResult] = useState<{ artwork: Artwork; url: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let stale = false;
    let url: string | undefined;
    setResult(null);
    setError('');
    void exportGraphic(scene, {
      ids: include === 'selection' ? selection : undefined, padding, background, scale, embedScene,
    }).then(artwork => {
      if (stale) return;
      url = URL.createObjectURL(new Blob([artwork.png.slice().buffer as ArrayBuffer], { type: 'image/png' }));
      setResult({ artwork, url });
    }).catch(error => {
      if (!stale) setError(errorMessage(error));
    });
    return () => {
      stale = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [scene, selection, include, padding, background, scale, embedScene]);

  async function exportFile(format: ExportFormat) {
    if (!result || saving) return;
    setError('');
    setSaving(true);
    try {
      const data = format === 'svg' ? bytes(result.artwork.svg) : result.artwork[format];
      if (await write(format, data)) dismiss();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  async function copyPreview() {
    if (!result || saving) return;
    setSaving(true);
    setError('');
    try {
      await copy(result.artwork.png);
      dismiss();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return <Dialog title="Export drawing" dismiss={dismiss}>
    <div className="graphic-preview">
      {result ? <img src={result.url} alt="Export preview" /> : <span>{error ? 'Preview unavailable' : 'Preparing preview…'}</span>}
    </div>
    <div className="export-metadata" aria-live="polite" aria-label="Export dimensions">{result ? result.artwork.width + ' × ' + result.artwork.height + ' px' : ' '}</div>
    <div className="dialog-controls export-controls">
      <label>Include<select aria-label="Include" value={include} onChange={event => setInclude(event.target.value)}><option value="drawing">Entire drawing</option>{selection.size > 0 && <option value="selection">Selection</option>}</select></label>
      <label>Padding (px)<input type="number" inputMode="numeric" min={0} max={500} value={padding} onChange={event => setPadding(Math.min(500, Math.max(0, Math.round(event.target.valueAsNumber) || 0)))} /></label>
      <label>Background<select aria-label="Background" value={background ? 'canvas' : 'transparent'} onChange={event => setBackground(event.target.value === 'canvas')}><option value="transparent">Transparent</option><option value="canvas">Canvas color</option></select></label>
      <label>Scale<select aria-label="Scale" value={scale} onChange={event => setScale(Number(event.target.value))}>{[1, 2, 3].map(value => <option key={value} value={value}>{value}×</option>)}</select></label>
    </div>
    <label className="checkbox-field"><input type="checkbox" checked={embedScene} onChange={event => setEmbedScene(event.target.checked)} />Embed editable scene in PNG and SVG</label>
    {error && <p className="error-message" role="alert">{error}</p>}
    <div className="dialog-footer">
      <button type="button" onClick={copyPreview} disabled={!result || saving}>Copy image</button>
      <div className="dialog-spacer" />
      <button type="button" onClick={() => void exportFile('svg')} disabled={!result || saving}>SVG</button>
      <button type="button" onClick={() => void exportFile('pdf')} disabled={!result || saving}>PDF</button>
      <button className="primary" type="button" onClick={() => void exportFile('png')} disabled={!result || saving}>PNG</button>
    </div>
  </Dialog>;
}

function ConversionArtwork({ scene, selection }: { scene: Scene; selection?: ReadonlySet<string> }) {
  const elements = selection ? selectedElements(scene, selection) : scene.elements;
  const box = boundsOf(elements);
  if (!box) return <div className="conversion-preview">No artwork</div>;
  return <svg role="img" aria-label="Drawing style preview" className="conversion-preview" viewBox={[box.x - 16, box.y - 16, box.width + 32, box.height + 32].join(' ')} style={{ background: scene.background }}>
    <SceneArtwork scene={scene} elements={elements} />
  </svg>;
}

export function ConversionDialog({ scene, selection, dismiss, apply }: { scene: Scene; selection: ReadonlySet<string>; dismiss: () => void; apply: (scene: Scene) => void }) {
  const [scope, setScope] = useState(selection.size ? 'selection' : 'drawing');
  const [target, setTarget] = useState<Mode>(scene.mode === 'professional' ? 'sketch' : 'professional');
  const selected = scope === 'selection' ? new Set(selectedElements(scene, selection).map(element => element.id)) : undefined;
  const converted = convertScene(scene, target, selected);

  return <Dialog title="Convert drawing style" dismiss={dismiss} wide>
    <div className="dialog-controls conversion-controls">
      <label>Include<select aria-label="Include" value={scope} onChange={event => setScope(event.target.value)}><option value="drawing">Entire drawing</option>{selection.size > 0 && <option value="selection">Selection</option>}</select></label>
      <label>Convert to<select aria-label="Convert to" value={target} onChange={event => setTarget(event.target.value === 'sketch' ? 'sketch' : 'professional')}><option value="professional">Professional</option><option value="sketch">Sketch</option></select></label>
    </div>
    <div className="conversion-comparison">
      <figure><figcaption>Original</figcaption><ConversionArtwork scene={scene} selection={selected} /></figure>
      <figure><figcaption>Preview</figcaption><ConversionArtwork scene={converted} selection={selected} /></figure>
    </div>
    <div className="dialog-footer"><div className="dialog-spacer" /><button type="button" onClick={dismiss}>Cancel</button><button className="primary" type="button" onClick={() => { apply(converted); dismiss(); }}>Convert</button></div>
  </Dialog>;
}
