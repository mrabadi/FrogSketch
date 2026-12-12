import { useState } from 'react';
import { chartElements, parseChartData, type ChartType } from '../core/charts';
import type { Point, Scene } from '../core/scene';
import { Dialog } from './WorkDialogs';

export function ChartDialog({ scene, at, initialData = '', dismiss, apply }: {
  scene: Scene;
  at: Point;
  initialData?: string;
  dismiss: () => void;
  apply: (next: Scene) => void;
}) {
  const [source, setSource] = useState(initialData);
  const [type, setType] = useState<ChartType>('bar');
  const data = parseChartData(source);

  function insert() {
    if (!data) return;
    apply({ ...scene, elements: [...scene.elements, ...chartElements(data, scene.mode, at, type)] });
    dismiss();
  }

  return <Dialog title="Chart from data" dismiss={dismiss}>
    <label className="form-field">Spreadsheet cells
      <textarea autoFocus aria-label="Spreadsheet cells" rows={9} value={source}
        onChange={(event) => setSource(event.target.value)} placeholder={'Label\tValue\nJanuary\t12\nFebruary\t18'} />
    </label>
    <div className="dialog-controls">
      <label>Chart type<select value={type} onChange={(event) => setType(event.target.value === 'line' ? 'line' : 'bar')}>
        <option value="bar">Bar chart</option>
        <option value="line">Line chart</option>
      </select></label>
      {source && !data && <p className="error-message" role="status">Provide at least two rows and a numeric column.</p>}
    </div>
    <div className="dialog-footer">
      <div className="dialog-spacer" />
      <button type="button" onClick={dismiss}>Cancel</button>
      <button type="button" className="primary" disabled={!data} onClick={insert}>Insert chart</button>
    </div>
  </Dialog>;
}
