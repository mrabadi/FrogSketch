import { useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { boundsOf, duplicateElements, makeElement, modeStyle, moveElements, selectedElements } from '../core/scene';
import type { Point, Scene, SceneElement, Style } from '../core/scene';
import { decodeDrawing, decodeLibrary, encodeDrawing, encodeLibrary } from '../core/formats';
import { parseChartData } from '../core/charts';
import type { ClipboardContents, ExportFormat } from '../desktop/api';
import { applyProposal } from '../codex/proposal';
import type { CodexProposal } from '../codex/types';
import { Canvas, initialViewport, limitZoom } from './Canvas';
import { ChartDialog } from './ChartDialog';
import { CodexPanel } from './CodexPanel';
import { exportGraphic } from './Diagram';
import { ContextMenu, MenuButton } from './EditorMenus';
import type { Command } from './EditorMenus';
import { Inspector } from './Inspector';
import { MermaidDialog } from './MermaidDialog';
import { ConversionDialog, Dialog, ExportDialog } from './WorkDialogs';
import { alignElements, appendCopy, distributeElements, flipElements, imageData, orderElements, resizeElements, textElement, withSelection, withoutElements } from './editorActions';
import { Icon, ToolDock, tools } from './tools';
import type { Tool } from './tools';
import { bytes, chooseAttachment, errorMessage, fileStem, saveDownload, useDrawingDocument } from './useDocument';
import './editor.css';
import '../codex/panel.css';

const libraryKey = 'frogsketch.library';
const themeKey = 'frogsketch.theme';
const emptySelection = () => new Set<string>();
const icon = new URL('frog.png', document.baseURI).href;

function loadLibrary(): SceneElement[][] {
  try {
    const previous = localStorage.getItem(libraryKey);
    return previous ? decodeLibrary(bytes(previous)) : [];
  } catch {
    return [];
  }
}

type Modal = 'export' | 'convert' | 'clear' | 'shortcuts' | 'link' | 'crop' | 'mermaid' | 'chart' | null;
type ContextState = { client: Point; point: Point; id?: string };
type TextDraft = { at: Point; value: string; id?: string };

export default function App() {
  const bridge = window.frogSketch;
  const [status, setStatus] = useState('');
  const [library, setLibrary] = useState(loadLibrary);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [tool, setTool] = useState<Tool>('select');
  const [selection, setSelection] = useState(emptySelection);
  const [viewport, setViewport] = useState(initialViewport);
  const [modal, setModal] = useState<Modal>(null);
  const [chartData, setChartData] = useState('');
  const [spacePan, setSpacePan] = useState(false);
  const [context, setContext] = useState<ContextState | null>(null);
  const [pointEditor, setPointEditor] = useState<string | null>(null);
  const [textDraft, setTextDraft] = useState<TextDraft | null>(null);
  const [properties, setProperties] = useState(false);
  const [styleOverrides, setStyleOverrides] = useState<Partial<Style>>({});
  const [grid, setGrid] = useState(true);
  const [snap, setSnap] = useState(false);
  const [objectSnap, setObjectSnap] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  const [zen, setZen] = useState(false);
  const [stats, setStats] = useState(false);
  const [dark, setDark] = useState(() => localStorage.getItem(themeKey) === 'dark');
  const [codexOpen, setCodexOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [link, setLink] = useState('');
  const workspace = useRef<HTMLElement>(null);
  const copiedStyle = useRef<Style | null>(null);
  const clipboard = useRef<ClipboardContents>({});
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const drawing = useDrawingDocument(bridge, setStatus, items => {
    setLibrary(previous => [...previous, ...items]);
    setLibraryOpen(true);
  });
  const scene = drawing.scene;
  const selected = useMemo(() => selectedElements(scene, selection), [scene, selection]);
  const selectedIds = useMemo(() => new Set(selected.map(element => element.id)), [selected]);
  const targetStyle = { ...modeStyle(scene.mode), ...styleOverrides };
  const editable = !readOnly && drawing.loaded && !drawing.busy;
  const artwork = scene.elements.length > 0;
  const title = drawing.file?.name ?? 'Untitled';

  useEffect(() => {
    setSelection(emptySelection());
    setViewport(initialViewport);
    setTool('select');
    setTextDraft(null);
    setPointEditor(null);
    setStyleOverrides({});
  }, [scene.id]);

  useEffect(() => {
    try {
      localStorage.setItem(libraryKey, encodeLibrary(library));
    } catch {
      setStatus('The library could not be saved.');
    }
  }, [library]);

  function changeMode(value: string) {
    drawing.setMode(value === 'sketch' ? 'sketch' : 'professional');
    setStyleOverrides({});
  }

  function help() {
    setModal('shortcuts');
  }

  function toggleTheme() {
    setDark(previous => {
      localStorage.setItem(themeKey, previous ? 'light' : 'dark');
      return !previous;
    });
  }

  function centerAt(point: Point, zoom = viewport.zoom) {
    const canvas = workspace.current?.querySelector('svg.drawing-canvas');
    const width = canvas?.clientWidth ?? 900;
    const height = canvas?.clientHeight ?? 650;
    setViewport({ x: width / 2 - point.x * zoom, y: height / 2 - point.y * zoom, zoom });
  }

  function viewportCenter() {
    const canvas = workspace.current?.querySelector('svg.drawing-canvas');
    return { x: ((canvas?.clientWidth ?? 900) / 2 - viewport.x) / viewport.zoom, y: ((canvas?.clientHeight ?? 650) / 2 - viewport.y) / viewport.zoom };
  }

  function fitDrawing(ids?: ReadonlySet<string>) {
    const extent = boundsOf(ids ? selectedElements(scene, ids) : scene.elements);
    if (!extent) {
      setViewport(initialViewport);
      return;
    }
    const canvas = workspace.current?.querySelector('svg.drawing-canvas');
    const width = Math.max(100, (canvas?.clientWidth ?? 900) - 160);
    const height = Math.max(100, (canvas?.clientHeight ?? 650) - 140);
    const zoom = limitZoom(Math.min(width / Math.max(extent.width, 1), height / Math.max(extent.height, 1)));
    centerAt({ x: extent.x + extent.width / 2, y: extent.y + extent.height / 2 }, zoom);
  }

  function changeZoom(zoom: number) {
    centerAt(viewportCenter(), limitZoom(zoom));
  }

  function applyStyle(change: Partial<Style>) {
    if (!editable) return;
    if (!selected.length) {
      setStyleOverrides(previous => ({ ...previous, ...change }));
      return;
    }
    drawing.commit(withSelection(scene, selection, element => {
      const update = { ...element, style: { ...element.style, ...change } };
      if (element.kind === 'text' && element.text && (change.fontSize ?? change.fontFamily)) {
        return textElement(scene.mode, element.text, update, update.style, update);
      }
      return update;
    }));
  }

  function applyDetail(change: Partial<SceneElement>) {
    if (!editable || selected.length !== 1) return;
    const original = selected[0];
    let next = scene;
    if (change.x !== undefined || change.y !== undefined) next = moveElements(scene, selection, { x: (change.x ?? original.x) - original.x, y: (change.y ?? original.y) - original.y });
    else if (change.width !== undefined || change.height !== undefined) next = resizeElements(scene, selection, original, { ...original, ...change });
    else if (Object.entries(change).some(([key, value]) => original[key as keyof SceneElement] !== value)) next = withSelection(scene, selection, element => ({ ...element, ...change }));
    if (next !== scene) drawing.commit(next);
  }

  async function useClipboard(value: ClipboardContents) {
    clipboard.current = value;
    if (bridge) return bridge.copy(value);
    if (value.png && navigator.clipboard?.write) {
      const blob = new Blob([value.png.slice().buffer as ArrayBuffer], { type: 'image/png' });
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    } else if (value.text && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value.text);
    }
  }

  async function copyPNG(data: Uint8Array) {
    await useClipboard({ png: data });
    setStatus('Image copied');
  }

  async function copyGraphic(format: 'png' | 'svg', ids = selectedIds) {
    if (!artwork) return;
    try {
      const result = await exportGraphic(scene, { ids: ids.size ? ids : undefined });
      if (format === 'png') await copyPNG(result.png);
      else {
        await useClipboard({ text: result.svg });
        setStatus('SVG copied');
      }
    } catch (error) {
      setStatus('Could not copy the image. ' + errorMessage(error));
    }
  }

  async function copyObjects(cut = false, ids = selectedIds) {
    const elements = selectedElements(scene, ids);
    if (!elements.length) return;
    try {
      const chosen = { ...scene, elements };
      await useClipboard({ drawing: encodeDrawing(chosen, 'rbbt'), text: encodeDrawing(chosen, 'excalidraw') });
      setStatus(cut ? 'Selection cut' : 'Selection copied');
      if (cut && editable) {
        drawing.commit(withoutElements(scene, ids));
        setSelection(emptySelection());
      }
    } catch (error) {
      setStatus('Could not copy the selection. ' + errorMessage(error));
    }
  }

  async function insertImage(contents: Uint8Array, mime: string, at = viewportCenter()) {
    const image = await imageData(contents, mime);
    const imageId = crypto.randomUUID();
    const scale = Math.min(1, 600 / Math.max(image.width, image.height));
    const element = makeElement('image', scene.mode, { ...at, width: image.width * scale, height: image.height * scale }, { fileId: imageId });
    drawing.commit({ ...scene, files: { ...scene.files, [imageId]: { dataURL: image.dataURL, mimeType: mime } }, elements: [...scene.elements, element] });
    setSelection(new Set([element.id]));
    setTool('select');
  }

  async function chooseImage() {
    if (!editable) return;
    try {
      if (bridge) {
        const file = await bridge.pickImage();
        if (file) await insertImage(file.data, file.mimeType);
      } else {
        const file = await chooseAttachment('image/*');
        if (file) await insertImage(new Uint8Array(await file.arrayBuffer()), file.type);
      }
    } catch (error) {
      setStatus('Could not insert the image. ' + errorMessage(error));
    }
  }

  async function paste(at?: Point) {
    if (!editable) return;
    try {
      const contents = bridge ? await bridge.readClipboard() : clipboard.current;
      let imported: Scene | null = null;
      if (contents.drawing) imported = await decodeDrawing(bytes(contents.drawing), 'clipboard.rbbt');
      if (!imported && contents.text?.trim().startsWith('{')) {
        const original = contents.text;
        try {
          const parsed = JSON.parse(original);
          const json = parsed.type === 'excalidraw/clipboard' ? JSON.stringify({ ...parsed, type: 'excalidraw', version: 2 }) : original;
          imported = await decodeDrawing(bytes(json), 'clipboard.excalidraw');
        } catch {
          // Plain JSON can also be pasted as literal text.
        }
      }
      if (imported?.elements.length) {
        const next = appendCopy(scene, imported.elements, imported.files, at);
        drawing.commit(next);
        setSelection(new Set(next.elements.slice(scene.elements.length).map(element => element.id)));
        setTool('select');
      } else if (contents.png) {
        await insertImage(contents.png, 'image/png', at);
      } else if (contents.text) {
        if (parseChartData(contents.text)) {
          setChartData(contents.text);
          setModal('chart');
          return;
        }
        const element = textElement(scene.mode, contents.text, at ?? viewportCenter(), targetStyle);
        drawing.commit({ ...scene, elements: [...scene.elements, element] });
        setSelection(new Set([element.id]));
      } else setStatus('The clipboard is empty');
    } catch (error) {
      setStatus('Could not paste. ' + errorMessage(error));
    }
  }

  function deleteSelection(ids = selectedIds) {
    if (!editable || !ids.size) return;
    drawing.commit(withoutElements(scene, ids));
    setSelection(emptySelection());
  }

  function duplicate(ids = selectedIds) {
    if (!editable || !ids.size) return;
    const next = duplicateElements(scene, ids);
    drawing.commit(next);
    setSelection(new Set(next.elements.slice(scene.elements.length).map(element => element.id)));
  }

  function selectTool(next: Tool) {
    if (next === 'image') {
      void chooseImage();
      return;
    }
    setPointEditor(null);
    setTool(next);
  }

  function editPoints(id: string) {
    setSelection(new Set([id]));
    setTool('select');
    setPointEditor(previous => previous === id ? null : id);
  }

  function openChart() {
    setChartData('');
    setModal('chart');
  }

  function openText(at: Point, element?: SceneElement) {
    if (editable) setTextDraft({ at: element ?? at, value: element?.text ?? '', id: element?.id });
  }

  function finishText() {
    if (!textDraft) return;
    const original = scene.elements.find(element => element.id === textDraft.id);
    const { value } = textDraft;
    setTextDraft(null);
    if (original?.text === value) return;
    if (value.trim()) {
      const at = original ?? textDraft.at;
      const element = textElement(scene.mode, value, at, targetStyle, original);
      drawing.commit({
        ...scene, elements: original ? scene.elements.map(item => item.id === original.id ? element : item) : [...scene.elements, element],
      });
      setSelection(new Set([element.id]));
      setTool('select');
    } else if (original) deleteSelection(new Set([original.id]));
  }

  function addToLibrary(ids = selectedIds) {
    const items = selectedElements(scene, ids).filter(element => element.kind !== 'image');
    if (!items.length) return;
    setLibrary(previous => [...previous, items]);
    setStatus('Added to library');
  }

  async function importLibrary() {
    const attachment = await chooseAttachment('.excalidrawlib');
    if (!attachment) return;
    try {
      const items = decodeLibrary(new Uint8Array(await attachment.arrayBuffer()));
      setLibrary(previous => [...previous, ...items]);
      setStatus('Imported ' + attachment.name);
    } catch (error) {
      setStatus('Could not import the library. ' + errorMessage(error));
    }
  }

  async function exportLibrary() {
    try {
      const data = bytes(encodeLibrary(library));
      if (bridge?.saveLibrary) {
        const result = await bridge.saveLibrary({ data });
        if (result) setStatus('Exported ' + result.name);
      } else saveDownload(data, 'application/json', 'FrogSketch.excalidrawlib');
    } catch (error) {
      setStatus('Could not export the library. ' + errorMessage(error));
    }
  }

  async function writeExport(format: ExportFormat, data: Uint8Array) {
    const name = fileStem(title) + '.' + format;
    if (bridge) {
      const written = await bridge.exportImage({ format, data, suggestedName: name });
      if (!written) return false;
      setStatus('Exported ' + written.name);
      return true;
    }
    const mime = (format === 'pdf' ? 'application/pdf' : format === 'svg' ? 'image/svg+xml' : 'image/png');
    saveDownload(data, mime, name);
    setStatus('Exported ' + name);
    return true;
  }

  function frameSelection(ids: ReadonlySet<string>) {
    const box = boundsOf(selectedElements(scene, ids));
    if (!box) return;
    const frame = makeElement('frame', scene.mode, { x: box.x - 20, y: box.y - 25, width: box.width + 40, height: box.height + 45 }, { name: 'Frame' });
    const updated = withSelection(scene, ids, element => ({ ...element, frameId: frame.id }));
    drawing.commit({ ...updated, elements: [frame, ...updated.elements] });
    setSelection(new Set([frame.id]));
  }

  function bindLabel(ids: ReadonlySet<string>) {
    const elements = selectedElements(scene, ids);
    const text = elements.find(element => element.kind === 'text');
    const container = elements.find(element => ['rectangle', 'diamond', 'ellipse', 'arrow'].includes(element.kind));
    if (!text || !container) return;
    drawing.commit({
      ...scene,
      elements: scene.elements.map(element => element.id !== text.id ? element : {
        ...element, containerId: container.id, x: container.x + (container.width - text.width) / 2, y: container.y + (container.height - text.height) / 2,
      }),
    });
  }

  function arrange(ids = selectedIds): Command[] {
    const amount = selectedElements(scene, ids).length;
    return [
      { name: 'Bring to front', run: () => drawing.commit(orderElements(scene, ids, 'front')), disabled: !amount || !editable },
      { name: 'Bring forward', run: () => drawing.commit(orderElements(scene, ids, 'forward')), disabled: !amount || !editable },
      { name: 'Send backward', run: () => drawing.commit(orderElements(scene, ids, 'backward')), disabled: !amount || !editable },
      { name: 'Send to back', run: () => drawing.commit(orderElements(scene, ids, 'back')), disabled: !amount || !editable },
      { name: 'Flip horizontal', run: () => drawing.commit(flipElements(scene, ids, 'x')), disabled: !amount || !editable },
      { name: 'Flip vertical', run: () => drawing.commit(flipElements(scene, ids, 'y')), disabled: !amount || !editable },
      { name: 'Align left', run: () => drawing.commit(alignElements(scene, ids, 'left')), disabled: amount < 2 || !editable },
      { name: 'Align centers horizontally', run: () => drawing.commit(alignElements(scene, ids, 'x-center')), disabled: amount < 2 || !editable },
      { name: 'Align right', run: () => drawing.commit(alignElements(scene, ids, 'right')), disabled: amount < 2 || !editable },
      { name: 'Align top', run: () => drawing.commit(alignElements(scene, ids, 'top')), disabled: amount < 2 || !editable },
      { name: 'Align centers vertically', run: () => drawing.commit(alignElements(scene, ids, 'y-center')), disabled: amount < 2 || !editable },
      { name: 'Align bottom', run: () => drawing.commit(alignElements(scene, ids, 'bottom')), disabled: amount < 2 || !editable },
      { name: 'Distribute horizontally', run: () => drawing.commit(distributeElements(scene, ids, 'x')), disabled: amount < 3 || !editable },
      { name: 'Distribute vertically', run: () => drawing.commit(distributeElements(scene, ids, 'y')), disabled: amount < 3 || !editable },
    ];
  }

  function objects(ids = selectedIds): Command[] {
    const current = selectedElements(scene, ids);
    const element = current.length === 1 ? current[0] : undefined;
    const grouped = current.some(item => item.groupIds.length);
    return [
      { name: 'Duplicate', keys: 'Ctrl+D', run: () => duplicate(ids), disabled: !current.length || !editable },
      { name: 'Group', keys: 'Ctrl+G', disabled: current.length < 2 || !editable, run: () => {
        const groupId = crypto.randomUUID();
        drawing.commit(withSelection(scene, ids, item => ({ ...item, groupIds: [...item.groupIds, groupId] })));
      } },
      { name: 'Ungroup', keys: 'Ctrl+Shift+G', disabled: !grouped || !editable, run: () => drawing.commit(withSelection(scene, ids, item => ({ ...item, groupIds: item.groupIds.slice(0, -1) }))) },
      { name: 'Arrange', children: arrange(ids), disabled: !current.length },
      { name: 'Wrap in frame', disabled: !current.length || !editable, run: () => frameSelection(ids) },
      { name: 'Select frame contents', disabled: !current.some(item => item.kind === 'frame'), run: () => {
        const frames = new Set(current.filter(item => item.kind === 'frame').map(item => item.id));
        setSelection(new Set(scene.elements.filter(item => item.frameId && frames.has(item.frameId)).map(item => item.id)));
      } },
      { name: 'Remove all from frame', disabled: !current.some(item => item.kind === 'frame') || !editable, run: () => {
        const frames = new Set(current.filter(item => item.kind === 'frame').map(item => item.id));
        drawing.commit({ ...scene, elements: scene.elements.map(item => item.frameId && frames.has(item.frameId) ? { ...item, frameId: undefined } : item) });
      } },
      { name: 'Remove from frame', disabled: !current.some(item => item.frameId) || !editable, run: () => drawing.commit(withSelection(scene, ids, item => ({ ...item, frameId: undefined }))) },
      { name: 'Attach label', disabled: !current.some(item => item.kind === 'text') || current.length < 2 || !editable, run: () => bindLabel(ids) },
      { name: 'Detach label', disabled: !current.some(item => item.containerId) || !editable, run: () => drawing.commit(withSelection(scene, ids, item => ({ ...item, containerId: undefined }))) },
      { name: 'Auto-size text', disabled: !current.some(item => item.kind === 'text') || !editable, run: () => drawing.commit(withSelection(scene, ids, item => item.kind === 'text' && item.text ? textElement(scene.mode, item.text, item, item.style, item) : item)) },
      { name: current.every(item => item.locked) ? 'Unlock' : 'Lock', disabled: !current.length || !editable, run: () => drawing.commit(withSelection(scene, ids, item => ({ ...item, locked: !current.every(item => item.locked) }))) },
      { name: 'Copy style', disabled: !current.length, run: () => { copiedStyle.current = current[0].style; setStatus('Style copied'); } },
      { name: 'Paste style', disabled: !current.length || !copiedStyle.current || !editable, run: () => drawing.commit(withSelection(scene, ids, item => ({ ...item, style: { ...copiedStyle.current! } }))) },
      { name: 'Add to library', disabled: !current.some(item => item.kind !== 'image') || !editable, run: () => addToLibrary(ids) },
      { name: 'Edit link', disabled: !element || !editable, run: () => { setSelection(new Set(ids)); setLink(element?.link ?? ''); setModal('link'); } },
      { name: 'Copy element link', disabled: !element, run: () => { void useClipboard({ text: 'frogsketch://element/' + element?.id }).then(() => setStatus('Element link copied')).catch(error => setStatus(errorMessage(error))); } },
      { name: 'Crop image', disabled: element?.kind !== 'image' || !editable, run: () => { setSelection(new Set(ids)); setModal('crop'); } },
    ];
  }

  const localFileCommands: (Command | null)[] = [
    { name: 'New Canvas', keys: 'Ctrl+N', run: () => void drawing.newCanvas(), disabled: drawing.busy },
    { name: 'Open…', keys: 'Ctrl+O', run: () => void drawing.openFile(), disabled: drawing.busy },
    { name: 'Open Recent', children: drawing.recents.length ? drawing.recents.map(file => ({ name: file.name, detail: file.path, run: () => void drawing.openFile({ recentId: file.id }) })) : [{ name: 'No recent drawings', disabled: true }] },
    null,
    { name: 'Save', keys: 'Ctrl+S', run: () => void drawing.save(), disabled: drawing.busy },
    { name: 'Save As…', keys: 'Ctrl+Shift+S', run: () => void drawing.save(true), disabled: drawing.busy },
    { name: 'Save as Excalidraw…', run: () => void drawing.save(true, true), disabled: drawing.busy },
    ...(drawing.file && bridge ? [{ name: 'Show in folder', run: () => void bridge.showItem(drawing.file!.id).catch(error => setStatus(errorMessage(error))) }] : []),
    null,
    { name: 'Export drawing…', run: () => setModal('export'), disabled: !artwork },
    { name: 'Quit', keys: 'Ctrl+Q', run: () => void drawing.quit(), disabled: !bridge },
  ];

  const editCommands: (Command | null)[] = [
    { name: 'Undo', keys: 'Ctrl+Z', run: drawing.undo, disabled: !drawing.history.past.length || !editable },
    { name: 'Redo', keys: 'Ctrl+Shift+Z', run: drawing.redo, disabled: !drawing.history.future.length || !editable },
    null,
    { name: 'Cut', keys: 'Ctrl+X', run: () => void copyObjects(true), disabled: !selected.length || !editable },
    { name: 'Copy', keys: 'Ctrl+C', run: () => void copyObjects(), disabled: !selected.length },
    { name: 'Paste', keys: 'Ctrl+V', run: () => void paste(), disabled: !editable },
    { name: 'Copy image', keys: 'Ctrl+Shift+C', run: () => void copyGraphic('png'), disabled: !artwork },
    { name: 'Copy SVG', run: () => void copyGraphic('svg'), disabled: !artwork },
    null,
    { name: 'Select all', keys: 'Ctrl+A', run: () => setSelection(new Set(scene.elements.filter(item => !item.locked).map(item => item.id))), disabled: !artwork },
    { name: 'Edit selection', children: objects(), disabled: !selected.length },
    { name: 'Delete', keys: 'Delete', run: () => deleteSelection(), disabled: !selected.length || !editable },
    { name: 'Clear canvas…', run: () => setModal('clear'), disabled: !artwork || !editable },
  ];

  const viewCommands: (Command | null)[] = [
    { name: 'Search drawing', keys: 'Ctrl+F', run: () => { setQuery(''); setSearchOpen(true); } },
    { name: 'Zoom to fit', keys: 'Ctrl+0', run: () => fitDrawing() },
    { name: 'Zoom to selection', run: () => fitDrawing(selectedIds), disabled: !selected.length },
    { name: 'Actual size', run: () => changeZoom(1) },
    null,
    { name: 'Grid', checked: grid, run: () => setGrid(!grid) },
    { name: 'Snap to grid', checked: snap, run: () => setSnap(!snap) },
    { name: 'Snap to objects', checked: objectSnap, run: () => setObjectSnap(!objectSnap) },
    { name: 'View only', checked: readOnly, run: () => setReadOnly(!readOnly) },
    { name: 'Zen mode', checked: zen, run: () => setZen(!zen) },
    { name: 'Drawing statistics', checked: stats, run: () => setStats(!stats) },
    { name: 'Library', checked: libraryOpen, run: () => setLibraryOpen(!libraryOpen) },
    { name: 'Keyboard shortcuts', keys: '?', run: help },
  ];

  const settingsCommands: (Command | null)[] = [
    { name: 'Professional', checked: scene.mode === 'professional', run: () => changeMode('professional') },
    { name: 'Sketch', checked: scene.mode === 'sketch', run: () => changeMode('sketch') },
    null,
    { name: 'Convert drawing style…', run: () => setModal('convert'), disabled: !artwork || !editable },
    { name: 'Properties', checked: properties, run: () => setProperties(!properties) },
    { name: 'Canvas background', run: () => { setSelection(emptySelection()); setProperties(true); } },
    { name: 'Dark appearance', checked: dark, run: toggleTheme },
    { name: 'Keyboard shortcuts', run: help },
  ];

  const insertCommands: Command[] = [
    { name: 'Image…', keys: '9', run: () => void chooseImage(), disabled: !editable },
    { name: 'Mermaid diagram…', run: () => setModal('mermaid'), disabled: !editable },
    { name: 'Chart from data…', run: openChart, disabled: !editable },
    { name: 'Frame', keys: 'F', run: () => selectTool('frame'), disabled: !editable },
  ];

  useEffect(() => {
    function keyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable], dialog, .codex-panel')) return;
      const key = event.key.toLowerCase();
      const ctrl = event.ctrlKey || event.metaKey;
      if (key === ' ' && !ctrl && !event.altKey && event.target instanceof Element && event.target.closest('.drawing-canvas')) {
        event.preventDefault();
        if (!event.repeat) setSpacePan(true);
        return;
      }
      if (key === 'escape') {
        if (context) setContext(null);
        else if (pointEditor) setPointEditor(null);
        else if (zen) setZen(false);
        else setSelection(emptySelection());
        setTool('select');
        return;
      }
      if (key === '?' && !ctrl) { help(); return; }
      if (!ctrl && !event.altKey) {
        if (['delete', 'backspace'].includes(key) && selected.length) { event.preventDefault(); deleteSelection(); return; }
        if (selected.length && ['arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key) && editable) {
          event.preventDefault();
          const amount = event.shiftKey ? 10 : 1;
          drawing.commit(moveElements(scene, selectedIds, { x: key === 'arrowleft' ? -amount : key === 'arrowright' ? amount : 0, y: key === 'arrowup' ? -amount : key === 'arrowdown' ? amount : 0 }));
          return;
        }
        const numeric: Record<string, Tool> = { '1': 'select', '2': 'rectangle', '3': 'diamond', '4': 'ellipse', '5': 'arrow', '6': 'line', '7': 'freedraw', '8': 'text', '9': 'image', '0': 'eraser' };
        const next = numeric[key] ?? tools.find(candidate => candidate.shortcut.toLowerCase() === key)?.id;
        if (next) selectTool(next);
      }
      if (!ctrl || event.altKey) return;
      const commands: Record<string, () => void> = {
        a: () => setSelection(new Set(scene.elements.filter(element => !element.locked).map(element => element.id))),
        c: () => void (event.shiftKey ? copyGraphic('png') : copyObjects()),
        d: () => duplicate(),
        f: () => { setQuery(''); setSearchOpen(true); },
        g: () => objects().find(item => item.name === (event.shiftKey ? 'Ungroup' : 'Group') && !item.disabled)?.run?.(),
        n: () => void drawing.newCanvas(),
        o: () => void drawing.openFile(),
        q: () => void drawing.quit(),
        s: () => void drawing.save(event.shiftKey),
        v: () => void paste(),
        x: () => void copyObjects(true),
        y: () => { if (editable) drawing.redo(); },
        z: () => { if (editable) (event.shiftKey ? drawing.redo : drawing.undo)(); },
        '0': () => fitDrawing(),
        '=': () => changeZoom(viewport.zoom * 1.2),
        '-': () => changeZoom(viewport.zoom / 1.2),
      };
      if (commands[key]) {
        event.preventDefault();
        commands[key]();
      }
    }
    function stopPan(event: KeyboardEvent) {
      if (event.code === 'Space') setSpacePan(false);
    }
    function resetPan() { setSpacePan(false); }
    window.addEventListener('keydown', keyDown);
    window.addEventListener('keyup', stopPan);
    window.addEventListener('blur', resetPan);
    return () => {
      window.removeEventListener('keydown', keyDown);
      window.removeEventListener('keyup', stopPan);
      window.removeEventListener('blur', resetPan);
    };
  });

  function addLibraryItem(items: SceneElement[]) {
    if (!editable) return;
    const next = appendCopy(scene, items, {}, viewportCenter());
    drawing.commit(next);
    setSelection(new Set(next.elements.slice(scene.elements.length).map(element => element.id)));
    setTool('select');
  }

  function acceptCodex(proposal: CodexProposal) {
    if (!editable) return false;
    try {
      const next = applyProposal(scene, proposal, drawing.revision);
      drawing.commit(next);
      setStatus('Codex changes applied');
      return true;
    } catch {
      return false;
    }
  }

  async function dropFile(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (!file || !editable) return;
    const rect = workspace.current?.getBoundingClientRect();
    const point = rect ? { x: (event.clientX - rect.x - viewport.x) / viewport.zoom, y: (event.clientY - rect.y - viewport.y) / viewport.zoom } : viewportCenter();
    if (file.type.startsWith('image/')) {
      try {
        if (['image/png', 'image/svg+xml'].includes(file.type)) {
          const data = new Uint8Array(await file.arrayBuffer());
          const hasScene = await decodeDrawing(data, file.name).then(() => true, () => false);
          if (hasScene) { await drawing.importFile(file); return; }
          await insertImage(data, file.type, point);
        } else await insertImage(new Uint8Array(await file.arrayBuffer()), file.type, point);
      } catch (error) {
        setStatus('Could not insert the image. ' + errorMessage(error));
      }
    } else await drawing.importFile(file);
  }

  const contextIds = context?.id ? (selectedIds.has(context.id) ? selectedIds : new Set([context.id])) : emptySelection();
  const contextCommands: (Command | null)[] = contextIds.size ? [
    { name: 'Cut', run: () => void copyObjects(true, contextIds), disabled: !editable },
    { name: 'Copy', run: () => void copyObjects(false, contextIds) },
    { name: 'Copy image', run: () => void copyGraphic('png', contextIds) },
    { name: 'Copy SVG', run: () => void copyGraphic('svg', contextIds) },
    ...(scene.elements.some(element => element.id === context?.id && (element.kind === 'line' || element.kind === 'arrow')) ? [{
      name: pointEditor === context?.id ? 'Finish editing points' : 'Edit line points', run: () => editPoints(context!.id!), disabled: !editable,
    }] : []),
    { name: 'Copy text', run: () => void useClipboard({ text: selectedElements(scene, contextIds).map(item => item.text ?? '').filter(Boolean).join('\n') }).then(() => setStatus('Text copied')).catch(error => setStatus(errorMessage(error))) },
    { name: 'Paste here', run: () => void paste(context?.point), disabled: !editable },
    null,
    { name: 'Edit selection', children: objects(contextIds) },
    { name: 'Delete', run: () => deleteSelection(contextIds), disabled: !editable },
  ] : [
    { name: 'Paste here', run: () => void paste(context?.point), disabled: !editable },
    { name: 'Copy image', run: () => void copyGraphic('png', contextIds), disabled: !artwork },
    { name: 'Copy SVG', run: () => void copyGraphic('svg', contextIds), disabled: !artwork },
    { name: 'Select all', run: () => setSelection(new Set(scene.elements.filter(element => !element.locked).map(element => element.id))), disabled: !artwork },
    { name: 'Unlock all', run: () => drawing.commit({ ...scene, elements: scene.elements.map(element => ({ ...element, locked: false })) }), disabled: !scene.elements.some(element => element.locked) || !editable },
    null,
    ...viewCommands.filter(command => command && ['Grid', 'Snap to grid', 'Snap to objects', 'View only', 'Zen mode', 'Drawing statistics'].includes(command.name)),
  ];

  return (
    <main className={'app-shell' + (dark ? ' appearance-dark' : '')}>
      {!zen && <header className="topbar">
        <div className="brand"><img src={icon} alt="" /><span>FrogSketch</span></div>
        <div className="header-divider" />
        <nav className="primary-menus" aria-label="Application menus">
          <MenuButton label="File" items={localFileCommands} />
          <MenuButton label="Edit" items={editCommands} />
          <MenuButton label="Insert" items={insertCommands} />
          <MenuButton label="View" items={viewCommands} />
          <MenuButton label="Settings" items={settingsCommands} />
        </nav>
        <div className="header-divider title-divider" />
        <span className="document-label" title={drawing.file?.path ?? title}>{title}{drawing.dirty && <i title="Unsaved changes" aria-label="Unsaved changes" />}</span>
        <div className="topbar-space" />
        <select aria-label="Drawing mode" value={scene.mode} onChange={event => changeMode(event.target.value)}>
          <option value="professional">Professional</option>
          <option value="sketch">Sketch</option>
        </select>
        <button className="header-action convert-action" type="button" title="Convert drawing style" aria-label="Convert" disabled={!artwork || !editable} onClick={() => setModal('convert')}><Icon name="convert" /><span>Convert</span></button>
        <button className="header-action" type="button" title="Export drawing" aria-label="Export" disabled={!artwork} onClick={() => setModal('export')}><Icon name="download" /><span>Export</span></button>
        <button className="header-action primary copy-action" type="button" title="Copy image (Ctrl+Shift+C)" aria-label="Copy image" disabled={!artwork} onClick={() => void copyGraphic('png')}><Icon name="copy" /><span>Copy image</span></button>
        <button className="header-action codex-action" type="button" aria-label="Codex" aria-pressed={codexOpen} title="Codex" onClick={() => setCodexOpen(!codexOpen)}><Icon name="codex" /><span>Codex</span></button>
      </header>}
      <div className="work-area">
        <section className="workspace" ref={workspace} aria-label="Workspace" onDragEnter={event => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          dragDepth.current++;
          setDragging(true);
        }} onDragLeave={() => {
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (!dragDepth.current) setDragging(false);
        }} onDragOver={event => event.preventDefault()} onDrop={event => void dropFile(event)}>
          <Canvas
            scene={scene} selection={selection} onSelect={ids => { setSelection(ids); if (pointEditor && !ids.has(pointEditor)) setPointEditor(null); }} onCommit={drawing.commit}
            tool={spacePan ? 'hand' : tool} viewport={viewport} onViewport={setViewport} grid={grid} snap={snap} objectSnap={objectSnap} readOnly={!editable}
            styleOverrides={styleOverrides} onText={openText} pointEditor={pointEditor} onEditPoints={editPoints}
            onMenu={(client, point, element) => setContext({ client, point, id: element?.id })}
          />
          {!zen && <>
            <ToolDock active={tool} onChoose={selectTool} />
            <div className="library-toggle"><button type="button" className="icon-button" aria-pressed={libraryOpen} aria-label="Library" title="Library" onClick={() => setLibraryOpen(!libraryOpen)}><Icon name="layers" /></button></div>
            <button className="properties-toggle icon-button" type="button" aria-label="Properties" title="Properties" aria-pressed={properties} onClick={() => setProperties(!properties)}>⋮</button>
            <div className="history-dock" role="toolbar" aria-label="History">
              <button type="button" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!drawing.history.past.length || !editable} onClick={drawing.undo}><Icon name="undo" /></button>
              <button type="button" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!drawing.history.future.length || !editable} onClick={drawing.redo}><Icon name="redo" /></button>
            </div>
            <div className="status-line" role="status"><span>{status}</span>{readOnly && <strong>View only</strong>}{stats && <span>{scene.elements.length} elements{selected.length ? ' · ' + selected.length + ' selected' : ''} · {Object.keys(scene.files).length} image files</span>}</div>
            <div className="zoom-dock" role="toolbar" aria-label="Zoom controls">
              <button type="button" className="icon-button" aria-label="Zoom out" title="Zoom out" onClick={() => changeZoom(viewport.zoom / 1.2)}><Icon name="minus" /></button>
              <button type="button" className="zoom-value" aria-label="Reset zoom" title="Reset zoom" onClick={() => changeZoom(1)}>{Math.round(viewport.zoom * 100)}%</button>
              <button type="button" className="icon-button" aria-label="Zoom in" title="Zoom in" onClick={() => changeZoom(viewport.zoom * 1.2)}><Icon name="plus" /></button>
              <button type="button" className="icon-button fit-button" aria-label="Zoom to fit" title="Zoom to fit" onClick={() => fitDrawing()}><Icon name="fit" /></button>
            </div>
          </>}
          {zen && <button className="exit-zen" type="button" onClick={() => setZen(false)}>Exit zen mode</button>}
          {properties && !zen && <Inspector
            mode={scene.mode} style={targetStyle} selected={selected} onStyle={applyStyle} onElement={applyDetail}
            background={scene.background} onBackground={background => editable && drawing.commit({ ...scene, background })}
            dismiss={() => setProperties(false)}
          />}
          {libraryOpen && !zen && <aside className="library-panel panel" aria-label="Drawing library">
            <div className="panel-title"><h2>Library</h2><button className="icon-button" type="button" aria-label="Close library" onClick={() => setLibraryOpen(false)}><Icon name="x" /></button></div>
            <div className="library-controls"><button type="button" onClick={() => void importLibrary()}>Import</button><button type="button" onClick={() => void exportLibrary()} disabled={!library.length}>Export</button><button type="button" onClick={() => addToLibrary()} disabled={!selected.length}>Add selection</button></div>
            {!library.length && <p className="empty-library">No saved items</p>}
            <div className="library-items">{library.map((item, index) => <div key={index}>
              <button type="button" onClick={() => addLibraryItem(item)} disabled={!editable} title={'Insert item ' + (index + 1)}>{item.find(element => element.text)?.text || 'Item ' + (index + 1)}</button>
              <button className="icon-button" type="button" aria-label={'Remove item ' + (index + 1)} onClick={() => setLibrary(previous => previous.filter((_, position) => position !== index))}><Icon name="x" /></button>
            </div>)}</div>
          </aside>}
          {searchOpen && <aside className="search-panel panel" aria-label="Search drawing">
            <div className="panel-title"><h2>Find in drawing</h2><button className="icon-button" type="button" aria-label="Close search" onClick={() => setSearchOpen(false)}><Icon name="x" /></button></div>
            <input type="search" autoFocus aria-label="Find text" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') setSearchOpen(false); }} />
            {query.trim() && <div className="search-results">
              {scene.elements.filter(item => (item.text ?? item.name ?? '').toLowerCase().includes(query.trim().toLowerCase())).map(item => <button type="button" key={item.id} onClick={() => { setSelection(new Set([item.id])); centerAt({ x: item.x + item.width / 2, y: item.y + item.height / 2 }); }}>{item.text ?? item.name}</button>)}
            </div>}
          </aside>}
          {textDraft && <textarea
            className="text-editor" aria-label="Edit canvas text" autoFocus value={textDraft.value}
            style={{ left: viewport.x + textDraft.at.x * viewport.zoom, top: viewport.y + textDraft.at.y * viewport.zoom, fontFamily: targetStyle.fontFamily, fontSize: targetStyle.fontSize * viewport.zoom }}
            onChange={event => setTextDraft({ ...textDraft, value: event.target.value })}
            onBlur={finishText}
            onKeyDown={event => {
              if (event.key === 'Escape') { event.preventDefault(); setTextDraft(null); }
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); finishText(); }
            }}
          />}
          {dragging && <div className="drop-overlay">Drop to open or insert</div>}
        </section>
        <CodexPanel open={codexOpen} bridge={bridge?.codex} documentId={scene.id} revision={drawing.revision} elements={scene.elements} onAccept={acceptCodex} onDismiss={() => setCodexOpen(false)} />
      </div>
      {context && <ContextMenu at={context.client} items={contextCommands} dismiss={() => setContext(null)} />}
      {modal === 'export' && <ExportDialog scene={scene} selection={selectedIds} dismiss={() => setModal(null)} write={writeExport} copy={copyPNG} />}
      {modal === 'convert' && <ConversionDialog scene={scene} selection={selectedIds} dismiss={() => setModal(null)} apply={next => { drawing.commit(next); setStyleOverrides({}); setStatus('Converted drawing style'); }} />}
      {modal === 'mermaid' && <MermaidDialog scene={scene} at={viewportCenter()} dismiss={() => setModal(null)} apply={drawing.commit} />}
      {modal === 'chart' && <ChartDialog scene={scene} at={viewportCenter()} initialData={chartData} dismiss={() => setModal(null)} apply={drawing.commit} />}
      {modal === 'clear' && <Dialog title="Clear canvas?" dismiss={() => setModal(null)}><p>Clear every element in this drawing?</p><div className="dialog-footer"><button type="button" onClick={() => setModal(null)}>Cancel</button><button className="primary" type="button" onClick={() => { drawing.commit({ ...scene, elements: [], files: {} }); setSelection(emptySelection()); setModal(null); }}>Clear canvas</button></div></Dialog>}
      {modal === 'shortcuts' && <Dialog title="Keyboard shortcuts" dismiss={() => setModal(null)}><dl className="shortcut-list">{tools.map(item => <div key={item.id}><dt>{item.label}</dt><dd><kbd>{item.shortcut}</kbd></dd></div>)}<div><dt>Copy image</dt><dd><kbd>Ctrl+Shift+C</kbd></dd></div><div><dt>Zoom to fit</dt><dd><kbd>Ctrl+0</kbd></dd></div><div><dt>Pan</dt><dd>Middle mouse</dd></div><div><dt>Square or constrain angle</dt><dd><kbd>Shift</kbd></dd></div></dl></Dialog>}
      {modal === 'link' && <Dialog title="Element link" dismiss={() => setModal(null)}><form onSubmit={event => {
        event.preventDefault();
        if (link && !/^(https?:\/\/|mailto:|frogsketch:\/\/element\/)/i.test(link)) { setStatus('Enter an HTTP, email, or FrogSketch link.'); return; }
        applyDetail({ link: link || undefined });
        setModal(null);
      }}><label className="link-field">Link address<input autoFocus type="text" value={link} onChange={event => setLink(event.target.value)} /></label><div className="dialog-footer"><button type="button" onClick={() => setModal(null)}>Cancel</button><button className="primary" type="submit">Apply link</button></div></form></Dialog>}
      {modal === 'crop' && selected[0] && <CropDialog element={selected[0]} scene={scene} dismiss={() => setModal(null)} apply={applyDetail} />}
    </main>
  );
}

function CropDialog({ element, scene, dismiss, apply }: { element: SceneElement; scene: Scene; dismiss: () => void; apply: (properties: Partial<SceneElement>) => void }) {
  const source = element.fileId && scene.files[element.fileId]?.dataURL;
  const [size, setSize] = useState({ width: element.crop?.naturalWidth ?? 0, height: element.crop?.naturalHeight ?? 0 });
  const [crop, setCrop] = useState({ left: 0, right: 0, top: 0, bottom: 0 });
  return <Dialog title="Crop image" dismiss={dismiss}>
    {source && <div className="graphic-preview"><img src={source} alt="Image to crop" style={{ clipPath: 'inset(' + crop.top + '% ' + crop.right + '% ' + crop.bottom + '% ' + crop.left + '%)' }} onLoad={event => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} /></div>}
    <div className="dialog-controls export-controls">{(['left', 'right', 'top', 'bottom'] as const).map(side => <label key={side}>{side[0].toUpperCase() + side.slice(1)} (%)<input type="number" min={0} max={45} value={crop[side]} onChange={event => setCrop(previous => ({ ...previous, [side]: Math.min(45, Math.max(0, event.target.valueAsNumber || 0)) }))} /></label>)}</div>
    <div className="dialog-footer"><button type="button" onClick={() => { apply({ crop: undefined }); dismiss(); }}>Reset</button><div className="dialog-spacer" /><button className="primary" type="button" disabled={!size.width || !size.height} onClick={() => {
      apply({ crop: { x: size.width * crop.left / 100, y: size.height * crop.top / 100, width: size.width * (100 - crop.left - crop.right) / 100, height: size.height * (100 - crop.top - crop.bottom) / 100, naturalWidth: size.width, naturalHeight: size.height } });
      dismiss();
    }}>Apply crop</button></div>
  </Dialog>;
}
