import { contextBridge, ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';
import type { DesktopBridge } from './api';

const prefix = 'frogsketch:';

function subscribe<Args extends unknown[]>(name: string, callback: (...args: Args) => void): () => void {
  const channel = prefix + name;
  const listener = (_event: IpcRendererEvent, ...args: Args) => callback(...args);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const bridge: DesktopBridge = {
  openDrawing: (request) => ipcRenderer.invoke(prefix + 'open', request),
  activateDrawing: (id) => ipcRenderer.invoke(prefix + 'activate-drawing', id),
  saveDrawing: (request) => ipcRenderer.invoke(prefix + 'save', request),
  saveLibrary: (request) => ipcRenderer.invoke(prefix + 'save-library', request),
  listRecents: () => ipcRenderer.invoke(prefix + 'recent'),
  saveRecovery: (record, fileId) => ipcRenderer.invoke(prefix + 'save-recovery', record, fileId),
  loadRecovery: () => ipcRenderer.invoke(prefix + 'load-recovery'),
  pickImage: () => ipcRenderer.invoke(prefix + 'pick-image'),
  exportImage: (request) => ipcRenderer.invoke(prefix + 'export', request),
  copy: (contents) => ipcRenderer.invoke(prefix + 'clipboard-write', contents),
  readClipboard: () => ipcRenderer.invoke(prefix + 'clipboard-read'),
  confirmDiscard: () => ipcRenderer.invoke(prefix + 'confirm-discard'),
  showItem: (id) => ipcRenderer.invoke(prefix + 'reveal', id),
  openLink: (url) => ipcRenderer.invoke(prefix + 'open-link', url),
  quit: () => ipcRenderer.invoke(prefix + 'quit'),
  completeClose: (allow) => ipcRenderer.invoke(prefix + 'complete-close', allow),
  onCloseRequest: (callback) => {
    const remove = subscribe('close-request', callback);
    void ipcRenderer.invoke(prefix + 'listen-close');
    return remove;
  },
  onOpenRequest: (callback) => {
    const remove = subscribe('open-request', callback);
    void ipcRenderer.invoke(prefix + 'listen-open');
    return remove;
  },
  codex: {
    connect: () => ipcRenderer.invoke(prefix + 'codex-connect'),
    send: (request) => ipcRenderer.invoke(prefix + 'codex-send', request),
    stop: () => ipcRenderer.invoke(prefix + 'codex-stop'),
    disconnect: () => ipcRenderer.invoke(prefix + 'codex-disconnect'),
    subscribe: (callback) => subscribe('codex-event', callback),
  },
};

contextBridge.exposeInMainWorld('frogSketch', bridge);
