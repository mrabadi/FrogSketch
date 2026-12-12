import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { chromium } from 'playwright';

const run = promisify(execFile);
const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const packageDirectory = path.resolve(process.argv[2] ?? `release/frogsketch-${version}-linux-x64`);
const evidence = path.resolve(process.argv[3] ?? 'test-results/desktop');
const scratch = await mkdtemp(path.join(tmpdir(), 'frogsketch-installed-'));
const children = new Set();
const profile = path.join(scratch, 'profile');
let log = '';
let connection;

function start(command, args, env = process.env) {
  const child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
  children.add(child);
  child.once('exit', () => children.delete(child));
  child.stdout.on('data', (data) => { log += data; });
  child.stderr.on('data', (data) => { log += data; });
  child.once('error', (error) => { log += String(error); });
  return child;
}

async function until(assertion, description, timeout = 10_000) {
  const deadline = Date.now() + timeout;
  let detail;
  do {
    try {
      const result = await assertion();
      if (result) return result;
    } catch (error) {
      detail = error.message;
    }
    await delay(80);
  } while (Date.now() < deadline);
  throw new Error(description + (detail ? ': ' + detail : ''));
}

async function isolatedDisplay() {
  const display = await until(async () => {
    const value = randomInt(150, 650);
    return access('/tmp/.X11-unix/X' + value).then(() => false, () => ':' + value);
  }, 'Could not select an isolated X11 display');
  const authority = path.join(scratch, 'test.Xauthority');
  await writeFile(authority, '');
  await run('xauth', ['-f', authority, 'add', display, 'MIT-MAGIC-COOKIE-1', randomBytes(16).toString('hex')]);
  start('Xephyr', [display, '-screen', '1470x990', '-nolisten', 'tcp', '-auth', authority]);
  const config = path.join(scratch, 'config');
  await mkdir(config, { recursive: true });
  await writeFile(path.join(config, 'user-dirs.dirs'), 'XDG_DOCUMENTS_DIR="' + scratch + '"\n');
  const env = {
    ...process.env,
    DISPLAY: display,
    XAUTHORITY: authority,
    GDK_BACKEND: 'x11',
    GTK_USE_PORTAL: '0',
    FROGSKETCH_USER_DATA: profile,
    XDG_DATA_HOME: path.join(scratch, 'XDG data'),
    XDG_CONFIG_HOME: config,
  };
  await until(() => run('xset', ['q'], { env }), 'Isolated X11 display did not start');
  return env;
}

const sendKeys = [
  'from ctypes import CDLL, c_char_p, c_int, c_uint, c_ulong, c_void_p',
  'import sys',
  'x11, xtst = CDLL("libX11.so.6"), CDLL("libXtst.so.6")',
  'x11.XOpenDisplay.restype = c_void_p',
  'display = x11.XOpenDisplay(None)',
  'if not display: raise SystemExit("Could not open the test display")',
  'x11.XStringToKeysym.argtypes, x11.XStringToKeysym.restype = [c_char_p], c_ulong',
  'x11.XKeysymToKeycode.argtypes, x11.XKeysymToKeycode.restype = [c_void_p, c_ulong], c_uint',
  'x11.XSetInputFocus.argtypes = [c_void_p, c_ulong, c_int, c_ulong]',
  'x11.XSync.argtypes = [c_void_p, c_int]',
  'xtst.XTestFakeKeyEvent.argtypes = [c_void_p, c_uint, c_int, c_ulong]',
  'xtst.XTestFakeMotionEvent.argtypes = [c_void_p, c_int, c_int, c_int, c_ulong]',
  'xtst.XTestFakeButtonEvent.argtypes = [c_void_p, c_uint, c_int, c_ulong]',
  'x11.XSetInputFocus(display, int(sys.argv[1], 16), 2, 0)',
  'def key(symbol, pressed):',
  '    code = x11.XKeysymToKeycode(display, x11.XStringToKeysym(symbol.encode()))',
  '    if not code: raise ValueError(symbol)',
  '    xtst.XTestFakeKeyEvent(display, code, pressed, 0)',
  'for chord in sys.argv[2:]:',
  '    if chord.startswith("click:"):',
  '        x, y = map(int, chord.split(":")[1:])',
  '        xtst.XTestFakeMotionEvent(display, 0, x, y, 0)',
  '        xtst.XTestFakeButtonEvent(display, 1, 1, 0)',
  '        xtst.XTestFakeButtonEvent(display, 1, 0, 0)',
  '        continue',
  '    keys = chord.split("+")',
  '    for symbol in keys: key(symbol, 1)',
  '    for symbol in reversed(keys): key(symbol, 0)',
  'x11.XSync(display, 0)',
].join('\n');

async function x11Window(env, title) {
  const { stdout } = await run('xwininfo', ['-root', '-tree'], { env });
  const line = stdout.split('\n').find((value) => value.includes('"' + title + '"'));
  return line?.match(/0x[\da-f]+/i)?.[0];
}

async function nativePath(page, env, title, filename) {
  const target = await until(() => x11Window(env, title), 'Native dialog did not appear: ' + title);
  const opening = title === 'Open drawing';
  await page.evaluate((value) => window.frogSketch.copy({ text: value }), opening ? filename : path.basename(filename));
  const keys = (chords) => run('/usr/bin/python3', ['-c', sendKeys, target, ...chords], { env });
  if (opening) await keys(['Control_L+l']);
  await keys(['Control_L+a']);
  await keys(['Control_L+v']);
  const { stdout } = await run('xwininfo', ['-id', target], { env });
  const position = (label) => Number(stdout.match(new RegExp(label + ':\\s*(-?\\d+)'))?.[1]);
  const x = position('Absolute upper-left X') + position('Width') - 49;
  const y = position('Absolute upper-left Y') + position('Height') - 23;
  assert.ok(Number.isFinite(x) && Number.isFinite(y), 'Could not locate native dialog confirmation');
  await keys(['click:' + x + ':' + y]);
  await until(async () => !(await x11Window(env, title)), 'Native dialog stayed open: ' + title);
}

async function draw(page, tool, x, y) {
  await page.getByRole('button', { name: tool, exact: true }).click();
  const box = await page.getByRole('application', { name: 'Drawing canvas' }).boundingBox();
  assert.ok(box);
  await page.mouse.move(box.x + x, box.y + y);
  await page.mouse.down();
  await page.mouse.move(box.x + x + 145, box.y + y + 100, { steps: 8 });
  await page.mouse.up();
}

async function command(page, menu, name) {
  await page.getByRole('button', { name: menu, exact: true }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

async function launchInstalled(installed, env) {
  const offset = log.length;
  const child = start(installed, ['--remote-debugging-port=0', '--enable-automation', '--xdg-portal-required-version=999'], env);
  const endpoint = await until(() => log.slice(offset).match(/DevTools listening on (ws:\/\/\S+)/)?.[1],
    'Installed app did not expose the test connection');
  connection = await chromium.connectOverCDP(endpoint);
  const context = connection.contexts()[0];
  const page = context.pages()[0] ?? await context.waitForEvent('page');
  page.setDefaultTimeout(12_000);
  const issues = [];
  page.on('pageerror', (error) => issues.push(error.message));
  return { child, page, issues };
}

async function quitInstalled({ child, page, issues }) {
  const exit = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));
  await command(page, 'File', 'Quit');
  const result = await Promise.race([exit, delay(7500, null, { ref: false })]);
  assert.deepEqual(result, { code: 0, signal: null });
  assert.deepEqual(issues, []);
  await connection.close().catch(() => {});
}

await mkdir(evidence, { recursive: true });
try {
  const env = await isolatedDisplay();
  await run(path.join(packageDirectory, 'install-user.sh'), [], { env });
  const installed = path.join(env.XDG_DATA_HOME, 'frogsketch/frogsketch');
  const desktop = path.join(env.XDG_DATA_HOME, 'applications/frogsketch.desktop');
  await run('desktop-file-validate', [desktop], { env });
  const first = await launchInstalled(installed, env);
  const { page } = first;
  const cdp = await connection.newBrowserCDPSession();
  const { arguments: commandLine } = await cdp.send('Browser.getBrowserCommandLine');
  assert.ok(commandLine.includes('--ozone-platform=x11'));
  assert.ok(!commandLine.includes('--no-sandbox'), 'Installed app should retain its Chromium sandbox');
  const title = await until(() => x11Window(env, 'FrogSketch'), 'Installed app did not open a native window');
  assert.ok(title);
  const properties = await run('xprop', ['-id', title, 'WM_CLASS'], { env });
  assert.match(properties.stdout, /frogsketch/i);
  const nativeIcon = await run('xprop', ['-id', title, '-f', '_NET_WM_ICON', '32c', '_NET_WM_ICON'], {
    env, maxBuffer: 8 * 1024 * 1024,
  });
  const iconSize = nativeIcon.stdout.split('=')[1]?.match(/\d+/g)?.slice(0, 2).map(Number);
  assert.deepEqual(iconSize, [512, 512], 'Native window should advertise the packaged frog icon');
  const mode = page.getByLabel('Drawing mode', { exact: true });
  assert.equal(await mode.inputValue(), 'professional');
  const fonts = await page.evaluate(async () => (await document.fonts.load('16px Excalifont', 'FrogSketch')).map(font => font.family));
  assert.ok(fonts.includes('Excalifont'), 'Offline Excalifont must load from the installed assets');

  await page.screenshot({ path: path.join(evidence, 'installed-startup.png') });
  await draw(page, 'Rectangle', 235, 170);
  await mode.selectOption('sketch');
  await draw(page, 'Diamond', 450, 270);
  assert.equal(await page.locator('[data-kind="rectangle"]').count(), 1);
  assert.equal(await page.locator('[data-kind="diamond"]').count(), 1);
  await page.getByRole('button', { name: 'Codex', exact: true }).click();
  const codex = page.getByRole('complementary', { name: 'Codex' });
  await codex.getByRole('button', { name: 'Connect', exact: true }).waitFor();
  await codex.getByRole('button', { name: 'Close Codex', exact: true }).click();
  await codex.waitFor({ state: 'detached' });
  const filename = path.join(scratch, 'Diagram.rbbt');
  await command(page, 'File', 'Save');
  await nativePath(page, env, 'Save drawing', filename);
  await until(() => readFile(filename), 'Save dialog did not write the drawing');
  const saved = JSON.parse(await readFile(filename, 'utf8')).scene.elements;
  assert.equal(saved.length, 2);
  assert.equal(saved[0].style.roughness, 0);
  assert.ok(saved[1].style.roughness > 0);

  await command(page, 'Edit', 'Copy');
  await page.getByText('Selection copied', { exact: true }).waitFor();
  const editableClip = await page.evaluate(() => window.frogSketch.readClipboard());
  assert.equal(JSON.parse(editableClip.drawing).scene.elements[0].kind, 'diamond');
  assert.equal(JSON.parse(editableClip.text).elements[0].type, 'diamond');

  await page.getByRole('button', { name: 'Convert', exact: true }).click();
  const conversion = page.getByRole('dialog', { name: 'Convert drawing style' });
  await conversion.getByLabel('Include').selectOption('drawing');
  const stylePreview = conversion.getByRole('img', { name: 'Drawing style preview' }).last();
  const versions = [];
  for (const modeName of ['professional', 'sketch']) {
    await conversion.getByLabel('Convert to').selectOption(modeName);
    assert.equal(await stylePreview.locator('[data-kind]').count(), 2);
    versions.push(await stylePreview.innerHTML());
  }
  assert.notEqual(versions[0], versions[1], 'Conversion previews should show different styles');
  await page.screenshot({ path: path.join(evidence, 'installed-convert.png') });
  await conversion.getByLabel('Include').selectOption('selection');
  assert.equal(await stylePreview.locator('[data-kind="diamond"]').count(), 1);
  await conversion.screenshot({ path: path.join(evidence, 'installed-diamond-conversion.png') });
  await conversion.getByLabel('Include').selectOption('drawing');
  await conversion.getByRole('button', { name: 'Convert', exact: true }).click();
  await page.getByText('Converted drawing style', { exact: true }).waitFor();
  await command(page, 'Edit', 'Undo');

  await page.getByRole('button', { name: 'Copy image', exact: true }).click();
  const clipboardCheck = [
    'import gi',
    'gi.require_version("Gtk", "3.0")',
    'from gi.repository import Gtk, Gdk',
    'image = Gtk.Clipboard.get(Gdk.SELECTION_CLIPBOARD).wait_for_image()',
    'if image is None: raise SystemExit("System clipboard contains no image")',
    'print(image.get_width(), image.get_height())',
  ].join('\n');
  const image = await until(() => run('/usr/bin/python3', ['-c', clipboardCheck], { env }), 'A second app could not paste the copied image');
  assert.match(image.stdout, /^\d+ \d+\r?\n$/);

  await page.getByRole('button', { name: 'Export', exact: true }).click();
  let preview = page.getByRole('dialog', { name: 'Export drawing' });
  await preview.getByRole('img', { name: 'Export preview' }).waitFor();
  await preview.getByLabel('Padding (px)', { exact: true }).fill('12');
  await page.screenshot({ path: path.join(evidence, 'installed-export.png') });
  let pdfPage;
  for (const [format, label, signature] of [['png', 'PNG image', 'PNG'], ['pdf', 'PDF document', '%PDF'], ['svg', 'SVG image', '<svg']]) {
    if (!(await preview.isVisible())) {
      await page.getByRole('button', { name: 'Export', exact: true }).click();
      preview = page.getByRole('dialog', { name: 'Export drawing' });
    }
    await preview.getByRole('button', { name: format.toUpperCase(), exact: true }).click();
    const outputPath = path.join(scratch, 'Export.' + format);
    await nativePath(page, env, 'Export ' + label, outputPath);
    const written = await until(() => readFile(outputPath), 'No ' + format + ' export was written');
    assert.ok(written.subarray(0, 160).includes(Buffer.from(signature)), 'Invalid ' + format + ' signature');
    if (format === 'pdf') {
      const info = (await run('/usr/bin/pdfinfo', [outputPath], { env })).stdout;
      assert.match(info, /^Pages:\s+1$/m);
      pdfPage = info.match(/^Page size:\s+(.+)$/m)?.[1];
      assert.ok(pdfPage, 'The exported PDF must have a page size');
      await writeFile(path.join(evidence, 'installed-pdfinfo.txt'), info);
    }
  }
  await page.keyboard.press('Escape');

  await command(page, 'File', 'New Canvas');
  await page.locator('[data-kind="rectangle"]').waitFor({ state: 'detached' });
  await command(page, 'File', 'Open…');
  await nativePath(page, env, 'Open drawing', filename);
  await page.locator('[data-kind="rectangle"]').waitFor();
  await command(page, 'File', 'New Canvas');
  await page.locator('[data-kind="rectangle"]').waitFor({ state: 'detached' });
  const mime = await run('gio', ['info', '--attributes=standard::content-type', filename], { env });
  assert.match(mime.stdout, /application\/vnd\.frogsketch\+json/);
  await run('gio', ['launch', desktop, filename], { env });
  await page.locator('[data-kind="rectangle"]').waitFor();
  assert.equal(await page.locator('[data-kind="diamond"]').count(), 1);
  await page.screenshot({ path: path.join(evidence, 'installed-editor.png') });

  await page.setViewportSize({ width: 820, height: 620 });
  for (const name of ['File', 'Export', 'Copy image', 'Codex']) {
    await page.getByRole('button', { name, exact: true }).waitFor({ state: 'visible' });
  }
  const compactSize = await page.evaluate(() => ({
    width: innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    overflow: [...document.querySelectorAll('.topbar, .topbar > *, .work-area')]
      .map(element => ({ className: element.className, right: Math.round(element.getBoundingClientRect().right) }))
      .filter(element => element.right > innerWidth),
  }));
  assert.ok(compactSize.scrollWidth <= compactSize.width, JSON.stringify(compactSize));
  await page.getByRole('button', { name: 'Codex', exact: true }).click();
  await codex.getByRole('button', { name: 'Connect', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Zoom to fit', exact: true }).click();
  await page.screenshot({ path: path.join(evidence, 'installed-compact.png') });
  await codex.getByRole('button', { name: 'Close Codex', exact: true }).click();
  await quitInstalled(first);

  const restarted = await launchInstalled(installed, env);
  await restarted.page.locator('[data-kind="diamond"]').waitFor();
  assert.equal(await restarted.page.locator('[data-kind="rectangle"]').count(), 1);
  assert.equal(await restarted.page.getByLabel('Drawing mode', { exact: true }).inputValue(), 'sketch');
  await quitInstalled(restarted);
  assert.doesNotMatch(log, /FATAL|Uncaught Exception|JavaScript error/);
  console.log(JSON.stringify({
    nativeWindow: title, clipboardImage: image.stdout.trim(), editableClipboard: true,
    exports: ['png', 'pdf', 'svg'], pdfPage, reopenedFromDesktopEntry: true, restoredAfterRestart: true,
    screenshots: evidence,
  }));
} finally {
  await connection?.close().catch(() => {});
  await Promise.all([...children].map((child) => new Promise((resolve) => {
    child.once('exit', resolve);
    child.kill('SIGTERM');
    const timer = setTimeout(resolve, 2000);
    timer.unref();
  })));
  await writeFile(path.join(evidence, 'installed-process.log'), log);
  await rm(scratch, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
}
