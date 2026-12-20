import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const distRoot = new URL('../dist/', import.meta.url);
const html = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8');
const worker = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');

test('the built app shell contains every same-origin production JS and CSS asset', () => {
  const paths = [...html.matchAll(/(?:src|href)\s*=\s*["']([^"']+\.(?:js|css)(?:\?[^"']*)?)["']/gi)]
    .map(([, source]) => new URL(source, 'https://gym.example').pathname);

  assert.ok(paths.some((path) => path.endsWith('.js')));
  assert.ok(paths.some((path) => path.endsWith('.css')));
  for (const path of paths) assert.ok(existsSync(new URL(path.slice(1), distRoot)), `missing production asset ${path}`);
});

test('the complete precached shell exists in the production output', () => {
  const requiredShell = worker.match(/const REQUIRED_SHELL = \[(.*?)\];/s)?.[1];
  assert.ok(requiredShell, 'service worker must declare its required shell');
  const paths = [...requiredShell.matchAll(/'([^']+)'/g)].map(([, path]) => path);

  for (const path of paths) assert.ok(existsSync(new URL(path.slice(1), distRoot)), `missing shell resource ${path}`);
});
