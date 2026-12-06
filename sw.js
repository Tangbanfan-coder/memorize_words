// Service Worker：预缓存核心应用壳与初始词库，懒加载缓存离线兜底大词典，音频与 AI 接口走网络直连

const CACHE_NAME = "memorize-words-shell-v5";
const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./styles/main.css",
  "./assets/icon.svg",
  "./src/ui/app.js",
  "./src/ui/state.js",
  "./src/ui/home-view.js",
  "./src/ui/study-view.js",
  "./src/ui/quiz-view.js",
  "./src/ui/detail-sheet.js",
  "./src/ui/sheets.js",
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

  // 应用壳与词库采用 Network-First（附 cache: 'no-cache' ETag 协商）：
  // 联网时永远第一时间拿到最新发布的 HTML/JS/CSS，断网离线时无缝回退本地缓存
  event.respondWith(
    fetch(request, { cache: "no-cache" })
      .then((resp) => {
        if (resp && resp.ok) {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then((c) => c.put(request, clone));
        }
        return resp;
      })
      .catch(() => caches.match(request))
  );
});
