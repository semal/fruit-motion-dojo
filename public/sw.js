/* eslint-disable no-restricted-globals */
// Fruit Motion Dojo PWA Service Worker
// 构建期 Vite 插件会自动注入实际缓存版本号与预缓存资源清单

const SHELL_CACHE_PREFIX = 'fruit-dojo-shell-';
const SHELL_CACHE_VERSION = '__SW_CACHE_VERSION__';
const SHELL_CACHE_NAME = `${SHELL_CACHE_PREFIX}${SHELL_CACHE_VERSION}`;
const MODEL_CACHE_NAME = 'fruit-dojo-models-v1';

const PRECACHE_URLS = /*__SW_PRECACHE_URLS__*/ [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.svg',
  './icons/icon-512.svg',
];

function toScopedUrl(relPath) {
  return new URL(relPath, self.registration.scope).href;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE_NAME)
      .then(async (cache) => {
        const urls = Array.from(new Set(PRECACHE_URLS.map(toScopedUrl)));
        await Promise.allSettled(
          urls.map(async (url) => {
            try {
              const req = new Request(url, { cache: 'reload' });
              const res = await fetch(req);
              if (res && res.ok) {
                await cache.put(url, res);
              }
            } catch {
              // 忽略个别可选资源在开发态缺失，保证安装不中断
            }
          }),
        );
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                key.startsWith(SHELL_CACHE_PREFIX) &&
                key !== SHELL_CACHE_NAME &&
                key !== MODEL_CACHE_NAME,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function isModelOrWasmRequest(url) {
  return (
    url.pathname.includes('/models/') ||
    url.pathname.endsWith('.task') ||
    url.pathname.endsWith('.wasm')
  );
}

function isStaticAppAsset(url) {
  return (
    url.pathname.includes('/assets/') ||
    url.pathname.includes('/icons/') ||
    url.pathname.endsWith('.webmanifest') ||
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.css') ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.png')
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  const sameOrigin = url.origin === self.location.origin;

  // 1. 页面导航：Network-First（快速更新）+ 离线自动回退到已缓存的 index.html
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && sameOrigin) {
            const copy = response.clone();
            void caches.open(SHELL_CACHE_NAME).then((cache) => {
              void cache.put(toScopedUrl('./index.html'), copy);
            });
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(SHELL_CACHE_NAME);
          const cachedExact = await cache.match(request, { ignoreSearch: true });
          if (cachedExact) return cachedExact;
          const cachedIndex = await cache.match(toScopedUrl('./index.html'));
          if (cachedIndex) return cachedIndex;
          const cachedRoot = await cache.match(toScopedUrl('./'));
          if (cachedRoot) return cachedRoot;
          return new Response('离线模式：请联网访问一次以完成应用缓存。', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        }),
    );
    return;
  }

  if (!sameOrigin) return;

  // 2. 自托管模型与 WASM 资源：尊重 no-store（由 modelLoader 自行管理版本化缓存），否则走 Cache-First
  if (isModelOrWasmRequest(url)) {
    if (request.cache === 'no-store') return;
    event.respondWith(
      caches.open(MODEL_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        const ct = (response.headers.get('content-type') || '').toLowerCase();
        if (response.ok && !ct.includes('text/html')) {
          await cache.put(request, response.clone());
        }
        return response;
      }),
    );
    return;
  }

  // 3. 构建产物（JS/CSS/Worker/Manifest/Icons）：Cache-First + 网络回填，保障离线秒开
  if (isStaticAppAsset(url)) {
    event.respondWith(
      caches.open(SHELL_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response && response.ok) {
          await cache.put(request, response.clone());
        }
        return response;
      }),
    );
  }
});
