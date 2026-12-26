"use strict";
// 爱丽丝的圣诞马拉松 Service Worker：预缓存游戏文件，离线可玩。
// 更新游戏文件后把 CACHE_VERSION 数字 +1，旧缓存会在 activate 时清掉
// （只清自己前缀的缓存，绝不动同源其他项目的 Cache Storage）。
//
// 策略（N9+M5+Q4+Q5）：同源 GET 网络优先、缓存兜底。网络 3 秒未回先给
// 缓存、后台继续拉新版更新缓存（弱网/captive portal 不白屏）；网络失败或
// 4xx/5xx 时回退缓存（404 也不把错误页给玩家，有缓存用缓存）。
// 同代际（Q4）：竞速决策按导航统一，不逐请求独立竞速——导航超时/失败
// 用了缓存（旧代际 HTML），随后 15 秒窗口内的已知子资源也优先缓存
// （纯缓存优先、不后台更新，免得缓存被新版逐个换掉），整页同代际；
// 导航拿到网络新版则清窗口，子资源照常网络优先。窗口只活在 SW 内存里，
// SW 重启即失效——子资源请求紧跟导航，窗口够用即可。
// 超时有界（Q5）：cache.match 也竞速（1.5 秒），Cache Storage 卡死时
// 不无限挂；网络与缓存都拿不到时总时限 6 秒到点给 503，不白屏到底。
// 强刷（Q5）：带 ?v= 的已知路径请求尊重强刷语义——绝不回退旧缓存
// （4xx 透传、超时等网络、失败给 503 让问题可见），成功仍更新规范
// 缓存条目；也不受同代际窗口影响。
// 只有 PRECACHE 清单内的已知静态路径才入缓存且剥 query（?v=9 不另存条目）；
// 未知 GET 不入缓存、query 不剥（id=1/id=2 绝不串体），只透传/兜底。
const CACHE_VERSION = "v8"; // v8：Q4 同代际窗口 + Q5 超时有界/强刷，顺带清 v7 旧条目
const NETWORK_TIMEOUT_MS = 3000;
const CACHE_TIMEOUT_MS = 1500;
const TOTAL_DEADLINE_MS = 6000;
const GENERATION_WINDOW_MS = 15000;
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

// 同代际窗口（Q4）：导航用了缓存时记下截止时刻，窗口内已知子资源
// 优先缓存。只存内存——SW 被杀重启后窗口消失，最坏退回逐请求竞速，
// 不会比改之前更差。
let preferCacheUntil = 0;

// Promise 竞速超时：到点 resolve(null)，不 reject（调用方按「没拿到」处理）
function withTimeout(promise, ms) {
  let timer = null;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  return Promise.race([promise, timeout]).then((v) => {
    clearTimeout(timer);
    return v;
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

  // 强刷（Q5）：?v= 是发版强刷的通行写法，带它的已知路径请求绝不回退
  // 旧缓存——剥 query + 4xx 回退会把强刷吃掉，用户拿到旧版还无提示。
  const forceFresh = isKnown && url.searchParams.has("v");

  // 缓存兜底：先同 key，导航再退 index（未知导航路径/404 时至少给游戏首页）。
  // Q5：cache.match 也竞速超时——Cache Storage 卡死（存储压力/损坏）时
  // 无界 await 会让 respondWith 永远 pending，有缓存也白屏；超时按无缓存处理。
  function cachedFallback() {
    if (forceFresh) return Promise.resolve(null);
    return withTimeout(
      caches
        .match(cacheKey)
        .then((cached) => cached || (isNavigate ? caches.match(indexUrl.href) : null))
        .catch(() => null),
      CACHE_TIMEOUT_MS
    );
  }

  // 同代际（Q4）：导航刚用了缓存（旧代际 HTML）、窗口未过期时，已知
  // 子资源纯缓存优先——不发网络、不后台更新，整页同代际；缓存里没有
  // 才落到下面的网络竞速。?v= 强刷不受窗口影响。
  if (!isNavigate && isKnown && !forceFresh && Date.now() < preferCacheUntil) {
    event.respondWith(
      cachedFallback().then((cached) => cached || networkRace())
    );
    return;
  }
  event.respondWith(networkRace());

  // 网络优先竞速：3 秒内网络回来用网络（含其缓存兜底结果）；超时先给
  // 缓存、network 在后台继续更新；缓存也没有就等网络，但总时限到点
  // 给 503（Q5：网络挂起 + cache.match 挂起时不无限白屏）。
  function networkRace() {
    const startedAt = Date.now();
    // network 结果带标记：fromCache 表示最终给的是缓存（4xx/断网回退），
    // 导航据此决定要不要开同代际窗口
    const network = fetch(request)
      .then((response) => {
        if (response.status >= 400) {
          // 4xx/5xx：有缓存用缓存（部署路径写错也不全员看 404），没缓存才透传错误；
          // ?v= 强刷时 cachedFallback 恒 null，错误透传让问题可见
          return cachedFallback().then((cached) =>
            cached ? { response: cached, fromCache: true } : { response, fromCache: false }
          );
        }
        if (mayCache) {
          return putIfOk(cacheKey, response).then((r) => ({ response: r, fromCache: false }));
        }
        return { response, fromCache: false };
      })
      .catch(() =>
        // 断网：回退缓存；未知路径/无缓存给 503 兜底，绝不 undefined
        cachedFallback().then((cached) =>
          cached
            ? { response: cached, fromCache: true }
            : { response: offlineResponse(), fromCache: false }
        )
      );
    // 后台更新也要活到写完缓存：超时先给缓存时，network 仍在 waitUntil 里跑完
    event.waitUntil(network.catch(() => {}));

    return (async () => {
      const winner = await withTimeout(network, NETWORK_TIMEOUT_MS);
      if (winner) {
        noteGeneration(winner.fromCache);
        return winner.response;
      }
      // 网络超时：有缓存先给缓存（导航则开同代际窗口），network 后台继续
      const cached = await cachedFallback();
      if (cached) {
        noteGeneration(true);
        return cached;
      }
      // 没缓存：等网络到底，但不超过总时限——到点 503，不无限挂
      const remain = TOTAL_DEADLINE_MS - (Date.now() - startedAt);
      const late = remain > 0 ? await withTimeout(network, remain) : null;
      if (late) {
        noteGeneration(late.fromCache);
        return late.response;
      }
      return offlineResponse();
    })();
  }

  // 导航代际记账：用了缓存开窗口（子资源跟缓存代际），拿到网络新版
  // 关窗口（子资源跟网络代际）。子资源不记账，窗口只由导航决定。
  function noteGeneration(fromCache) {
    if (!isNavigate) return;
    preferCacheUntil = fromCache ? Date.now() + GENERATION_WINDOW_MS : 0;
  }
});
