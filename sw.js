"use strict";
// 爱丽丝的圣诞马拉松 Service Worker：预缓存游戏文件，离线可玩。
// 更新游戏文件后把 CACHE_VERSION 数字 +1，旧缓存会在 activate 时清掉
// （只清自己前缀的缓存，绝不动同源其他项目的 Cache Storage）。
//
// 策略（N9）：同源 GET 一律网络优先、缓存兜底——导航和 JS/CSS 同代际，
// 发版首访不会再出现「新 HTML + 旧 JS」混搭。网络失败或 5xx 时回退缓存；
// 缓存 key 一律剥 query，?v=9 之类变体不另存条目、不污染缓存。
const CACHE_VERSION = "v6";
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

  // 缓存 key：剥 query（防 ?v= 变体污染）；根路径导航归一到 index key，
  // records 归一到自己的 key，绝不把战绩页/错误页写进首页缓存。
  let cacheKey = url.origin + url.pathname;
  if (isNavigate && isIndex) cacheKey = indexUrl.href;
  else if (isNavigate && isRecords) cacheKey = recordsUrl.href;
  // 未知导航路径不入缓存（防把任意 200 页存下来），但仍可读已有缓存兜底
  const mayCache = !isNavigate || isIndex || isRecords;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.status >= 500) {
          // 服务器 5xx：有缓存就用缓存，别把错误页直接给玩家；没缓存才透传错误
          return caches.match(cacheKey).then((cached) => cached || response);
        }
        if (mayCache) return putIfOk(cacheKey, response);
        return response;
      })
      .catch(() =>
        // 断网：回退同 key 缓存；未知路径/无缓存给 503 兜底，绝不 undefined
        caches.match(cacheKey).then((cached) => cached || offlineResponse())
      )
  );
});
