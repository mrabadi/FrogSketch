import { useEffect, useRef, useState } from 'react';
import { commit, createHistory, emptyScene, redo, undo } from '../core/scene';
import type { History, Mode, Scene, SceneElement } from '../core/scene';
import { decodeDrawing, decodeLibrary, encodeDrawing } from '../core/formats';
import type { DesktopBridge, DrawingFile } from '../desktop/api';

const recoveryKey = 'frogsketch.recovery';

export const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);
export const bytes = (value: string) => new TextEncoder().encode(value);
export const fileStem = (name: string) => name.replace(/\.[^.]+$/, '');

export function saveDownload(data: Uint8Array, mime: string, name: string) {
  const blob = new Blob([data.slice().buffer as ArrayBuffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = name;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

export function chooseAttachment(accept: string): Promise<File | null> {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  return new Promise(resolve => {
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null), { once: true });
    input.addEventListener('cancel', () => resolve(null), { once: true });
    input.click();
  });
}

type DocumentState = {
  file: DrawingFile | null;
  history: History;
  baseline: Scene | null;
  revision: number;
};

export function useDrawingDocument(bridge: DesktopBridge | undefined, report: (status: string) => void, importLibrary: (items: SceneElement[][]) => void) {
  const [state, setState] = useState<DocumentState>(() => {
    const scene = emptyScene();
    return { file: null, history: createHistory(scene), baseline: scene, revision: 0 };
  });
  const current = useRef(state);
  const ready = useRef(false);
  const working = useRef(false);
  const pendingIngress = useRef<string[]>([]);
  const recoveryQueue = useRef(Promise.resolve());
  const [busy, setBusy] = useState(false);
  const [recents, setRecents] = useState<DrawingFile[]>([]);
  const [loaded, setLoaded] = useState(false);
  const scene = state.history.present;
  const dirty = state.baseline !== scene;

  function setDocument(next: DocumentState) {
    current.current = next;
    setState(next);
  }

  function setMode(mode: Mode) {
    const active = current.current;
    if (active.history.present.mode === mode) return;
    const present = { ...active.history.present, mode };
    setDocument({
      ...active,
      baseline: active.baseline === active.history.present ? present : active.baseline,
      history: { ...active.history, present },
      revision: active.revision + 1,
    });
  }

  function updateHistory(change: (history: History) => History) {
    const active = current.current;
    const history = change(active.history);
    if (history !== active.history) setDocument({ ...active, history, revision: active.revision + 1 });
  }

  function recover(stateToSave = current.current) {
    const present = stateToSave.history.present;
    const json = encodeDrawing(present, 'rbbt');
    const dirty = stateToSave.baseline !== present;
    if (bridge) {
      recoveryQueue.current = recoveryQueue.current.catch(() => {}).then(() => {
        if (stateToSave === current.current) return bridge.saveRecovery({ data: bytes(json), dirty }, stateToSave.file?.id ?? null);
      });
      return recoveryQueue.current;
    }
    try {
      localStorage.setItem(recoveryKey, JSON.stringify({ json, dirty }));
    } catch {
      report('Could not recover this drawing automatically.');
    }
    return Promise.resolve();
  }

  async function refreshRecents() {
    if (bridge) setRecents(await bridge.listRecents());
  }

  function replaceScene(next: Scene, file: DrawingFile | null, changed = false) {
    setDocument({ file, history: createHistory(next), baseline: changed ? null : next, revision: current.current.revision + 1 });
  }

  function restoreScene(next: Scene, file: DrawingFile | null, dirty: boolean) {
    const blank = !file && !dirty && !next.legacy && !next.elements.length &&
      !Object.keys(next.files).length && next.background === '#ffffff';
    replaceScene(blank ? { ...next, mode: 'professional' } : next, file, dirty);
  }

  useEffect(() => {
    let cancelled = false;
    async function restore() {
      try {
        if (bridge) {
          const entry = await bridge.loadRecovery();
          if (entry) {
            const next = await decodeDrawing(entry.data, entry.filename);
            if (!cancelled) restoreScene(next, entry.file, entry.dirty);
          }
          if (!cancelled) await refreshRecents();
        } else {
          const stored = localStorage.getItem(recoveryKey);
          const entry = stored && JSON.parse(stored) as { json: string; dirty: boolean };
          if (entry) {
            const next = await decodeDrawing(bytes(entry.json), 'recovery.rbbt');
            if (!cancelled) restoreScene(next, null, entry.dirty);
          }
        }
      } catch (error) {
        if (!cancelled) report('Could not restore the last drawing. ' + errorMessage(error));
      } finally {
        if (!cancelled) {
          ready.current = true;
          setLoaded(true);
        }
      }
    }
    void restore();
    return () => { cancelled = true; };
  }, [bridge]);

  useEffect(() => {
    if (!loaded || busy) return;
    const timeout = setTimeout(() => {
      if (!working.current) void recover(state).catch(error => report('Recovery failed. ' + errorMessage(error)));
    }, 250);
    return () => clearTimeout(timeout);
  }, [state, loaded, busy]);

  async function saveFile(saveAs = false, compatible = false): Promise<boolean> {
    const active = current.current;
    const format = compatible || !saveAs && active.file?.name.toLowerCase().endsWith('.excalidraw') ? 'excalidraw' : 'rbbt';
    const name = fileStem(active.file?.name ?? 'Untitled') + (format === 'excalidraw' ? '.excalidraw' : '.rbbt');
    const data = bytes(encodeDrawing(active.history.present, format));
    const result = bridge ? await bridge.saveDrawing({ data, fileId: active.file?.id ?? null, saveAs: saveAs || compatible, suggestedName: name }) : null;
    if (bridge && !result) return false;
    if (!bridge) saveDownload(data, 'application/json', name);
    const latest = current.current;
    if (latest.history.present.id === active.history.present.id) {
      setDocument({ ...latest, file: result ?? latest.file, baseline: active.history.present });
      await recover();
    }
    await refreshRecents();
    report('Saved ' + (result?.name ?? name));
    return true;
  }

  async function confirmLeave() {
    const active = current.current;
    if (active.baseline === active.history.present) return true;
    if (!bridge) return window.confirm('Discard changes to this drawing?');
    const choice = await bridge.confirmDiscard();
    if (choice === 'cancel') return false;
    if (choice === 'save') return saveFile();
    return true;
  }

  async function run(label: string, action: () => Promise<void>) {
    if (working.current || !ready.current) return;
    working.current = true;
    setBusy(true);
    try {
      await action();
    } catch (error) {
      report(label + ' ' + errorMessage(error));
    } finally {
      working.current = false;
      setBusy(false);
      const ingressId = pendingIngress.current.shift();
      if (ingressId) void openFile({ ingressId });
    }
  }

  async function importFile(file: File) {
    return run('Could not open the drawing.', async () => openData(new Uint8Array(await file.arrayBuffer()), file.name, null));
  }

  async function openData(data: Uint8Array, name: string, file: DrawingFile | null) {
    if (name.toLowerCase().endsWith('.excalidrawlib')) {
      importLibrary(decodeLibrary(data));
      report('Imported ' + name);
      return;
    }
    const next = await decodeDrawing(data, name);
    if (!await confirmLeave()) return;
    await bridge?.activateDrawing(file?.id ?? null);
    replaceScene(next, file);
    await recover();
    await refreshRecents();
    report('Opened ' + name);
  }

  async function openFile(request?: Parameters<DesktopBridge['openDrawing']>[0]) {
    return run('Could not open the drawing.', async () => {
      if (!bridge) {
        const attached = await chooseAttachment('.rbbt,.json,.excalidraw,.excalidrawlib,.png,.svg');
        if (attached) await openData(new Uint8Array(await attached.arrayBuffer()), attached.name, null);
        return;
      }
      const result = await bridge.openDrawing(request);
      if (result) await openData(result.data, result.file.name, result.file);
    });
  }

  async function newCanvas() {
    return run('Could not create a new drawing.', async () => {
      if (!await confirmLeave()) return;
      await bridge?.activateDrawing(null);
      replaceScene(emptyScene(), null);
      await recover();
      report('New canvas');
    });
  }

  async function quit() {
    if (!bridge) return;
    await bridge.quit().catch(error => report('Could not quit. ' + errorMessage(error)));
  }

  useEffect(() => {
    if (!bridge || !loaded) return;
    const unsubscribeOpen = bridge.onOpenRequest(ingressId => {
      if (working.current) pendingIngress.current.push(ingressId);
      else void openFile({ ingressId });
    });
    const unsubscribeClose = bridge.onCloseRequest(() => {
      if (working.current) {
        void bridge.completeClose(false);
        return;
      }
      void run('Could not close the drawing.', async () => {
        let allow = false;
        try {
          allow = await confirmLeave();
          if (allow) {
            const active = current.current;
            if (active.baseline !== active.history.present) {
              await recoveryQueue.current.catch(() => {});
              await bridge.saveRecovery(null, active.file?.id ?? null);
            } else await recover();
          }
        } catch (error) {
          allow = false;
          throw error;
        } finally {
          if (allow) pendingIngress.current = [];
          await bridge.completeClose(allow);
        }
      });
    });
    return () => { unsubscribeOpen(); unsubscribeClose(); };
  }, [bridge, loaded]);

  return {
    ...state, scene, dirty, loaded, busy, recents,
    setMode, newCanvas, openFile, importFile, quit,
    save: (saveAs = false, compatible = false) => run('Could not save the drawing.', async () => { await saveFile(saveAs, compatible); }),
    commit: (next: Scene) => updateHistory(current => commit(current, next)),
    undo: () => updateHistory(undo),
    redo: () => updateHistory(redo),
  };
}
