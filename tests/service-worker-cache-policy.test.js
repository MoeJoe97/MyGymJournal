import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../public/sw-cache-policy.js';

const { isCacheableResponse } = globalThis.MyGymJournalCachePolicy;
const origin = 'https://gym.example';
const request = (url, method = 'GET') => ({ url, method });
const response = (overrides = {}) => ({ ok: true, redirected: false, type: 'basic', ...overrides });

test('allows successful same-origin GET responses', () => {
  assert.equal(isCacheableResponse(request(`${origin}/assets/app.js`), response(), origin), true);
});

test('rejects non-GET, cross-origin, and failed responses', () => {
  assert.equal(isCacheableResponse(request(`${origin}/assets/app.js`, 'POST'), response(), origin), false);
  assert.equal(isCacheableResponse(request('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword'), response(), origin), false);
  assert.equal(isCacheableResponse(request('https://cdn.example/app.js'), response(), origin), false);
  assert.equal(isCacheableResponse(request(`${origin}/assets/missing.js`), response({ ok: false }), origin), false);
});

test('rejects redirected SSO, API, Firebase, and credential-bearing responses', () => {
  assert.equal(isCacheableResponse(request(`${origin}/manifest.webmanifest`), response({ redirected: true }), origin), false);
  assert.equal(isCacheableResponse(request(`${origin}/api/profile`), response(), origin), false);
  assert.equal(isCacheableResponse(request(`${origin}/__/firebase/init.json`), response(), origin), false);
  assert.equal(isCacheableResponse(request(`${origin}/__/auth/handler`), response(), origin), false);
  assert.equal(isCacheableResponse(request(`${origin}/file?token=secret`), response(), origin), false);
});

test('the service worker discovers bundled assets and pins navigation to its installed shell', () => {
  const worker = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  assert.match(worker, /assetPathsFromHtml\(await indexResponse\.clone\(\)\.text\(\)\)/);
  assert.match(worker, /const required = \[\.\.\.new Set\(\[\.\.\.REQUIRED_SHELL, \.\.\.assetPaths\]\)\]/);
  assert.match(worker, /request\.mode === 'navigate'[\s\S]*?cache\.match\('\/index\.html'\)/);
  assert.match(worker, /mygymjournal-shell-v5/);
});
