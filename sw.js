"use strict";
// 爱丽丝的圣诞马拉松 Service Worker：预缓存游戏文件，离线可玩。
// 更新游戏文件后把 CACHE_VERSION 数字 +1，旧缓存会在 activate 时清掉
// （只清自己前缀的缓存，绝不动同源其他项目的 Cache Storage）。
//
// 策略（N9+M5）：同源 GET 网络优先、缓存兜底——导航和 JS/CSS 同代际，
// 发版首访不会再出现「新 HTML + 旧 JS」混搭。网络 3 秒未回先给缓存、
// 后台继续拉新版更新缓存（弱网/ captive portal 不白屏）；网络失败或
// 4xx/5xx 时回退缓存（404 也不把错误页给玩家，有缓存用缓存）。
// 只有 PRECACHE 清单内的已知静态路径才入缓存且剥 query（?v=9 不另存条目）；
// 未知 GET 不入缓存、query 不剥（id=1/id=2 绝不串体），只透传/兜底。
const CACHE_VERSION = "v7"; // v7：清掉 v6 时代未知 GET 污染进缓存的条目
const NETWORK_TIMEOUT_MS = 3000;
const CACHE_PREFIX = "arisu-christmas-marathon-";
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION;
const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./achievements.js",
  "./easter.js",
  "./music.js",
  "./theme.js",
  "./records.html",
  "./manifest.webmanifest",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      // 逐个 add 并各自 catch：任一 URL 404 只丢它自己，不让整个 SW 安装全灭
      .then((cache) =>
        Promise.all(
          PRECACHE_URLS.map((url) =>
            cache.add(url).catch((err) => {
              console.warn("[sw] precache failed:", url, err);
            })
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            // 只删自己前缀的旧版本；同源其他项目（GitHub Pages 用户站）的缓存不碰
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

// 把 ok 的响应写入指定缓存 key，并把 put 的 Promise 链 return 出去，
// 调用方 await 它，SW 不会在写入完成前被杀；put 失败（如 206）只吞不抛。
function putIfOk(cacheKey, response) {
  if (!response || response.status !== 200) return Promise.resolve(response);
  const copy = response.clone();
  return caches
    .open(CACHE_NAME)
    .then((cache) => cache.put(cacheKey, copy))
    .catch(() => {})
    .then(() => response);
}

// 离线且无缓存时的兜底响应：永远给一个真 Response，绝不 respondWith(undefined)。
function offlineResponse() {
  return new Response("离线中，且本地没有这份缓存。联网后再试一次吧。", {
    status: 503,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const indexUrl = new URL("./index.html", self.location.href);
  const rootPath = new URL("./", self.location.href).pathname;
  const recordsUrl = new URL("./records.html", self.location.href);
  const isNavigate = request.mode === "navigate";
  const isIndex = url.pathname === indexUrl.pathname || url.pathname === rootPath;
  const isRecords = url.pathname === recordsUrl.pathname;
  // 已知静态路径 = PRECACHE 清单（根路径与 index.html 都在内）
  const knownPaths = new Set(
    PRECACHE_URLS.map((u) => new URL(u, self.location.href).pathname)
  );
  const isKnown = knownPaths.has(url.pathname);

  // 缓存 key：已知静态剥 query（防 ?v= 变体污染），根导航归一 index、
  // records 归一自己的 key；未知路径保留完整 URL（含 query）只作读取兜底，
  // 绝不写入——未知 GET 不入缓存，id=1 永远拿不到 id=2 的体。
  let cacheKey;
  if (isIndex) cacheKey = indexUrl.href;
  else if (isRecords) cacheKey = recordsUrl.href;
  else if (isKnown) cacheKey = url.origin + url.pathname;
  else cacheKey = url.href;
  const mayCache = isKnown;

  // 缓存兜底：先同 key，导航再退 index（未知导航路径/404 时至少给游戏首页）
  function cachedFallback() {
    return caches
      .match(cacheKey)
      .then((cached) => cached || (isNavigate ? caches.match(indexUrl.href) : null));
  }

  const network = fetch(request)
    .then((response) => {
      if (response.status >= 400) {
        // 4xx/5xx：有缓存用缓存（部署路径写错也不全员看 404），没缓存才透传错误
        return cachedFallback().then((cached) => cached || response);
      }
      if (mayCache) return putIfOk(cacheKey, response);
      return response;
    })
    .catch(() =>
      // 断网：回退缓存；未知路径/无缓存给 503 兜底，绝不 undefined
      cachedFallback().then((cached) => cached || offlineResponse())
    );
  // 后台更新也要活到写完缓存：超时先给缓存时，network 仍在 waitUntil 里跑完
  event.waitUntil(network.catch(() => {}));

  event.respondWith(
    (async () => {
      let timer = null;
      const timeout = new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), NETWORK_TIMEOUT_MS);
      });
      const winner = await Promise.race([network, timeout]);
      clearTimeout(timer);
      if (winner) return winner; // 网络 3 秒内回来了（含其缓存兜底结果）
      // 超时：有缓存先给缓存，network 在后台继续更新；没缓存只能等网络到底
      const cached = await cachedFallback();
      return cached || network;
    })()
  );
});
