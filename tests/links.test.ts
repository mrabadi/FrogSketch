import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as links from '../src/core/links';

test('drawing links resolve to browser URLs or local object destinations', () => {
  assert.deepEqual(links.parseDrawingLink('HTTPS://example.test/look?q=draw#section'), {
    kind: 'external', url: 'https://example.test/look?q=draw#section',
  });
  assert.deepEqual(links.parseDrawingLink('#element=legacy%20id'), { kind: 'element', id: 'legacy id' });
  assert.deepEqual(links.parseDrawingLink('frogsketch://element/a%2Fb'), { kind: 'element', id: 'a/b' });
  assert.equal(links.elementLink('a/b'), '#element=a%2Fb');
});

test('unsupported and malformed links are never external launch destinations', () => {
  for (const link of [
    'javascript:alert(1)', 'file:///example.txt', 'data:text/plain,hello', '//example.test',
    'mailto:contact@example.test', '#element=', '#element=%EF',
    'http://', 'https://example.test/\nline',
  ]) {
    assert.equal(links.parseDrawingLink(link), null, link);
    assert.equal(links.externalDrawingUrl(link), null, link);
  }
  assert.equal(links.externalDrawingUrl('#element=valid'), null);
  assert.equal(links.externalDrawingUrl(undefined), null);
  assert.equal(links.externalDrawingUrl('http://example.test'), 'http://example.test/');
});
