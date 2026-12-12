import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

test('the desktop suite runs serially in one runner and delegates app launches to its fixture', async () => {
  const root = new URL('./', import.meta.url);
  const entries = (await readdir(root)).filter(name => name.endsWith('.e2e.ts'));
  const launchers = (await Promise.all(entries.map(async name => ({
    name,
    contents: await readFile(new URL(name, root), 'utf8'),
  })))).filter(entry => /\b_electron\b/.test(entry.contents)).map(entry => entry.name);
  assert.deepEqual(launchers, [], 'Individual tests must not launch extra Electron apps');
  const { scripts } = JSON.parse(await readFile(new URL('../package.json', root), 'utf8'));
  assert.match(scripts['test:e2e'], /^xvfb-run -a\b/);
  assert.match(scripts['test:e2e'], /--test-isolation=none\b/);
  assert.match(scripts['test:e2e'], /--test-concurrency=1\b/);
});
