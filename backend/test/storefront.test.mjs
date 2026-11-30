import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext, Script } from 'node:vm';
import { test } from 'node:test';

test('demo product cards preserve numeric actions and render names as text', async () => {
  const html = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
  const script = html.match(/<script>([\s\S]+)<\/script>/)[1];
  assert.doesNotThrow(() => new Script(script));
  const startup = script.slice(0, script.indexOf('function applyLanguage()'));
  const functions = script.slice(script.indexOf('function art('), script.indexOf('function fav('));
  const output = runInNewContext(startup + functions + `
    [card(seed[0]), card({ id: 101, art: 'bag', name: 'A < B', brand: 'A & B', price: 8 })];
  `, { localStorage: { getItem: () => null } });
  assert.match(output[0], /onclick="add\(1\)"/);
  assert.match(output[1], /onclick="fav\(101\)"/);
  assert.match(output[1], /A &lt; B/);
  assert.match(output[1], /A &amp; B/);
});
