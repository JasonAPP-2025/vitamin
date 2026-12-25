/* 维生素速查表 Service Worker · 版本 v1.3 */
const CACHE = 'vitamin-pwa-v1.3';
const ASSETS = [
  'index.html?v=1.3',
  'styles.css?v=1.3',
  'data.js?v=1.3',
  'app.js?v=1.3',
  'manifest.json?v=1.3',
  'icon-192.png?v=1.3',
  'icon-512.png?v=1.3'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(ASSETS))
  );
});

// 新版本先处于等待状态，由页面横幅提示后点击「立即更新」再激活
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(req, { cache: 'no-store' })
      .then(res => {
        if (res && res.ok) {
          const clean = new Request(url.origin + url.pathname, { method: 'GET' });
          caches.open(CACHE).then(cache => cache.put(clean, res.clone()));
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(req, { ignoreSearch: true });
        if (cached) return cached;
        return caches.match('index.html?v=1.3');
      })
  );
});
