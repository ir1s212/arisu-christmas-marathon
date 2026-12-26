"use strict";
// 爱丽丝的圣诞马拉松 Service Worker：预缓存游戏文件，离线可玩。
// 更新游戏文件后把 CACHE_VERSION 数字 +1，旧缓存会在 activate 时清掉
// （只清自己前缀的缓存，绝不动同源其他项目的 Cache Storage）。
const CACHE_VERSION = "v5";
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

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // 页面导航：先走网络拿最新版，断网时回退到对应页面的缓存。
  // 只缓存 index 本身（根路径或 index.html）到 index key，records.html
  // 缓存到它自己的 key，绝不把战绩页/错误页写进首页缓存。
  if (request.mode === "navigate") {
    const indexPath = new URL("./index.html", self.location.href).pathname;
    const rootPath = new URL("./", self.location.href).pathname;
    const recordsPath = new URL("./records.html", self.location.href).pathname;
    const isIndex = url.pathname === indexPath || url.pathname === rootPath;
    const isRecords = url.pathname === recordsPath;
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (isIndex) return putIfOk("./index.html", response);
          if (isRecords) return putIfOk("./records.html", response);
          return response; // 其他导航不入缓存
        })
        .catch(() => {
          if (isRecords) return caches.match("./records.html");
          if (isIndex) return caches.match("./index.html");
          return caches.match(request);
        })
    );
    return;
  }

  // 静态资源：stale-while-revalidate，先给缓存保证秒开/离线，后台更新。
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => putIfOk(request, response))
        .catch(() => cached);
      // 有缓存时也要 waitUntil 后台更新链，保证 put 真正写完才回收 SW
      if (cached) event.waitUntil(network.catch(() => {}));
      return cached || network;
    })
  );
});
