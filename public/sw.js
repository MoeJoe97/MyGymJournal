importScripts('./sw-cache-policy.js');

const CACHE_NAME = 'mygymjournal-shell-v5';
const REQUIRED_SHELL = ['/', '/index.html', '/manifest.webmanifest', '/privacy.html', '/imprint.html', '/terms.html', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-maskable-512.png', '/icons/apple-touch-icon.png'];

function assetPathsFromHtml(html) {
  const paths = new Set();
  for (const match of html.matchAll(/(?:src|href)\s*=\s*["']([^"']+\.(?:js|css)(?:\?[^"']*)?)["']/gi)) {
    try {
      const url = new URL(match[1], self.location.origin);
      if (url.origin === self.location.origin && /\.(?:js|css)$/i.test(url.pathname)) paths.add(url.href);
    } catch { /* Ignore malformed or cross-origin references. */ }
  }
  return [...paths];
}

async function installAppShell() {
  await caches.delete(CACHE_NAME);
  const indexRequest = new Request(new URL('/index.html', self.location.origin), { cache: 'reload' });
  const indexResponse = await fetch(indexRequest);
  if (!self.MyGymJournalCachePolicy.isCacheableResponse(indexRequest, indexResponse, self.location.origin)) {
    throw new Error('The production application shell could not be fetched safely.');
  }
  const assetPaths = assetPathsFromHtml(await indexResponse.clone().text());
  const required = [...new Set([...REQUIRED_SHELL, ...assetPaths])];
  const cache = await caches.open(CACHE_NAME);
  try {
    const entries = await Promise.all(required.map(async (path) => {
      const request = new Request(new URL(path, self.location.origin), { cache: 'reload' });
      const response = path === '/index.html' ? indexResponse.clone() : await fetch(request);
      if (!self.MyGymJournalCachePolicy.isCacheableResponse(request, response, self.location.origin)) {
        throw new Error(`Required offline resource could not be cached: ${path}`);
      }
      return [request, response];
    }));
    await Promise.all(entries.map(([request, response]) => cache.put(request, response)));
  } catch (error) {
    await caches.delete(CACHE_NAME);
    throw error;
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(installAppShell());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith('mygymjournal-shell-') && key !== CACHE_NAME).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const appShell = await cache.match('/index.html') || await cache.match('/');
      if (appShell) return appShell;
      return fetch(request);
    })());
    return;
  }

  event.respondWith((async () => {
    try {
      const response = await fetch(request);
      if (self.MyGymJournalCachePolicy.isCacheableResponse(request, response, self.location.origin)) {
        const cacheWrite = caches.open(CACHE_NAME).then((cache) => cache.put(request, response.clone())).catch(() => undefined);
        event.waitUntil(cacheWrite);
      }
      return response;
    } catch {
      try {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(request);
        if (cached) return cached;
  if (request.mode === 'navigate') {
    // Keep the active worker's HTML paired with the assets it installed before a new worker activates.
          const appShell = await cache.match('/index.html') || await cache.match('/');
          if (appShell) return appShell;
        }
      } catch {
        return Response.error();
      }
      return Response.error();
    }
  })());
});
