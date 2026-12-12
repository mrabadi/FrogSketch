import { externalDrawingUrl } from '../core/links';
import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, session, shell } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CodexService } from '../codex/service';
import type { CodexRequest } from '../codex/types';
import type { ClipboardContents, DesktopBridge, ExportFormat } from './api';
import { DrawingStore, writeAtomic } from './files';

const prefix = 'frogsketch:';
const drawingMime = 'web application/vnd.frogsketch+json';
const drawingExtensions = ['rbbt', 'excalidraw'];
const openExtensions = [...drawingExtensions, 'json', 'png', 'svg', 'excalidrawlib'];
const exportFormats = { png: 'PNG image', svg: 'SVG image', pdf: 'PDF document' } as const;
const imageFormats: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  gif: 'image/gif', svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif',
};
const rendererDirectory = path.resolve(__dirname, '../renderer');
const rendererHtml = path.join(rendererDirectory, 'index.html');
const rendererUrl = pathToFileURL(rendererHtml).href;

app.setName('FrogSketch');
app.setDesktopName('frogsketch.desktop');
if (process.env.FROGSKETCH_USER_DATA) {
  const profile = path.resolve(process.env.FROGSKETCH_USER_DATA);
  mkdirSync(profile, { recursive: true, mode: 0o700 });
  app.setPath('userData', profile);
}
if (process.platform === 'linux' && process.env.DISPLAY && !app.commandLine.hasSwitch('ozone-platform')) {
  app.commandLine.appendSwitch('ozone-platform', 'x11');
}
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');

let files = new DrawingStore(app.getPath('userData'));
let editor: BrowserWindow | null = null;
let listeningForOpen = false;
let listeningForClose = false;
let awaitingClose = false;
let allowClose = false;
const queuedIngress = new Map<string, { path: string; delivered: boolean }>();
const testSession = process.env.FROGSKETCH_E2E_SESSION === app.getPath('userData') ? {
  handlers: new Map<string, Parameters<typeof ipcMain.handle>[1]>(),
  dialogs: { showOpenDialog: dialog.showOpenDialog, showSaveDialog: dialog.showSaveDialog, showMessageBox: dialog.showMessageBox },
  openExternal: shell.openExternal,
} : undefined;

function extensionOf(filename: string): string {
  return path.extname(filename).slice(1).toLowerCase();
}

function queueIngress(filename: string): void {
  if (!openExtensions.includes(extensionOf(filename))) return;
  while (queuedIngress.size >= 16) {
    const oldest = queuedIngress.keys().next().value;
    if (!oldest) break;
    queuedIngress.delete(oldest);
  }
  queuedIngress.set(randomUUID(), { path: filename, delivered: false });
  deliverIngress();
}

function deliverIngress(): void {
  if (!editor || !listeningForOpen) return;
  for (const [id, entry] of queuedIngress) {
    if (entry.delivered) continue;
    entry.delivered = true;
    editor.webContents.send(prefix + 'open-request', id);
  }
}

function receiveArguments(args: string[], directory: string): void {
  for (const arg of args) {
    if (!arg.startsWith('-') && openExtensions.includes(extensionOf(arg))) {
      queueIngress(path.resolve(directory, arg));
    }
  }
}

function validateSender(event: IpcMainInvokeEvent): void {
  const current = editor?.webContents;
  if (!current || event.sender.id !== current.id || event.senderFrame !== current.mainFrame || current.getURL() !== rendererUrl) {
    throw new Error('FrogSketch desktop services are available only to the editor.');
  }
}

function handle<Args extends unknown[], Result>(name: string, fn: (...args: Args) => Result): void {
  const listener = (event: IpcMainInvokeEvent, ...args: Args) => {
    validateSender(event);
    return fn(...args);
  };
  ipcMain.handle(prefix + name, listener);
  testSession?.handlers.set(prefix + name, listener);
}

function windowForDialog(): BrowserWindow {
  if (!editor || editor.isDestroyed()) throw new Error('FrogSketch is closing.');
  return editor;
}

export async function loadEditorTestCase(profile: string): Promise<void> {
  if (!testSession) throw new Error('The shared Electron test session was not enabled.');
  const window = windowForDialog();
  await window.webContents.session.clearStorageData({ storages: ['localstorage'] });
  clipboard.clear();
  Object.assign(dialog, testSession.dialogs);
  shell.openExternal = testSession.openExternal;
  for (const [channel, listener] of testSession.handlers) {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, listener);
  }
  listeningForOpen = false;
  listeningForClose = false;
  awaitingClose = false;
  allowClose = false;
  queuedIngress.clear();
  files = new DrawingStore(profile);
  await files.initialize();
  titleFromFile();
  await window.loadFile(rendererHtml);
}

function titleFromFile(): void {
  const file = files.activeFile;
  editor?.setTitle(file ? `${file.name} — FrogSketch` : 'FrogSketch');
}

function bytes(value: unknown): Uint8Array {
  if (!(value instanceof Uint8Array)) throw new Error('Expected file bytes.');
  return value;
}

function suggestedFilename(name: string | undefined, fallback: string, extension: string): string {
  const raw = typeof name === 'string' ? name.split(/[\\/]/).at(-1)?.trim() : '';
  const initial = raw && raw !== '.' && raw !== '..' ? raw.replace(/[\x00-\x1f]/g, '').trim() : '';
  const base = initial || fallback;
  const match = extensionOf(base);
  if (match === extension) return base;
  const suffix = path.extname(base);
  const replaceSuffix = [...openExtensions, ...Object.keys(exportFormats)].includes(match);
  return `${replaceSuffix ? base.slice(0, -suffix.length) : base}.${extension}`;
}

async function filenameForSave(
  title: string,
  filter: { name: string; extensions: string[] },
  defaultPath: string,
): Promise<string | null> {
  const window = windowForDialog();
  const chosen = await dialog.showSaveDialog(window, {
    title, defaultPath, filters: [filter], properties: ['showOverwriteConfirmation'],
  });
  if (chosen.canceled || !chosen.filePath) return null;
  if (filter.extensions.includes(extensionOf(chosen.filePath))) return chosen.filePath;
  const target = `${chosen.filePath}.${filter.extensions[0]}`;
  try {
    await stat(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return target;
    throw error;
  }
  const confirmation = await dialog.showMessageBox(window, {
    type: 'warning', title: 'Replace existing file?',
    message: `Replace “${path.basename(target)}”?`,
    buttons: ['Cancel', 'Replace'], defaultId: 0, cancelId: 0,
  });
  return confirmation.response === 1 ? target : null;
}

async function openDrawing(
  request: Parameters<DesktopBridge['openDrawing']>[0] = {},
): ReturnType<DesktopBridge['openDrawing']> {
  if (request.recentId !== undefined) return files.openRecent(request.recentId);
  if (request.ingressId !== undefined) {
    const entry = queuedIngress.get(request.ingressId);
    if (!entry) throw new Error('This open request has expired.');
    queuedIngress.delete(request.ingressId);
    return files.readDrawing(entry.path);
  }
  const chosen = await dialog.showOpenDialog(windowForDialog(), {
    title: 'Open drawing',
    defaultPath: files.activeFile ? path.dirname(files.activeFile.path) : app.getPath('documents'),
    properties: ['openFile'],
    filters: [{ name: 'Drawing and library files', extensions: openExtensions }],
  });
  const [filename] = chosen.filePaths;
  return chosen.canceled || !filename ? null : files.readDrawing(filename);
}

async function saveDrawing(request: Parameters<DesktopBridge['saveDrawing']>[0]): ReturnType<DesktopBridge['saveDrawing']> {
  const data = bytes(request?.data);
  const active = files.activeFile;
  if (active && active.id === request.fileId && !request.saveAs && drawingExtensions.includes(extensionOf(active.name))) {
    const saved = await files.saveDrawing(active.path, data);
    titleFromFile();
    return saved;
  }
  const extension = request.suggestedName && extensionOf(request.suggestedName) === 'excalidraw'
    ? 'excalidraw' : 'rbbt';
  const filename = await filenameForSave(
    'Save drawing',
    { name: extension === 'excalidraw' ? 'Excalidraw drawing' : 'FrogSketch drawing', extensions: [extension] },
    path.join(active ? path.dirname(active.path) : app.getPath('documents'), suggestedFilename(request.suggestedName || active?.name, 'Untitled', extension)),
  );
  if (!filename) return null;
  const saved = await files.saveDrawing(filename, data);
  titleFromFile();
  return saved;
}

async function exportImage(request: Parameters<DesktopBridge['exportImage']>[0]): ReturnType<DesktopBridge['exportImage']> {
  const data = bytes(request?.data);
  const format: ExportFormat = request.format;
  if (!Object.hasOwn(exportFormats, format)) throw new Error('Choose PNG, SVG, or PDF.');
  const name = exportFormats[format];
  const active = files.activeFile;
  const filename = await filenameForSave(
    `Export ${name}`,
    { name, extensions: [format] },
    path.join(active ? path.dirname(active.path) : app.getPath('documents'), suggestedFilename(request.suggestedName || active?.name, 'Untitled', format)),
  );
  if (!filename) return null;
  await writeAtomic(filename, data);
  return { name: path.basename(filename), path: filename };
}

async function pickImage(): ReturnType<DesktopBridge['pickImage']> {
  const chosen = await dialog.showOpenDialog(windowForDialog(), {
    title: 'Insert image', defaultPath: app.getPath('pictures'), properties: ['openFile'],
    filters: [{ name: 'Images', extensions: Object.keys(imageFormats) }],
  });
  const [filename] = chosen.filePaths;
  if (chosen.canceled || !filename) return null;
  const mimeType = imageFormats[extensionOf(filename)];
  if (!mimeType) throw new Error('Unsupported image format.');
  return { name: path.basename(filename), mimeType, data: new Uint8Array(await readFile(filename)) };
}

async function copy(contents: ClipboardContents): Promise<void> {
  const items: Record<string, string | Blob> = {};
  if (contents?.png !== undefined) {
    items['image/png'] = new Blob([Uint8Array.from(bytes(contents.png))], { type: 'image/png' });
  }
  if (typeof contents?.text === 'string') items['text/plain'] = contents.text;
  if (typeof contents?.drawing === 'string') {
    items[drawingMime] = new Blob([contents.drawing], { type: drawingMime.slice(4) });
  }
  if (Object.keys(items).length === 0) throw new Error('There is nothing to copy.');
  await clipboard.write([new ClipboardItem(items)]);
}

async function readClipboard(): Promise<ClipboardContents> {
  const result: ClipboardContents = {};
  for (const item of await clipboard.read()) {
    if (item.types.includes(drawingMime) && result.drawing === undefined) {
      result.drawing = await (await item.getType(drawingMime)).text();
    }
    if (item.types.includes('image/png') && result.png === undefined) {
      result.png = new Uint8Array(await (await item.getType('image/png')).arrayBuffer());
    }
    if (item.types.includes('text/plain') && result.text === undefined) {
      result.text = await (await item.getType('text/plain')).text();
    }
  }
  return result;
}

function assertLocalRequest(url: string): boolean {
  if (url.startsWith('data:') || url.startsWith('blob:')) return true;
  if (!url.startsWith('file:')) return false;
  try {
    const relative = path.relative(rendererDirectory, fileURLToPath(url));
    return !relative.startsWith('..') && !path.isAbsolute(relative);
  } catch {
    return false;
  }
}

function registerServices(): void {
  const codex = new CodexService({ version: app.getVersion(), openLogin: (url) => shell.openExternal(url) });
  handle('open', openDrawing);
  handle('activate-drawing', async (id: string | null) => {
    await files.activateDrawing(id);
    titleFromFile();
  });
  handle('save', saveDrawing);
  handle('save-library', async (request: Parameters<DesktopBridge['saveLibrary']>[0]) => {
    const data = bytes(request?.data);
    const filename = await filenameForSave(
      'Export library',
      { name: 'Excalidraw library', extensions: ['excalidrawlib'] },
      path.join(app.getPath('documents'), 'Library.excalidrawlib'),
    );
    if (!filename) return null;
    await writeAtomic(filename, data);
    return { name: path.basename(filename), path: filename };
  });
  handle('recent', () => files.listRecents());
  handle('save-recovery', (record: Parameters<DesktopBridge['saveRecovery']>[0], fileId: string | null) => {
    if (record && typeof record.dirty !== 'boolean') throw new Error('Invalid recovery entry.');
    return files.saveRecovery(record === null ? null : { data: bytes(record?.data), dirty: record.dirty }, fileId);
  });
  handle('load-recovery', () => files.loadRecovery());
  handle('pick-image', pickImage);
  handle('export', exportImage);
  handle('clipboard-write', copy);
  handle('clipboard-read', readClipboard);
  handle('confirm-discard', async () => {
    const answer = await dialog.showMessageBox(windowForDialog(), {
      type: 'warning', title: 'Unsaved changes', message: 'Save this drawing before closing it?',
      buttons: ['Save', 'Discard', 'Cancel'], defaultId: 0, cancelId: 2, noLink: true,
    });
    return (['save', 'discard', 'cancel'] as const)[answer.response] ?? 'cancel';
  });
  handle('reveal', (id: string) => {
    const file = files.listRecents().find((entry) => entry.id === id);
    if (file) shell.showItemInFolder(file.path);
  });
  handle('open-link', async (value: unknown) => {
    const url = externalDrawingUrl(value);
    if (!url) throw new Error('Only HTTP and HTTPS links can open outside the drawing.');
    await shell.openExternal(url);
  });
  handle('listen-open', () => {
    listeningForOpen = true;
    deliverIngress();
  });
  handle('listen-close', () => {
    listeningForClose = true;
  });
  handle('quit', () => {
    setImmediate(() => app.quit());
  });
  handle('complete-close', (decision: boolean) => {
    if (!awaitingClose) return;
    awaitingClose = false;
    if (decision !== true) return;
    allowClose = true;
    setImmediate(() => app.quit());
  });
  handle('codex-connect', () => codex.connect());
  handle('codex-send', (request: CodexRequest) => codex.send(request));
  handle('codex-stop', () => codex.stop());
  handle('codex-disconnect', () => codex.disconnect());
  const unsubscribe = codex.subscribe((event) => editor?.webContents.send(prefix + 'codex-event', event));
  app.once('will-quit', () => {
    unsubscribe();
    void codex.disconnect().catch(() => {});
  });
}

function createWindow(): void {
  const window = new BrowserWindow({
    title: 'FrogSketch',
    icon: path.join(__dirname, 'icon.png'),
    width: 1440,
    height: 920,
    minWidth: 640,
    minHeight: 480,
    backgroundColor: '#f4f5f3',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      ...(testSession && { backgroundThrottling: false }),
    },
  });
  editor = window;
  titleFromFile();
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());
  window.on('close', (event) => {
    if (allowClose || !listeningForClose || window.webContents.isDestroyed()) return;
    event.preventDefault();
    if (awaitingClose) return;
    awaitingClose = true;
    window.webContents.send(prefix + 'close-request');
  });
  window.on('closed', () => {
    editor = null;
    listeningForOpen = false;
    listeningForClose = false;
  });
  void window.loadFile(rendererHtml).catch((error) => {
    dialog.showErrorBox('FrogSketch could not start', String(error));
    app.quit();
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  const argv = process.defaultApp ? process.argv.slice(2) : process.argv.slice(1);
  receiveArguments(argv, process.cwd());
  app.on('open-file', (event, filename) => {
    event.preventDefault();
    queueIngress(filename);
  });
  app.on('second-instance', (_event, args, directory) => {
    receiveArguments(args, directory);
    if (editor?.isMinimized()) editor.restore();
    editor?.focus();
  });
  void app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    session.defaultSession.webRequest.onBeforeRequest(({ url }, respond) => respond({ cancel: !assertLocalRequest(url) }));
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    await files.initialize();
    registerServices();
    createWindow();
  }).catch((error) => {
    dialog.showErrorBox('FrogSketch could not start', String(error));
    app.quit();
  });
  app.on('window-all-closed', () => app.quit());
}
