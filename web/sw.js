/**
 * Identika Web — Offline Service Worker (v2.1.1)
 *
 * Uses two separate caches:
 *   1. APP_CACHE    — versioned static app shell (HTML, CSS, JS, fonts, emblem)
 *   2. MODELS_CACHE — persistent cache for heavy immutable ML models & WASM runtimes
 *                     (edgeface_s_gamma_05.onnx, MediaPipe .task/.tflite/.wasm, ONNX Runtime WASM)
 *                     so minor UI updates never force re-downloading ~15+ MB of models.
 */

const APP_VERSION = '2.1.1';
const APP_CACHE = `identika-app-v${APP_VERSION}`;
const MODELS_CACHE = 'identika-models-v1';
const ACTIVE_ONNX_FILE = 'edgeface_s_gamma_05.onnx';

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css?v=2.1.1',
  './manifest.webmanifest',
  './assets/identika_emblem.jpg',
  './assets/manrope.ttf',
  './assets/inter.ttf',
  './js/theme-init.js?v=2.1.1',
  './js/app.js?v=2.1.1',
  './js/engine/imageUtil.js?v=2.1.1',
  './js/engine/arcFaceEmbedder.js?v=2.1.1',
  './js/engine/faceEngine.js?v=2.1.1',
  './js/engine/cardExporter.js?v=2.1.1',
  './js/engine/historyStore.js?v=2.1.1',
  './js/engine/analytics.js?v=2.1.1',
];

const IMMUTABLE_MODEL_RE = /\.(onnx|tflite|task|wasm|ttf|woff2)(\?|$)/i;
const PINNED_CDN_HOSTS = new Set([
  'cdn.jsdelivr.net',
  'storage.googleapis.com',
]);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(APP_CACHE).then(async (cache) => {
      // Precache resiliently so one slow asset never aborts Service Worker installation
      await Promise.allSettled(
        APP_SHELL_ASSETS.map(async (assetUrl) => {
          const res = await fetch(assetUrl, { cache: 'reload' });
          if (res.ok && res.status === 200) {
            await cache.put(assetUrl, res);
          }
        })
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('identika-app-') && key !== APP_CACHE)
          .map((key) => caches.delete(key))
      );

      // Remove obsolete local .onnx models (e.g. w600k_mbf.onnx) from persistent MODELS_CACHE
      try {
        const modelsCache = await caches.open(MODELS_CACHE);
        const requests = await modelsCache.keys();
        await Promise.all(
          requests
            .filter((req) => {
              try {
                const { pathname } = new URL(req.url);
                return pathname.toLowerCase().endsWith('.onnx') && !pathname.endsWith(`/${ACTIVE_ONNX_FILE}`);
              } catch {
                return false;
              }
            })
            .map((req) => modelsCache.delete(req))
        );
      } catch {
        // Ignore cache cleanup errors
      }

      await self.clients.claim();
    })()
  );
});

function isCacheableResponse(res) {
  return Boolean(res && res.status === 200 && (res.type === 'basic' || res.type === 'cors'));
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (isCacheableResponse(response)) {
    cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

async function networkFirstHtml(request) {
  const cache = await caches.open(APP_CACHE);
  try {
    const response = await fetch(request);
    if (isCacheableResponse(response)) {
      cache.put('./index.html', response.clone()).catch(() => {});
    }
    return response;
  } catch {
    return (
      (await cache.match(request)) ||
      (await cache.match('./index.html')) ||
      (await cache.match('./')) ||
      new Response('Offline', { status: 503 })
    );
  }
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const fetchPromise = fetch(request)
    .then((response) => {
      if (isCacheableResponse(response)) {
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    })
    .catch(() => null);

  return cached || (await fetchPromise) || new Response('Offline', { status: 503 });
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  const sameOrigin = url.origin === self.location.origin;

  // 1. HTML navigations: Network-First so app updates appear immediately when online
  if (request.mode === 'navigate' || (sameOrigin && url.pathname.endsWith('/index.html'))) {
    event.respondWith(networkFirstHtml(request));
    return;
  }

  // 2. Heavy ML models, WASM runtimes, and fonts: Cache-First in persistent MODELS_CACHE
  if (IMMUTABLE_MODEL_RE.test(url.pathname)) {
    event.respondWith(cacheFirst(request, MODELS_CACHE));
    return;
  }

  // 3. Pinned CDN JS/WASM modules (ONNX Runtime Web, MediaPipe Tasks Vision, heic-to)
  if (!sameOrigin && PINNED_CDN_HOSTS.has(url.hostname)) {
    event.respondWith(cacheFirst(request, MODELS_CACHE));
    return;
  }

  // 4. Versioned local static assets (CSS/JS with ?v=...)
  if (sameOrigin && url.search.includes('v=')) {
    event.respondWith(cacheFirst(request, APP_CACHE));
    return;
  }

  // 5. Other same-origin assets (manifest, emblem, etc.)
  if (sameOrigin) {
    event.respondWith(staleWhileRevalidate(request, APP_CACHE));
  }
});
