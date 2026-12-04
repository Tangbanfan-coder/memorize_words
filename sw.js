// Service Worker：预缓存核心应用壳与初始词库，懒加载缓存离线兜底大词典，音频与 AI 接口走网络直连

const CACHE_NAME = "memorize-words-shell-v3";
const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./styles/main.css",
  "./assets/icon.svg",
  "./src/ui/app.js",
  "./src/core/models.js",
  "./src/core/db.js",
  "./src/services/audio.js",
  "./src/services/enricher.js",
  "./data/builtin-words.json"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // 跨域音频流与外部 API 不拦截，保持浏览器原生连接
  if (url.origin !== self.location.origin) return;

  // 离线大词典采用 Cache-First 懒缓存，首次点击导入后永久驻留本机
  if (url.pathname.endsWith("/data/offline-dict.json")) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((resp) => {
          if (resp.ok) {
            const clone = resp.clone();
            caches.open(CACHE_NAME).then((c) => c.put(request, clone));
          }
          return resp;
        });
      })
    );
    return;
  }

  // 应用壳采用 Stale-While-Revalidate，保证手机秒开且发版后自动静默更新
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((resp) => {
          if (resp.ok) {
            const clone = resp.clone();
            caches.open(CACHE_NAME).then((c) => c.put(request, clone));
          }
          return resp;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});
