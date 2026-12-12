import { randomUUID } from 'node:crypto';
import { access, chmod, mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import type { DrawingFile, OpenedDrawing, RecoveredDrawing } from './api';

type DrawingState = {
  activePath: string | null;
  recentPaths: string[];
  recovery?: { base64: string; dirty: boolean };
};

const emptyState: DrawingState = { activePath: null, recentPaths: [] };
const drawingExtensions = new Set(['.rbbt', '.excalidraw', '.json', '.png', '.svg', '.excalidrawlib']);

export async function writeAtomic(filename: string, data: string | Uint8Array): Promise<void> {
  let target = filename;
  let permissions = 0o600;
  try {
    target = await realpath(filename);
    const existing = await stat(target);
    if (!existing.isFile()) throw new Error('Choose a file to replace.');
    await access(target, constants.W_OK);
    permissions = existing.mode & 0o777;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const temporary = path.join(path.dirname(target), `.frogsketch-${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, data, { flag: 'wx', mode: 0o600 });
    await chmod(temporary, permissions);
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true }).catch(() => {});
  }
}

export class DrawingStore {
  readonly #statePath: string;
  #state = emptyState;
  #handles = new Map<string, DrawingFile>();
  #pending = new Map<string, string>();
  #writes: Promise<unknown> = Promise.resolve();

  constructor(profile: string) {
    this.#statePath = path.join(profile, 'drawing-session.json');
  }

  async initialize(): Promise<void> {
    try {
      const record = JSON.parse(await readFile(this.#statePath, 'utf8'));
      if (!record || typeof record !== 'object') return;
      const validPath = (value: unknown): value is string =>
        typeof value === 'string' && path.isAbsolute(value) && drawingExtensions.has(path.extname(value).toLowerCase());
      this.#state = {
        activePath: validPath(record.activePath) ? record.activePath : null,
        recentPaths: Array.isArray(record.recentPaths) ? record.recentPaths.filter(validPath).slice(0, 10) : [],
        recovery: typeof record.recovery?.base64 === 'string' && typeof record.recovery?.dirty === 'boolean'
          ? { base64: record.recovery.base64, dirty: record.recovery.dirty }
          : undefined,
      };
    } catch (error) {
      if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  #ordered<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.#writes.then(operation);
    this.#writes = result.catch(() => {});
    return result;
  }

  get activeFile(): DrawingFile | null {
    return this.#state.activePath ? this.#file(this.#state.activePath) : null;
  }

  #file(filename: string): DrawingFile {
    const previous = this.#handles.get(filename);
    if (previous) return previous;
    const file = { id: randomUUID(), path: filename, name: path.basename(filename) };
    this.#handles.set(filename, file);
    return file;
  }

  async #commit(state: DrawingState): Promise<void> {
    await mkdir(path.dirname(this.#statePath), { recursive: true });
    await writeAtomic(this.#statePath, JSON.stringify(state));
    this.#state = state;
  }

  async readDrawing(filename: string): Promise<OpenedDrawing> {
    const resolved = path.resolve(filename);
    if (!drawingExtensions.has(path.extname(resolved).toLowerCase())) {
      throw new Error('Choose a FrogSketch or Excalidraw drawing.');
    }
    const data = await readFile(resolved);
    const file = this.#file(resolved);
    this.#pending.set(file.id, file.path);
    if (this.#pending.size > 32) {
      const oldest = this.#pending.keys().next().value;
      if (oldest) this.#pending.delete(oldest);
    }
    return { file, data: new Uint8Array(data) };
  }

  async #setActive(filename: string | null): Promise<void> {
    const recentPaths = filename
      ? [filename, ...this.#state.recentPaths.filter((recent) => recent !== filename)].slice(0, 10)
      : this.#state.recentPaths;
    await this.#commit({ activePath: filename, recentPaths });
  }

  activateDrawing(id: string | null): Promise<void> {
    return this.#ordered(async () => {
      if (id === null) {
        await this.#setActive(null);
        return;
      }
      const filename = this.#pending.get(id);
      if (!filename) throw new Error('Unknown drawing');
      await this.#setActive(filename);
      this.#pending.delete(id);
    });
  }

  saveRecovery(recovery: { data: Uint8Array; dirty: boolean } | null, fileId?: string | null): Promise<void> {
    return this.#ordered(async () => {
      if (fileId !== undefined && fileId !== (this.activeFile?.id ?? null)) return;
      await this.#commit({
        ...this.#state,
        recovery: recovery ? { base64: Buffer.from(recovery.data).toString('base64'), dirty: recovery.dirty } : undefined,
      });
    });
  }

  async loadRecovery(): Promise<RecoveredDrawing | null> {
    await this.#writes;
    const file = this.activeFile;
    const recovery = this.#state.recovery;
    if (file && !recovery?.dirty) {
      try {
        return { data: new Uint8Array(await readFile(file.path)), filename: file.name, dirty: false, file };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    return recovery ? { data: Uint8Array.from(Buffer.from(recovery.base64, 'base64')), filename: 'recovery.rbbt', dirty: recovery.dirty, file } : null;
  }

  saveDrawing(filename: string, data: Uint8Array): Promise<DrawingFile> {
    const resolved = path.resolve(filename);
    return this.#ordered(async () => {
      await writeAtomic(resolved, data);
      await this.#setActive(resolved);
      return this.#file(resolved);
    });
  }

  openRecent(id: string): Promise<OpenedDrawing> {
    const recent = this.listRecents().find((file) => file.id === id);
    if (!recent) return Promise.reject(new Error('Unknown recent drawing'));
    return this.readDrawing(recent.path);
  }

  listRecents(): DrawingFile[] {
    return this.#state.recentPaths.map((filename) => this.#file(filename));
  }
}
