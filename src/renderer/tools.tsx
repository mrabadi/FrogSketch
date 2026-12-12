import type { ReactNode } from 'react';
import type { Kind } from '../core/scene';

export type Tool = Exclude<Kind, 'embeddable' | 'unknown'> | 'select' | 'hand' | 'eraser';

export const tools: { id: Tool; label: string; shortcut: string; number?: string }[] = [
  { id: 'hand', label: 'Hand', shortcut: 'H' },
  { id: 'select', label: 'Select', shortcut: 'V', number: '1' },
  { id: 'rectangle', label: 'Rectangle', shortcut: 'R', number: '2' },
  { id: 'diamond', label: 'Diamond', shortcut: 'D', number: '3' },
  { id: 'ellipse', label: 'Ellipse', shortcut: 'O', number: '4' },
  { id: 'arrow', label: 'Arrow', shortcut: 'A', number: '5' },
  { id: 'line', label: 'Line', shortcut: 'L', number: '6' },
  { id: 'freedraw', label: 'Pen', shortcut: 'P', number: '7' },
  { id: 'text', label: 'Text', shortcut: 'T', number: '8' },
  { id: 'image', label: 'Insert image', shortcut: '9', number: '9' },
  { id: 'frame', label: 'Frame', shortcut: 'F' },
  { id: 'eraser', label: 'Eraser', shortcut: 'E', number: '0' },
];

const icons: Record<string, ReactNode> = {
  select: <path d="m5 3 14 10-6 1.5L10 21 5 3Z" />,
  hand: <path d="M8 13V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v6a6 6 0 0 1-6 6h-1c-2 0-3.8-1-5-2.7l-3.3-4.6a1.5 1.5 0 0 1 2.3-1.9L8 13Z" />,
  rectangle: <rect x="4" y="5" width="16" height="14" rx="2" />,
  diamond: <path d="m12 3 9 9-9 9-9-9 9-9Z" />,
  ellipse: <ellipse cx="12" cy="12" rx="8.5" ry="7.5" />,
  arrow: <path d="m5 18 14-13m-7 0h7v7" />,
  line: <path d="M4 19 20 5" />,
  freedraw: <><path d="m5 15-1 5 5-1L20 8l-4-4L5 15Zm9-9 4 4" /><path d="M11 20h9" /></>,
  text: <path d="M5 7V4h14v3m-7-3v16m-4 0h8" />,
  image: <><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><circle cx="9" cy="9.5" r="1.2" /><path d="m5 17 5-4 2 2 4-5 4 5" /></>,
  frame: <path d="M8 3v18M16 3v18M3 8h18M3 16h18" />,
  eraser: <path d="m7 19-4-4 9.7-9.7a2.5 2.5 0 0 1 3.5 0l3 3a2.5 2.5 0 0 1 0 3.5L12 19H7Zm1-9 8 8m-4 1h8" />,
  download: <path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4" />,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></>,
  codex: <><path d="m9 7-5 5 5 5m6-10 5 5-5 5m-2-13-2 16" /></>,
  convert: <path d="M4 8h15m-4-4 4 4-4 4M20 16H5m4-4-4 4 4 4" />,
  undo: <path d="M9 4 4 9l5 5M4 9h9a6 6 0 0 1 0 12" />,
  redo: <path d="m15 4 5 5-5 5m5-5h-9a6 6 0 0 0 0 12" />,
  minus: <path d="M5 12h14" />,
  plus: <path d="M5 12h14m-7-7v14" />,
  fit: <path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5" />,
  layers: <path d="m12 4 9 5-9 5-9-5 9-5Zm9 9-9 5-9-5m18 4-9 5-9-5" />,
  lock: <><rect x="6" y="10" width="12" height="10" rx="2" /><path d="M8.5 10V7a3.5 3.5 0 0 1 7 0v3m-3.5 4v2.5" /></>,
  unlock: <><rect x="6" y="10" width="12" height="10" rx="2" /><path d="M8.5 10V7a3.5 3.5 0 0 1 6.7-1.4M12 14v2.5" /></>,
  x: <path d="m6 6 12 12M18 6 6 18" />,
};

export function Icon({ name }: { name: string }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icons[name]}</svg>;
}

export function ToolDock({ active, onChoose, locked, onLock }: {
  active: Tool;
  onChoose: (tool: Tool) => void;
  locked: boolean;
  onLock: () => void;
}) {
  return (
    <div className="tool-dock" role="toolbar" aria-label="Drawing tools">
      <button type="button" aria-label="Keep selected tool active" aria-keyshortcuts="Q"
        title="Keep selected tool active (Q)" aria-pressed={locked} onClick={onLock}>
        <Icon name={locked ? 'lock' : 'unlock'} />
      </button>
      <span className="tool-divider" aria-hidden="true" />
      {tools.map(tool =>
        <button key={tool.id} type="button" title={tool.label + ' (' + tool.shortcut + ')'}
          aria-keyshortcuts={tool.number && tool.number !== tool.shortcut ? tool.shortcut + ' ' + tool.number : tool.shortcut}
          aria-label={tool.label} aria-pressed={active === tool.id} onClick={() => onChoose(tool.id)}>
          <Icon name={tool.id} />
          {tool.number && <span className="tool-number" aria-hidden="true">{tool.number}</span>}
        </button>,
      )}
    </div>
  );
}
