import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after } from 'node:test';
import { _electron as electron, type ElectronApplication } from 'playwright';

type CaseOptions = {
  prepare?: (profile: string) => Promise<void>;
  timeout?: number;
};

const parkedEditor = 'data:text/html,<title>FrogSketch test session</title>';

async function startEditor() {
  if (process.env.FROGSKETCH_E2E_VIRTUAL_DISPLAY !== '1' || !process.env.DISPLAY || !process.env.XAUTHORITY) {
    throw new Error('Use npm run test:e2e to run FrogSketch on a private virtual display.');
  }
  const profile = await mkdtemp(path.join(tmpdir(), 'frogsketch-e2e-session-'));
  let app: ElectronApplication | undefined;
  try {
    const args = [`--user-data-dir=${profile}`, '--ozone-platform=x11', process.env.FROGSKETCH_E2E_APP ?? '.'];
    app = await electron.launch({
      args,
      env: {
        ...process.env, GDK_BACKEND: 'x11', XDG_SESSION_TYPE: 'x11', WAYLAND_DISPLAY: '',
        FROGSKETCH_USER_DATA: profile, FROGSKETCH_E2E_SESSION: profile,
      },
      timeout: 12_000,
    });
    const page = await app.firstWindow();
    await page.waitForURL(url => url.pathname.endsWith('/renderer/index.html'), { waitUntil: 'load', timeout: 12_000 });
    return { app, page, profile };
  } catch (error) {
    await app?.close().catch(() => {});
    await rm(profile, { force: true, recursive: true });
    throw error;
  }
}

let shared: ReturnType<typeof startEditor> | undefined;
let caseOpen = false;

after(async () => {
  const session = await shared?.catch(() => undefined);
  if (!session) return;
  try {
    await session.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await session.app.close();
  } finally {
    await rm(session.profile, { recursive: true, force: true });
  }
});

export async function openEditor(options: CaseOptions = {}) {
  if (caseOpen) throw new Error('Release the active editor case before starting another.');
  caseOpen = true;
  let profile: string | undefined;

  async function releaseProfile() {
    caseOpen = false;
    if (profile) await rm(profile, { recursive: true, force: true });
  }

  try {
    profile = await mkdtemp(path.join(tmpdir(), 'frogsketch-e2e-case-'));
    await options.prepare?.(profile);
    const { app, page } = await (shared ??= startEditor());
    const park = () => app.evaluate(({ BrowserWindow }, url) => BrowserWindow.getAllWindows()[0].loadURL(url), parkedEditor);
    await park();
    page.setDefaultTimeout(options.timeout ?? 4_000);
    await page.setViewportSize({ width: 1440, height: 920 });

    await app.evaluate(async ({ app: desktop }, userData) => {
      const mainFile = desktop.getAppPath() + '/dist/desktop/main.cjs';
      const requireMain = process.getBuiltinModule('module').createRequire(mainFile);
      const main = requireMain(mainFile) as typeof import('../../src/desktop/main');
      await main.loadEditorTestCase(userData);
    }, profile);
    await page.waitForURL(url => url.pathname.endsWith('/renderer/index.html'), { waitUntil: 'domcontentloaded' });

    let closed = false;
    return {
      app, page, profile, userData: profile,
      async close() {
        if (closed) return;
        closed = true;
        try { await park(); }
        finally { await releaseProfile(); }
      },
    };
  } catch (error) {
    await releaseProfile();
    throw error;
  }
}
