import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';

const run = promisify(execFile);

test('Linux package registers .rbbt and exposes a sandboxed FrogSketch launcher', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'frogsketch-package-'));
  try {
    const fakeRuntime = path.join(directory, 'runtime');
    await mkdir(path.join(fakeRuntime, 'resources'), { recursive: true });
    await writeFile(path.join(fakeRuntime, 'electron'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    await writeFile(path.join(fakeRuntime, 'chrome-sandbox'), '', { mode: 0o755 });
    await writeFile(path.join(directory, 'package.json'), '{"version":"1.2.3"}');
    for (const name of ['dist/desktop/main.cjs', 'dist/desktop/preload.cjs', 'dist/renderer/index.html', 'assets/icon.png']) {
      const filename = path.join(directory, name);
      await mkdir(path.dirname(filename), { recursive: true });
      await writeFile(filename, 'fixture');
    }
    await run(process.execPath, [
      path.resolve('scripts/package.mjs'), directory, fakeRuntime,
    ]);
    const release = path.join(directory, 'release');
    assert.ok((await stat(path.join(release, 'frogsketch-1.2.3-linux-x64.tar.gz'))).size > 0);
    const extract = path.join(directory, 'extracted');
    await run('dpkg-deb', ['--extract', path.join(release, 'frogsketch_1.2.3_amd64.deb'), extract]);
    const launcher = await readFile(path.join(extract, 'opt/frogsketch/frogsketch'), 'utf8');
    assert.match(launcher, /ozone-platform=x11/);
    assert.doesNotMatch(launcher, /--no-sandbox/);
    const desktop = await readFile(path.join(extract, 'usr/share/applications/frogsketch.desktop'), 'utf8');
    assert.match(desktop, /^Exec=frogsketch %f$/m);
    assert.match(desktop, /MimeType=application\/vnd.frogsketch\+json;/);
    const mime = await readFile(path.join(extract, 'usr/share/mime/packages/frogsketch.xml'), 'utf8');
    assert.match(mime, /pattern="\*\.rbbt"/);
    assert.equal((await stat(path.join(extract, 'opt/frogsketch/chrome-sandbox'))).mode & 0o7777, 0o4755);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
