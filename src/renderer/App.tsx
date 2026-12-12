import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { boundsOf, centerOf, duplicateElements, editableSelection, ExactSelection, makeElement, modeStyle, moveElements, routeBoundArrow, selectedElements } from '../core/scene';
import type { Bounds, Kind, Point, Scene, SceneElement, Style } from '../core/scene';
import { decodeDrawing, decodeLibrary, encodeLibrary } from '../core/formats';
import { decodeClipboardScene, encodeClipboardSelection } from '../core/clipboard';
import { parseChartData } from '../core/charts';
import { elementLink, parseDrawingLink } from '../core/links';
import type { ClipboardContents, ExportFormat } from '../desktop/api';
import { applyProposal } from '../codex/proposal';
import type { CodexDrawingContext, CodexProposal } from '../codex/types';
import { Canvas, initialViewport, limitZoom } from './Canvas';
import { ChartDialog } from './ChartDialog';
import { CodexPanel } from './CodexPanel';
import { exportGraphic, fontStack } from './Diagram';
import { ContextMenu, MenuButton } from './EditorMenus';
import type { Command } from './EditorMenus';
import { creationKind, Inspector, supportsStyle } from './Inspector';
import { MermaidDialog } from './MermaidDialog';
import { ConversionDialog, Dialog, ExportDialog } from './WorkDialogs';
import { acceptsLabel, authoredText, autoSizeText, boundLabel, draftTextElement, positionLabel, resizeWithBoundText, startTextDraft, type TextDraft } from './editorText';
import { alignElements, appendCopy, arrangeableObjectCount, distributeElements, flipElements, imageData, orderElements, rotateElements, selectionSpacing, textElement, withSelection, withoutElements } from './editorActions';
import { Icon, ToolDock, tools } from './tools';
import type { Tool } from './tools';
import { bytes, chooseAttachment, errorMessage, fileStem, saveDownload, useDrawingDocument } from './useDocument';
import './editor.css';
import './editorText.css';
import '../codex/panel.css';

const libraryKey = 'frogsketch.library';
const themeKey = 'frogsketch.theme';
const emptySelection = () => new Set<string>();
const icon = new URL('frog.png', document.baseURI).href;

type CreationPreferences = {
  colors: Partial<Pick<Style, 'stroke' | 'fill'>>;
  byKind: Partial<Record<Kind, Partial<Style>>>;
  rectangleRadius: number;
};

function emptyCreationPreferences(): CreationPreferences {
  return { colors: {}, byKind: {}, rectangleRadius: 0 };
}

function rememberStyle(previous: CreationPreferences, targets: readonly (Kind | SceneElement)[], change: Partial<Style>) {
  const colors = { ...previous.colors };
  const byKind = { ...previous.byKind };
  const entries = Object.keys(change) as (keyof Style)[];
  for (const target of targets) {
    const kind = typeof target === 'string' ? target : target.kind;
    const applicable: Partial<Style> = Object.fromEntries(entries.filter(key =>
      change[key] !== undefined && supportsStyle(target, key)).map(key => [key, change[key]]));
    const { stroke, fill, ...other } = applicable;
    if (stroke !== undefined) colors.stroke = stroke;
    if (fill !== undefined) colors.fill = fill;
    if (Object.keys(other).length) byKind[kind] = { ...byKind[kind], ...other };
  }
  return { ...previous, colors, byKind };
}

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

export default function App() {
  const bridge = window.frogSketch;
  const [status, setStatus] = useState('');
  const [library, setLibrary] = useState(loadLibrary);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [tool, setTool] = useState<Tool>('select');
  const [toolLocked, setToolLocked] = useState(false);
  const [selection, setSelection] = useState(emptySelection);
  const [viewport, setViewport] = useState(initialViewport);
  const [modal, setModal] = useState<Modal>(null);
  const [cropTarget, setCropTarget] = useState<{ sceneId: string; elementId: string } | null>(null);
  const [chartData, setChartData] = useState('');
  const [spacePan, setSpacePan] = useState(false);
  const [context, setContext] = useState<ContextState | null>(null);
  const [pointEditor, setPointEditor] = useState<string | null>(null);
  const [textDraft, setTextDraft] = useState<TextDraft | null>(null);
  const finishedDraft = useRef<TextDraft | null>(null);
  const [canvasStyle, setCanvasStyle] = useState(false);
  const [creationPreferences, setCreationPreferences] = useState(emptyCreationPreferences);
  const [grid, setGrid] = useState(false);
  const [snap, setSnap] = useState(false);
  const [objectSnap, setObjectSnap] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  const [zen, setZen] = useState(false);
  const [stats, setStats] = useState(false);
  const [dark, setDark] = useState(() => localStorage.getItem(themeKey) === 'dark');
  const [codexOpen, setCodexOpen] = useState(false);
  const [codexProposal, setCodexProposal] = useState<CodexProposal | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchTerm = query.trim().replace(/\s+/g, ' ').toLowerCase();
  const [link, setLink] = useState('');
  const workspace = useRef<HTMLElement>(null);
  const copiedStyle = useRef<{ style: Partial<Style>; cornerRadius?: number } | null>(null);
  const clipboard = useRef<ClipboardContents>({});
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const drawing = useDrawingDocument(bridge, setStatus, items => {
    setLibrary(previous => [...previous, ...items]);
    setLibraryOpen(true);
  });
  const scene = drawing.scene;
  const codexPreview = useMemo(() => {
    if (!codexOpen || !codexProposal || codexProposal.documentId !== scene.id ||
        codexProposal.revision !== drawing.revision) return undefined;
    try {
      return applyProposal(scene, codexProposal, drawing.revision);
    } catch {
      return undefined;
    }
  }, [codexOpen, codexProposal, drawing.revision, scene]);
  const cropImage = cropTarget?.sceneId === scene.id
    ? scene.elements.find(element => element.id === cropTarget.elementId && element.kind === 'image')
    : undefined;
  const selected = useMemo(() => selectedElements(scene, selection), [scene, selection]);
  const selectedIds = useMemo(() => {
    const ids = selected.map(element => element.id);
    return selection instanceof ExactSelection ? new ExactSelection(ids) : new Set(ids);
  }, [selected, selection]);
  const editableSelected = useMemo(() => editableSelection(scene, selection), [scene, selection]);
  const activeStyleTool = textDraft ? 'text' : creationKind(tool);
  const targetStyle = newElementStyle(activeStyleTool);
  const inspectorSelection = activeStyleTool || tool !== 'select' ? [] : editableSelected;
  const editable = !readOnly && drawing.loaded && !drawing.busy;
  const editedText = textDraft ? scene.elements.find(element => element.id === textDraft.id) : undefined;
  const textPreview = textDraft ? draftTextElement(scene, textDraft, editedText) : undefined;
  const editingText = !!textDraft;
  const textEditorWidth = textPreview ? Math.max(20, (textPreview.width + 4) * viewport.zoom) : 0;
  const textEditorHeight = textPreview ? Math.max(14, (textPreview.height + 1) * viewport.zoom) : 0;
  const artwork = scene.elements.length > 0;
  const title = drawing.file?.name ?? 'Untitled';

  useEffect(() => {
    setSelection(emptySelection());
    setViewport(initialViewport);
    setTool('select');
    setTextDraft(null);
    setPointEditor(null);
    setCreationPreferences(emptyCreationPreferences());
    setCanvasStyle(false);
  }, [scene.id]);

  useEffect(() => {
    if (activeStyleTool || selected.length) setCanvasStyle(false);
  }, [activeStyleTool, selected.length]);

  useEffect(() => {
    try {
      localStorage.setItem(libraryKey, encodeLibrary(library));
    } catch {
      setStatus('The library could not be saved.');
    }
  }, [library]);

  function changeMode(value: string) {
    if (!editable) return;
    drawing.setMode(value === 'sketch' ? 'sketch' : 'professional');
    setCreationPreferences(emptyCreationPreferences());
  }

  function newElementStyle(kind?: Kind): Style {
    const defaults = modeStyle(scene.mode);
    if (!kind) return defaults;
    const style = { ...defaults, ...creationPreferences.byKind[kind] };
    const { stroke, fill } = creationPreferences.colors;
    if (stroke !== undefined && supportsStyle(kind, 'stroke')) style.stroke = stroke;
    if (fill !== undefined && supportsStyle(kind, 'fill')) style.fill = fill;
    return style;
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

  function linkedActions(element: SceneElement | undefined): Command[] {
    const destination = parseDrawingLink(element?.link);
    if (!destination) return [];
    return [{ name: 'Open link', run: () => {
      if (destination.kind === 'external') {
        if (bridge) void bridge.openLink(destination.url).catch(error => setStatus('Could not open the link. ' + errorMessage(error)));
        else window.open(destination.url, '_blank', 'noopener,noreferrer');
        return;
      }
      const target = scene.elements.find(item => item.id === destination.id);
      if (!target) {
        setStatus('The linked object is missing from this drawing.');
        return;
      }
      setSelection(new Set([target.id]));
      setTool('select');
      centerAt({ x: target.x + target.width / 2, y: target.y + target.height / 2 });
    } }];
  }

  function centerAt(point: Point, zoom = viewport.zoom) {
    const canvas = workspace.current?.querySelector('svg.drawing-canvas');
    const width = canvas?.clientWidth ?? 900;
    const height = canvas?.clientHeight ?? 650;
    setViewport({ x: width / 2 - point.x * zoom, y: height / 2 - point.y * zoom, zoom });
  }

  function selectSearchResult(item: SceneElement) {
    selectTool('select');
    setSelection(new ExactSelection([item.containerId ?? item.id]));
    centerAt({ x: item.x + item.width / 2, y: item.y + item.height / 2 });
    workspace.current?.querySelector<SVGSVGElement>('.drawing-canvas')?.focus({ preventScroll: true });
  }

  function viewportCenter() {
    const canvas = workspace.current?.querySelector('svg.drawing-canvas');
    return { x: ((canvas?.clientWidth ?? 900) / 2 - viewport.x) / viewport.zoom, y: ((canvas?.clientHeight ?? 650) / 2 - viewport.y) / viewport.zoom };
  }

  function fitDrawing(ids?: ReadonlySet<string>) {
    fitExtent(boundsOf(ids ? selectedElements(scene, ids) : scene.elements));
  }

  function fitExtent(extent: Bounds | null) {
    if (!extent) {
      setViewport(initialViewport);
      return;
    }
    const canvas = workspace.current?.querySelector('svg.drawing-canvas')?.getBoundingClientRect();
    const inspector = workspace.current?.querySelector('.inspector')?.getBoundingClientRect();
    const toolbar = workspace.current?.querySelector('.tool-dock')?.getBoundingClientRect();
    const width = canvas?.width || 900;
    const height = canvas?.height || 650;
    const left = canvas && inspector?.width ? Math.min(width - 1, Math.max(0, inspector.right - canvas.left)) : 0;
    const top = canvas && toolbar?.height ? Math.min(height - 1, Math.max(0, toolbar.bottom - canvas.top)) : 0;
    const availableWidth = width - left;
    const availableHeight = height - top;
    const paddedWidth = availableWidth - Math.min(160, availableWidth / 2);
    const paddedHeight = availableHeight - Math.min(140, availableHeight / 2);
    const zoom = limitZoom(Math.min(paddedWidth / Math.max(extent.width, 1), paddedHeight / Math.max(extent.height, 1)));
    setViewport({
      x: left + availableWidth / 2 - (extent.x + extent.width / 2) * zoom,
      y: top + availableHeight / 2 - (extent.y + extent.height / 2) * zoom,
      zoom,
    });
  }

  function changeZoom(zoom: number) {
    centerAt(viewportCenter(), limitZoom(zoom));
  }

  function applyStyle(change: Partial<Style>) {
    if (!editable) return;
    const targets = activeStyleTool ? [activeStyleTool] : inspectorSelection;
    if (targets.length) setCreationPreferences(previous => rememberStyle(previous, targets, change));
    if (textDraft) {
      setTextDraft(previous => previous && {
        ...previous, style: { ...previous.style, ...change },
        textFollowsStroke: previous.containerId && change.stroke !== undefined ? false : previous.textFollowsStroke,
      });
      return;
    }
    if (!inspectorSelection.length) return;
    applySelectionStyle(selection, change);
  }

  function applySelectionStyle(ids: ReadonlySet<string>, change: Partial<Style>, cornerRadius?: number) {
    if (!editable) return;
    const included = new Set(editableSelection(scene, ids).map(element => element.id));
    const properties = Object.keys(change) as (keyof Style)[];
    const rerouted = new Map<string, SceneElement>();
    const next = withSelection(scene, ids, element => {
      const hasSelectedContainer = !!element.containerId && included.has(element.containerId);
      const applicable = properties.filter(property => supportsStyle(element, property) &&
        (property !== 'stroke' || !hasSelectedContainer || element.textFollowsStroke === true) &&
        change[property] !== element.style[property]);
      const manualText = change.stroke !== undefined && !!element.containerId && !hasSelectedContainer && element.textFollowsStroke === true;
      const changedRadius = element.kind === 'rectangle' && cornerRadius !== undefined && (element.cornerRadius ?? 0) !== cornerRadius;
      if (!applicable.length && !manualText && !changedRadius) return element;
      const style = { ...element.style, ...Object.fromEntries(applicable.map(property => [property, change[property]])) };
      const update = {
        ...element, style,
        ...(manualText ? { textFollowsStroke: false } : {}),
        ...(changedRadius ? { cornerRadius } : {}),
      };
      if (element.kind === 'arrow' && applicable.includes('arrowStyle') &&
          (element.style.arrowStyle === 'elbow' || update.style.arrowStyle === 'elbow')) {
        const endpoints = element.points && element.points.length >= 2 ? [element.points[0], element.points.at(-1)!] :
          [{ x: 0, y: 0 }, { x: element.width, y: element.height }];
        const straight = { ...update, elbowWaypoints: undefined, points: endpoints };
        const route = update.style.arrowStyle === 'elbow' ? { ...straight, points: routeBoundArrow(scene, straight) } : straight;
        rerouted.set(route.id, route);
        return route;
      }
      if (element.kind === 'text' && element.text && (applicable.includes('fontSize') || applicable.includes('fontFamily'))) {
        return autoSizeText(scene, update);
      }
      return update;
    });
    if (!next.elements.some((element, index) => element !== scene.elements[index])) return;
    const elements = rerouted.size ? next.elements.map(element => {
      const arrow = element.kind === 'text' && element.containerId ? rerouted.get(element.containerId) : undefined;
      return arrow ? positionLabel(element, arrow) : element;
    }) : next.elements;
    drawing.commit({ ...next, elements });
  }

  function applyEdges(radius: number) {
    if (!editable || (activeStyleTool !== 'rectangle' && !inspectorSelection.some(element => element.kind === 'rectangle'))) return;
    setCreationPreferences(previous => ({ ...previous, rectangleRadius: radius }));
    if (activeStyleTool) return;
    const next = withSelection(scene, selection, element => element.kind === 'rectangle' &&
      (element.cornerRadius ?? 0) !== radius ? { ...element, cornerRadius: radius } : element);
    if (next.elements.some((element, index) => element !== scene.elements[index])) drawing.commit(next);
  }

  function alignLabel(verticalAlign: 'top' | 'middle' | 'bottom') {
    if (!editable) return;
    const next = withSelection(scene, selection, element => {
      if (element.kind !== 'text' || !element.containerId || (element.verticalAlign ?? 'middle') === verticalAlign) return element;
      const container = scene.elements.find(item => item.id === element.containerId);
      return container && container.kind !== 'arrow' ? positionLabel({ ...element, verticalAlign }, container) : element;
    });
    if (next.elements.some((element, index) => element !== scene.elements[index])) drawing.commit(next);
  }

  function applyDetail(change: Partial<SceneElement>) {
    const primary = selected.filter(element => !element.containerId || !selected.some(parent => parent.id === element.containerId));
    if (!editable || primary.length !== 1 || !editableSelected.some(element => element.id === primary[0].id)) return;
    const original = primary[0];
    if (original.kind === 'rectangle' && change.cornerRadius !== undefined) {
      applyEdges(change.cornerRadius);
      return;
    }
    let next = scene;
    if (change.x !== undefined || change.y !== undefined) next = moveElements(scene, selection, { x: (change.x ?? original.x) - original.x, y: (change.y ?? original.y) - original.y });
    else if (change.width !== undefined || change.height !== undefined) next = resizeWithBoundText(scene, selection, original, { ...original, ...change });
    else if (change.angle !== undefined) next = rotateElements(scene, selection, centerOf(original), change.angle - original.angle);
    else if (Object.entries(change).some(([key, value]) => original[key as keyof SceneElement] !== value)) {
      next = withSelection(scene, selection, element => element.id === original.id ? { ...element, ...change } : element);
    }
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
    if (cut && !editable) return;
    const elements = cut ? editableSelection(scene, ids) : undefined;
    const contents = elements
      ? encodeClipboardSelection({ ...scene, elements }, new Set(elements.map(element => element.id)))
      : encodeClipboardSelection(scene, ids);
    if (!contents) return;
    try {
      await useClipboard(contents);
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

  function openCrop(element: SceneElement) {
    if (!editable || element.locked || !element.fileId || !scene.files[element.fileId]) return;
    setSelection(new Set([element.id]));
    setCropTarget({ sceneId: scene.id, elementId: element.id });
    setModal('crop');
  }

  function applyCrop(crop: SceneElement['crop']) {
    if (!editable || !cropImage || cropImage.locked) return;
    drawing.commit({
      ...scene,
      elements: scene.elements.map(element => element.id === cropImage.id ? { ...element, crop } : element),
    });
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
      const imported = await decodeClipboardScene(contents);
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
        const element = textElement(scene.mode, contents.text, at ?? viewportCenter(), newElementStyle('text'));
        drawing.commit({ ...scene, elements: [...scene.elements, element] });
        setSelection(new Set([element.id]));
      } else setStatus('The clipboard is empty');
    } catch (error) {
      setStatus('Could not paste. ' + errorMessage(error));
    }
  }

  function deleteSelection(ids = selectedIds) {
    if (!editable || !ids.size) return;
    const next = withoutElements(scene, ids);
    if (next === scene) return;
    drawing.commit(next);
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
    if (next !== 'select' && next !== 'hand') setSelection(emptySelection());
    setTool(next);
  }

  function completeToolDrawing(element: SceneElement) {
    if (toolLocked || element.kind === 'freedraw') return;
    setSelection(new Set([element.id]));
    setTool('select');
  }

  function editPoints(id: string) {
    if (!editable || !editableSelection(scene, new Set([id])).some(element => element.id === id)) return;
    setSelection(new Set([id]));
    setTool('select');
    setPointEditor(previous => previous === id ? null : id);
  }

  function openChart() {
    setChartData('');
    setModal('chart');
  }

  function openText(at: Point, element?: SceneElement) {
    if (!editable) return;
    const draft = startTextDraft(scene, at, newElementStyle('text'), element);
    if (!draft) return;
    setPointEditor(null);
    setTextDraft(draft);
  }

  function finishText(cancel = false, restoreFocus = false) {
    if (!textDraft || finishedDraft.current === textDraft) return;
    finishedDraft.current = textDraft;
    setTextDraft(null);
    if (tool !== 'text' || !toolLocked || textDraft.id) setTool('select');
    if (restoreFocus) workspace.current?.querySelector<SVGSVGElement>('.drawing-canvas')?.focus({ preventScroll: true });
    if (cancel || textDraft.sceneId !== scene.id || !editable) return;
    const original = scene.elements.find(element => element.id === textDraft.id);
    const unchangedStyle = original && original.textFollowsStroke === textDraft.textFollowsStroke &&
      (Object.keys(original.style) as (keyof Style)[])
      .every(key => original.style[key] === textDraft.style[key]);
    const container = scene.elements.find(element => element.id === textDraft.containerId);
    if (original?.locked || container?.locked || (textDraft.id && !original) ||
        (textDraft.containerId && !container) || (authoredText(original) === textDraft.value && unchangedStyle)) return;
    if (!textDraft.value.trim()) {
      if (original) {
        const elements = scene.elements.filter(item => item.id !== original.id).map(item => {
          const startBinding = item.startBinding?.elementId === original.id ? undefined : item.startBinding;
          const endBinding = item.endBinding?.elementId === original.id ? undefined : item.endBinding;
          return startBinding === item.startBinding && endBinding === item.endBinding ? item : { ...item, startBinding, endBinding };
        });
        drawing.commit({ ...scene, elements });
        setSelection(container ? new Set([container.id]) : emptySelection());
      }
      return;
    }

    const element = draftTextElement(scene, textDraft, original);
    const elements = original ? scene.elements.map(item => item.id === original.id ? element : item)
      : container ? scene.elements.flatMap(item => item.id === container.id ? [item, element] : [item])
      : [...scene.elements, element];
    drawing.commit({ ...scene, elements });
    setSelection(new Set([container?.id ?? element.id]));
  }

  const commitAfterTextFocus = useEffectEvent(() => finishText());
  useEffect(() => {
    if (!editingText) return;
    let pending: ReturnType<typeof setTimeout> | undefined;
    function finishFromOutside(event: Event) {
      if (event.target instanceof Element && event.target.closest('.canvas-text-editor, .inspector, .color-popover')) return;
      clearTimeout(pending);
      // Allow an inspector input to commit its value during blur first.
      pending = setTimeout(() => commitAfterTextFocus(), 0);
    }
    window.addEventListener('pointerdown', finishFromOutside);
    window.addEventListener('focusin', finishFromOutside);
    window.addEventListener('blur', finishFromOutside);
    return () => {
      clearTimeout(pending);
      window.removeEventListener('pointerdown', finishFromOutside);
      window.removeEventListener('focusin', finishFromOutside);
      window.removeEventListener('blur', finishFromOutside);
    };
  }, [editingText]);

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

  function labelPair(ids: ReadonlySet<string>) {
    const elements = selectedElements(scene, ids);
    const labels = elements.filter(element => element.kind === 'text' && !element.containerId && !element.locked);
    const containers = elements.filter(element => acceptsLabel(element) && !element.locked && !boundLabel(scene, element.id));
    return labels.length === 1 && containers.length === 1 ? { text: labels[0], container: containers[0] } : null;
  }

  function bindLabel(ids: ReadonlySet<string>) {
    const pair = labelPair(ids);
    if (!editable || !pair) return;
    const { text, container } = pair;
    const label = autoSizeText(scene, {
      ...text,
      containerId: container.id,
      style: { ...text.style, textAlign: 'center' },
      verticalAlign: 'middle',
    });
    drawing.commit({
      ...scene,
      elements: scene.elements.filter(item => item.id !== label.id)
        .flatMap(item => item.id === container.id ? [item, label] : [item]),
    });
    setSelection(new Set([container.id]));
  }

  function canDetach(element: SceneElement) {
    return element.kind === 'text' && !!element.containerId && !element.locked &&
      !scene.elements.find(item => item.id === element.containerId)?.locked;
  }

  function detachLabels(ids: ReadonlySet<string>) {
    drawing.commit(withSelection(scene, ids, item => {
      if (!canDetach(item)) return item;
      const next = autoSizeText(scene, { ...item, containerId: undefined, verticalAlign: undefined, textFollowsStroke: undefined });
      return { ...next, x: item.x + (item.width - next.width) / 2, y: item.y + (item.height - next.height) / 2 };
    }));
  }

  function applySpacing(axis: 'x' | 'y', gap?: number, ids = selectedIds) {
    if (editable) drawing.commit(distributeElements(scene, ids, axis, gap));
  }

  function arrange(ids = selectedIds): Command[] {
    const amount = editableSelection(scene, ids).length;
    const units = arrangeableObjectCount(scene, ids);
    return [
      { name: 'Bring to front', run: () => drawing.commit(orderElements(scene, ids, 'front')), disabled: !amount || !editable },
      { name: 'Bring forward', run: () => drawing.commit(orderElements(scene, ids, 'forward')), disabled: !amount || !editable },
      { name: 'Send backward', run: () => drawing.commit(orderElements(scene, ids, 'backward')), disabled: !amount || !editable },
      { name: 'Send to back', run: () => drawing.commit(orderElements(scene, ids, 'back')), disabled: !amount || !editable },
      { name: 'Flip horizontal', run: () => drawing.commit(flipElements(scene, ids, 'x')), disabled: !amount || !editable },
      { name: 'Flip vertical', run: () => drawing.commit(flipElements(scene, ids, 'y')), disabled: !amount || !editable },
      { name: 'Align left', run: () => drawing.commit(alignElements(scene, ids, 'left')), disabled: units < 2 || !editable },
      { name: 'Align centers horizontally', run: () => drawing.commit(alignElements(scene, ids, 'x-center')), disabled: units < 2 || !editable },
      { name: 'Align right', run: () => drawing.commit(alignElements(scene, ids, 'right')), disabled: units < 2 || !editable },
      { name: 'Align top', run: () => drawing.commit(alignElements(scene, ids, 'top')), disabled: units < 2 || !editable },
      { name: 'Align centers vertically', run: () => drawing.commit(alignElements(scene, ids, 'y-center')), disabled: units < 2 || !editable },
      { name: 'Align bottom', run: () => drawing.commit(alignElements(scene, ids, 'bottom')), disabled: units < 2 || !editable },
      { name: 'Distribute horizontally', keys: 'Alt+H', run: () => applySpacing('x', undefined, ids), disabled: units < 3 || !editable },
      { name: 'Distribute vertically', keys: 'Alt+V', run: () => applySpacing('y', undefined, ids), disabled: units < 3 || !editable },
    ];
  }

  function objects(ids = selectedIds): Command[] {
    const current = selectedElements(scene, ids);
    const modifiable = editableSelection(scene, ids);
    const included = new Set(current.map(item => item.id));
    const primary = current.filter(item => !(item.containerId && included.has(item.containerId)));
    const element = primary.length === 1 ? primary[0] : undefined;
    const grouped = modifiable.some(item => item.groupIds.length);
    const locked = primary.every(item => item.locked);
    return [
      { name: 'Duplicate', keys: 'Ctrl+D', run: () => duplicate(ids), disabled: !current.length || !editable },
      { name: 'Group', keys: 'Ctrl+G', disabled: modifiable.length < 2 || !editable, run: () => {
        const groupId = crypto.randomUUID();
        drawing.commit(withSelection(scene, ids, item => ({ ...item, groupIds: [...item.groupIds, groupId] })));
      } },
      { name: 'Ungroup', keys: 'Ctrl+Shift+G', disabled: !grouped || !editable, run: () => drawing.commit(withSelection(scene, ids, item => ({ ...item, groupIds: item.groupIds.slice(0, -1) }))) },
      { name: 'Arrange', children: arrange(ids), disabled: !modifiable.length || !editable },
      { name: 'Attach label', disabled: !editable || !labelPair(ids), run: () => bindLabel(ids) },
      { name: 'Detach label', disabled: !editable || !current.some(canDetach), run: () => detachLabels(ids) },
      { name: 'Auto-size text', disabled: !current.some(item => item.kind === 'text' && !item.locked) || !editable,
        run: () => drawing.commit(withSelection(scene, ids, item => item.kind === 'text' ? autoSizeText(scene, item) : item)) },
      { name: locked ? 'Unlock' : 'Lock', disabled: !current.length || !editable, run: () => {
        if (!locked && pointEditor && included.has(pointEditor)) setPointEditor(null);
        drawing.commit(withSelection(scene, ids, item => ({ ...item, locked: !locked }), { allowLocked: true }));
      } },
      { name: 'Copy style', disabled: !primary.length, run: () => {
        const source = primary[0];
        copiedStyle.current = {
          style: Object.fromEntries((Object.keys(source.style) as (keyof Style)[])
            .filter(key => supportsStyle(source, key)).map(key => [key, source.style[key]])),
          cornerRadius: source.kind === 'rectangle' ? source.cornerRadius ?? 0 : undefined,
        };
        setStatus('Style copied');
      } },
      { name: 'Paste style', disabled: !modifiable.length || !copiedStyle.current || !editable, run: () => {
        const copied = copiedStyle.current;
        if (copied) applySelectionStyle(ids, copied.style, copied.cornerRadius);
      } },
      { name: 'Add to library', disabled: !current.some(item => item.kind !== 'image') || !editable, run: () => addToLibrary(ids) },
      ...linkedActions(element),
      { name: 'Edit link', disabled: !element || !modifiable.some(item => item.id === element.id) || !editable, run: () => {
        setSelection(ids instanceof ExactSelection ? new ExactSelection(ids) : new Set(ids));
        setLink(element?.link ?? '');
        setModal('link');
      } },
      { name: 'Copy element link', disabled: !element, run: () => { void useClipboard({ text: elementLink(element?.id ?? '') }).then(() => setStatus('Element link copied')).catch(error => setStatus(errorMessage(error))); } },
      { name: 'Crop image', disabled: element?.kind !== 'image' || !!element.locked || !editable,
        run: () => { if (element) openCrop(element); } },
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
    { name: 'Cut', keys: 'Ctrl+X', run: () => void copyObjects(true), disabled: !editableSelected.length || !editable },
    { name: 'Copy', keys: 'Ctrl+C', run: () => void copyObjects(), disabled: !selected.length },
    { name: 'Paste', keys: 'Ctrl+V', run: () => void paste(), disabled: !editable },
    { name: 'Copy image', keys: 'Ctrl+Shift+C', run: () => void copyGraphic('png'), disabled: !artwork },
    { name: 'Copy SVG', run: () => void copyGraphic('svg'), disabled: !artwork },
    null,
    { name: 'Select all', keys: 'Ctrl+A', run: () => setSelection(new Set(scene.elements.filter(item => !item.locked).map(item => item.id))), disabled: !artwork },
    { name: 'Edit selection', children: objects(), disabled: !selected.length },
    { name: 'Delete', keys: 'Delete', run: () => deleteSelection(), disabled: !editableSelected.length || !editable },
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
    { name: 'Professional', checked: scene.mode === 'professional', run: () => changeMode('professional'), disabled: !editable },
    { name: 'Sketch', checked: scene.mode === 'sketch', run: () => changeMode('sketch'), disabled: !editable },
    null,
    { name: 'Convert drawing style…', run: () => setModal('convert'), disabled: !artwork || !editable },
    { name: 'Canvas background', run: () => { setSelection(emptySelection()); setTool('select'); setCanvasStyle(true); }, disabled: !editable },
    { name: 'Dark appearance', checked: dark, run: toggleTheme },
    { name: 'Keyboard shortcuts', run: help },
  ];

  const insertCommands: Command[] = [
    { name: 'Image…', keys: '9', run: () => void chooseImage(), disabled: !editable },
    { name: 'Mermaid diagram…', run: () => setModal('mermaid'), disabled: !editable },
    { name: 'Chart from data…', run: openChart, disabled: !editable },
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
      if (key === 'enter' && !event.altKey && editable && !textDraft &&
          !(event.target instanceof HTMLElement && event.target.closest('button, nav, [role=menu]'))) {
        const primary = scene.elements.filter(element => selection.has(element.id) &&
          (!element.containerId || !selection.has(element.containerId)));
        const element = primary.length === 1 ? primary[0] : undefined;
        if (element && !element.locked) {
          if (ctrl && (element.kind === 'line' || element.kind === 'arrow')) {
            event.preventDefault();
            editPoints(element.id);
            return;
          }
          if (!ctrl && (element.kind === 'text' || acceptsLabel(element))) {
            event.preventDefault();
            openText(element, element);
            return;
          }
        }
      }
      if (event.altKey && !ctrl && (event.code === 'KeyH' || event.code === 'KeyV') &&
        editable && arrangeableObjectCount(scene, selectedIds) >= 3) {
        event.preventDefault();
        applySpacing(event.code === 'KeyH' ? 'x' : 'y');
        return;
      }
      if (!ctrl && !event.altKey) {
        if (['delete', 'backspace'].includes(key) && selected.length) { event.preventDefault(); deleteSelection(); return; }
        if (selected.length && ['arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key) && editable) {
          event.preventDefault();
          const amount = event.shiftKey ? 10 : 1;
          drawing.commit(moveElements(scene, selectedIds, { x: key === 'arrowleft' ? -amount : key === 'arrowright' ? amount : 0, y: key === 'arrowup' ? -amount : key === 'arrowdown' ? amount : 0 }));
          return;
        }
        if (key === 'q') {
          event.preventDefault();
          if (!event.repeat) setToolLocked(value => !value);
          return;
        }
        const next = tools.find(candidate => candidate.number === key || candidate.shortcut.toLowerCase() === key)?.id;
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

  function codexDrawingContext(): CodexDrawingContext {
    const canvas = workspace.current?.querySelector('svg.drawing-canvas');
    const kinds = ['rectangle', 'diamond', 'ellipse', 'text', 'arrow', 'line', 'freedraw'] as const;
    return {
      mode: scene.mode,
      background: scene.background,
      selectedIds: [...selectedIds],
      creationStyles: Object.fromEntries(kinds.map(kind => [kind, newElementStyle(kind)])),
      viewport: canvas && canvas.clientWidth > 0 && canvas.clientHeight > 0 ? {
        x: -viewport.x / viewport.zoom,
        y: -viewport.y / viewport.zoom,
        width: canvas.clientWidth / viewport.zoom,
        height: canvas.clientHeight / viewport.zoom,
      } : undefined,
    };
  }

  function fitCodexPreview() {
    if (!codexPreview || !codexProposal) return;
    const committed = new Map(scene.elements.map(element => [element.id, element]));
    const changed = codexPreview.elements.filter(element => committed.get(element.id) !== element);
    if (changed.length && codexProposal.operations.some(operation => operation.type !== 'remove')) {
      fitExtent(boundsOf(changed));
      return;
    }
    for (const element of codexPreview.elements) committed.delete(element.id);
    const removed = boundsOf([...committed.values()]);
    if (removed) fitExtent(removed);
  }

  function acceptCodex(proposal: CodexProposal) {
    if (!editable || proposal !== codexProposal || !codexPreview) return false;
    drawing.commit(codexPreview);
    setStatus('Codex changes applied');
    return true;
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
  const editableContext = editable && editableSelection(scene, contextIds).length > 0;
  const contextCommands: (Command | null)[] = contextIds.size ? [
    { name: 'Cut', run: () => void copyObjects(true, contextIds), disabled: !editableContext },
    { name: 'Copy', run: () => void copyObjects(false, contextIds) },
    { name: 'Copy image', run: () => void copyGraphic('png', contextIds) },
    { name: 'Copy SVG', run: () => void copyGraphic('svg', contextIds) },
    ...linkedActions(scene.elements.find(item => item.id === context?.id)),
    ...(scene.elements.some(element => element.id === context?.id && (element.kind === 'line' || element.kind === 'arrow')) ? [{
      name: pointEditor === context?.id ? 'Finish editing points' : 'Edit line points', run: () => editPoints(context!.id!), disabled: !editableContext,
    }] : []),
    { name: 'Copy text', run: () => void useClipboard({ text: selectedElements(scene, contextIds).map(item => item.text ?? '').filter(Boolean).join('\n') }).then(() => setStatus('Text copied')).catch(error => setStatus(errorMessage(error))) },
    { name: 'Paste here', run: () => void paste(context?.point), disabled: !editable },
    null,
    { name: 'Edit selection', children: objects(contextIds) },
    { name: 'Delete', run: () => deleteSelection(contextIds), disabled: !editableContext },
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
        <select aria-label="Drawing mode" value={scene.mode} disabled={!editable} onChange={event => changeMode(event.target.value)}>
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
            scene={scene} codexPreview={codexPreview} selection={selection} onSelect={ids => { setSelection(ids); if (pointEditor && !ids.has(pointEditor)) setPointEditor(null); }} onCommit={drawing.commit} onDrawComplete={completeToolDrawing}
            tool={tool} temporaryPan={spacePan} viewport={viewport} onViewport={setViewport} grid={grid} snap={snap} objectSnap={objectSnap} readOnly={!editable}
            newElementStyle={targetStyle} cornerRadius={creationPreferences.rectangleRadius} onText={openText} editingTextId={textDraft?.id} pointEditor={pointEditor} onEditPoints={editPoints} onCropImage={openCrop}
            onMenu={(client, point, element) => setContext({ client, point, id: element?.id })}
          />
          {!zen && <>
            <ToolDock active={tool} onChoose={selectTool} locked={toolLocked} onLock={() => setToolLocked(value => !value)} />
            <div className="library-toggle"><button type="button" className="icon-button" aria-pressed={libraryOpen} aria-label="Library" title="Library" onClick={() => setLibraryOpen(!libraryOpen)}><Icon name="layers" /></button></div>
            <div className="history-dock" role="toolbar" aria-label="History">
              <button type="button" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!drawing.history.past.length || !editable} onClick={drawing.undo}><Icon name="undo" /></button>
              <button type="button" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!drawing.history.future.length || !editable} onClick={drawing.redo}><Icon name="redo" /></button>
            </div>
            <div className="status-line" role="status">
              {codexPreview && <strong>Codex preview</strong>}
              <span>{status}</span>
              {readOnly && <strong>View only</strong>}
              {stats && <span>{scene.elements.length} elements{selected.length ? ' · ' + selected.length + ' selected' : ''} · {Object.keys(scene.files).length} image files</span>}
            </div>
            <div className="zoom-dock" role="toolbar" aria-label="Zoom controls">
              <button type="button" className="icon-button" aria-label="Zoom out" title="Zoom out" onClick={() => changeZoom(viewport.zoom / 1.2)}><Icon name="minus" /></button>
              <button type="button" className="zoom-value" aria-label="Reset zoom" title="Reset zoom" onClick={() => changeZoom(1)}>{Math.round(viewport.zoom * 100)}%</button>
              <button type="button" className="icon-button" aria-label="Zoom in" title="Zoom in" onClick={() => changeZoom(viewport.zoom * 1.2)}><Icon name="plus" /></button>
              <button type="button" className="icon-button fit-button" aria-label="Zoom to fit" title="Zoom to fit" onClick={() => fitDrawing()}><Icon name="fit" /></button>
            </div>
          </>}
          {zen && <button className="exit-zen" type="button" onClick={() => setZen(false)}>Exit zen mode</button>}
          {editable && !zen && (canvasStyle || activeStyleTool || inspectorSelection.length > 0) && <Inspector
            mode={scene.mode} activeTool={activeStyleTool} style={textDraft?.style ?? targetStyle}
            selected={inspectorSelection} elements={scene.elements}
            cornerRadius={creationPreferences.rectangleRadius} arrange={arrange()}
            spacing={selectionSpacing(scene, selectedIds)}
            onSpacing={applySpacing} actions={[
              ...objects(),
              { name: 'Delete', run: () => deleteSelection(), disabled: !inspectorSelection.length },
              { name: 'Edit line points', run: () => editPoints(inspectorSelection[0].id),
                disabled: inspectorSelection.length !== 1 || !['line', 'arrow'].includes(inspectorSelection[0]?.kind) },
            ]}
            onStyle={applyStyle} onElement={applyDetail} onEdges={applyEdges} onVerticalAlign={alignLabel}
            background={scene.background} onBackground={background => drawing.commit({ ...scene, background })}
            canvasOnly={canvasStyle} editingText={!!textDraft} dismiss={canvasStyle ? () => setCanvasStyle(false) : undefined}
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
            {searchTerm && <div className="search-results">
              {scene.elements.map(item => {
                const label = authoredText(item) || item.name || '';
                const matches = label.replace(/\s+/g, ' ').toLowerCase().includes(searchTerm);
                return matches ? <button type="button" key={item.id} onClick={() => selectSearchResult(item)}>{label}</button> : null;
              })}
            </div>}
          </aside>}
          {textDraft && textPreview && <textarea
            className="text-editor canvas-text-editor" aria-label="Edit canvas text" autoFocus spellCheck={false} value={textDraft.value}
            wrap={textDraft.containerId ? 'soft' : 'off'}
            style={{
              left: viewport.x + textPreview.x * viewport.zoom -
                (textDraft.containerId ? (textEditorWidth - textPreview.width * viewport.zoom) / 2 : 0),
              top: viewport.y + textPreview.y * viewport.zoom -
                (textDraft.containerId ? (textEditorHeight - textPreview.height * viewport.zoom) / 2 : 0),
              width: textEditorWidth,
              height: textEditorHeight,
              color: textPreview.style.stroke === 'transparent' ? 'var(--ink)' : textPreview.style.stroke,
              fontFamily: fontStack(textPreview.style.fontFamily),
              fontSize: Math.max(10, textPreview.style.fontSize * viewport.zoom),
              lineHeight: textPreview.lineHeight ?? 1.25,
              textAlign: textPreview.style.textAlign,
              transform: `rotate(${textPreview.angle}rad)`,
            }}
            onChange={event => setTextDraft({ ...textDraft, value: event.target.value })}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Escape') { event.preventDefault(); finishText(true, true); }
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); finishText(false, true); }
            }}
          />}
          {dragging && <div className="drop-overlay">Drop to open or insert</div>}
        </section>
        <CodexPanel
          open={codexOpen} bridge={bridge?.codex} documentId={scene.id} revision={drawing.revision} elements={scene.elements}
          proposal={codexProposal} onProposalChange={setCodexProposal} getDrawingContext={codexDrawingContext}
          canAccept={editable && !!codexPreview} onAccept={acceptCodex} onFitPreview={codexPreview ? fitCodexPreview : undefined}
          onDismiss={() => setCodexOpen(false)}
        />
      </div>
      {context && <ContextMenu at={context.client} items={contextCommands} dismiss={() => setContext(null)} />}
      {modal === 'export' && <ExportDialog scene={scene} selection={selectedIds} dismiss={() => setModal(null)} write={writeExport} copy={copyPNG} />}
      {modal === 'convert' && <ConversionDialog scene={scene} selection={selectedIds} dismiss={() => setModal(null)} apply={next => {
        drawing.commit(next);
        if (next.mode !== scene.mode) setCreationPreferences(emptyCreationPreferences());
        setStatus('Converted drawing style');
      }} />}
      {modal === 'mermaid' && <MermaidDialog scene={scene} at={viewportCenter()} dismiss={() => setModal(null)} apply={drawing.commit} />}
      {modal === 'chart' && <ChartDialog scene={scene} at={viewportCenter()} initialData={chartData} dismiss={() => setModal(null)} apply={drawing.commit} />}
      {modal === 'clear' && <Dialog title="Clear canvas?" dismiss={() => setModal(null)}><p>Clear every element in this drawing?</p><div className="dialog-footer"><button type="button" onClick={() => setModal(null)}>Cancel</button><button className="primary" type="button" onClick={() => { drawing.commit({ ...scene, elements: [], files: {} }); setSelection(emptySelection()); setModal(null); }}>Clear canvas</button></div></Dialog>}
      {modal === 'shortcuts' && <Dialog title="Keyboard shortcuts" dismiss={() => setModal(null)}><dl className="shortcut-list">{tools.map(item => <div key={item.id}><dt>{item.label}</dt><dd><kbd>{item.shortcut}</kbd></dd></div>)}<div><dt>Copy image</dt><dd><kbd>Ctrl+Shift+C</kbd></dd></div><div><dt>Zoom to fit</dt><dd><kbd>Ctrl+0</kbd></dd></div><div><dt>Pan</dt><dd>Middle mouse</dd></div><div><dt>Square or constrain angle</dt><dd><kbd>Shift</kbd></dd></div></dl></Dialog>}
      {modal === 'link' && <Dialog title="Element link" dismiss={() => setModal(null)}><form onSubmit={event => {
        event.preventDefault();
        const value = link.trim();
        if (value && !parseDrawingLink(value) && !/^mailto:\S+$/i.test(value)) {
          setStatus('Enter an HTTP, HTTPS, email, or drawing element link.');
          return;
        }
        applyDetail({ link: value || undefined });
        setModal(null);
      }}><label className="link-field">Link address<input autoFocus type="text" value={link} onChange={event => setLink(event.target.value)} /></label><div className="dialog-footer"><button type="button" onClick={() => setModal(null)}>Cancel</button><button className="primary" type="submit">Apply link</button></div></form></Dialog>}
      {modal === 'crop' && cropImage && <CropDialog key={cropImage.id} element={cropImage} scene={scene}
        dismiss={() => setModal(null)} apply={applyCrop} />}
    </main>
  );
}

const cropSides = ['left', 'right', 'top', 'bottom'] as const;
type CropSide = (typeof cropSides)[number];
const oppositeSide: Record<CropSide, CropSide> = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };

function imageInsets(crop: SceneElement['crop']): Record<CropSide, number> {
  if (!crop) return { left: 0, right: 0, top: 0, bottom: 0 };
  const percent = (value: number, original: number) => Math.min(100, Math.max(0, value * 100 / original));
  return {
    left: percent(crop.x, crop.naturalWidth),
    right: percent(crop.naturalWidth - crop.x - crop.width, crop.naturalWidth),
    top: percent(crop.y, crop.naturalHeight),
    bottom: percent(crop.naturalHeight - crop.y - crop.height, crop.naturalHeight),
  };
}

function CropDialog({ element, scene, dismiss, apply }: {
  element: SceneElement;
  scene: Scene;
  dismiss: () => void;
  apply: (crop: SceneElement['crop']) => void;
}) {
  const source = element.fileId && scene.files[element.fileId]?.dataURL;
  const [size, setSize] = useState({ width: element.crop?.naturalWidth ?? 0, height: element.crop?.naturalHeight ?? 0 });
  const [initial] = useState(() => imageInsets(element.crop));
  const [insets, setInsets] = useState(initial);
  const [broken, setBroken] = useState(false);
  const ready = !!size.width && !!size.height && !broken;
  const unchanged = cropSides.every(side => insets[side] === initial[side]);

  function maximum(side: CropSide) {
    const pixels = side === 'left' || side === 'right' ? size.width : size.height;
    return Math.max(0, 100 - insets[oppositeSide[side]] - 100 / Math.max(1, pixels));
  }

  function submit() {
    if (!ready) return;
    if (!unchanged) {
      const allVisible = cropSides.every(side => insets[side] === 0);
      apply(allVisible ? undefined : {
        x: size.width * insets.left / 100,
        y: size.height * insets.top / 100,
        width: Math.max(1, size.width * (100 - insets.left - insets.right) / 100),
        height: Math.max(1, size.height * (100 - insets.top - insets.bottom) / 100),
        naturalWidth: size.width,
        naturalHeight: size.height,
      });
    }
    dismiss();
  }

  return <Dialog title="Crop image" dismiss={dismiss}>
    {source && <div className="graphic-preview">
      <div style={{ position: 'relative', maxWidth: '100%', display: 'grid', overflow: 'hidden' }}>
        <img src={source} alt="Image to crop" style={{ width: 'auto', height: 'auto', maxHeight: 'min(30vh, 250px)' }}
          onLoad={event => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
          onError={() => setBroken(true)} />
        {ready && <div aria-hidden="true" style={{
          position: 'absolute', pointerEvents: 'none', border: '2px solid #fff',
          outline: '1px solid #245648', boxShadow: '0 0 0 200vh #182e257a',
          inset: `${insets.top}% ${insets.right}% ${insets.bottom}% ${insets.left}%`,
        }} />}
      </div>
    </div>}
    {broken && <p className="error-message" role="alert">The image could not be loaded.</p>}
    <form noValidate onSubmit={event => { event.preventDefault(); submit(); }}>
      <div className="dialog-controls export-controls">
        {cropSides.map(side => <label key={side}>{side[0].toUpperCase() + side.slice(1)} (%)
          <input type="number" min={0} max={Math.max(insets[side], maximum(side))} step="any" disabled={!ready}
            value={Number(insets[side].toFixed(2))}
            onChange={event => {
              const margin = Math.max(0, Math.min(maximum(side), event.target.valueAsNumber || 0));
              setInsets(previous => ({ ...previous, [side]: margin }));
            }} />
        </label>)}
      </div>
      <div className="dialog-footer">
        <button type="button" disabled={!element.crop && unchanged} onClick={() => {
          if (element.crop) apply(undefined);
          dismiss();
        }}>Reset</button>
        <div className="dialog-spacer" />
        <button className="primary" type="submit" disabled={!ready}>Apply crop</button>
      </div>
    </form>
  </Dialog>;
}
