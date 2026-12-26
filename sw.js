"use strict";
// 爱丽丝的圣诞马拉松 Service Worker：预缓存游戏文件，离线可玩。
// 更新游戏文件后把 CACHE_VERSION 数字 +1，旧缓存会在 activate 时清掉
// （只清自己前缀的缓存，绝不动同源其他项目的 Cache Storage）。
//
// 策略（N9+M5+Q4+Q5）：同源 GET 网络优先、缓存兜底。网络 3 秒未回先给
// 缓存、后台继续拉新版更新缓存（弱网/captive portal 不白屏）；网络失败或
// 4xx/5xx 时回退缓存（404 也不把错误页给玩家，有缓存用缓存）。
// 同代际（Q4+R3）：竞速决策按导航统一，不逐请求独立竞速——导航超时/失败
// 用了缓存（旧代际 HTML），随后 15 秒窗口内的已知子资源也优先缓存，
// 整页同代际；导航拿到网络新版则清窗口，子资源照常网络优先。窗口按
// clientId 分开记（一个标签页慢导航不串扰另一个标签页），只活在 SW
// 内存里，SW 重启即失效——子资源请求紧跟导航，窗口够用即可。
// 后台更新不拆代际（R3）：任一同代际窗口活跃期间冻结全部缓存写入，
// 且只有真正被 serve 的网络响应才写缓存——导航超时先给缓存后，后台
// 到达的新 HTML 只丢弃不入缓存，二次慢导航拿到的仍是旧 HTML + 旧
// 子资源，不会被自己的后台更新拆成新 HTML + 旧 JS。窗口内子资源
// 缓存缺失（预缓存部分失败）宁可 503 也不拿网络新版混搭旧 HTML。
// 超时有界（Q5+R4）：cache.match 竞速（1.5 秒），cache.put 不阻塞响应
// （先给网络响应、写入转 waitUntil 后台，挂起也不丢已到达的响应）；
// 网络与缓存都拿不到时总时限 6 秒到点给 503，不白屏到底。
// 强刷（Q5+R4）：带 ?v= 的已知路径请求尊重强刷语义——绝不回退旧缓存
// （4xx 透传、超时等网络、失败给 503 让问题可见），且响应不写规范
// 缓存条目（强刷/发版验证版本不污染所有人的离线缓存）；不受同代际
// 窗口影响。
// 只有 PRECACHE 清单内的已知静态路径才入缓存且剥 query（?v=9 不另存条目）；
// 未知 GET 不入缓存、query 不剥（id=1/id=2 绝不串体），只透传/兜底。
// 读缓存只读自己 CACHE_NAME（S8，不用搜全部缓存的 caches.match，旧版/
// 同源其他项目条目不影子当前版）；根路径与 index.html 互为离线兜底。
const CACHE_VERSION = "v11"; // v10：画面重构三模块 scenery/sprites/effects 入预缓存，顺带清 v9 旧条目
const NETWORK_TIMEOUT_MS = 3000;
const CACHE_TIMEOUT_MS = 1500;
const PUT_WAIT_MS = 5000; // R4：cache.put 后台写入的 waitUntil 上限，挂起不钉死 SW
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
  "./scenery.js",
  "./sprites.js",
  "./effects.js",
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

// 把 ok 的响应写入指定缓存 key（R4）：不阻塞响应——调用方先把网络响应
// 给页面，写入转 waitUntil 后台跑；cache.put 挂起（Cache Storage 卡死）
// 也不丢已到达的响应。waitUntil 本身竞速 PUT_WAIT_MS 封顶，put 永远
// 不 settle 也不会把 SW 钉死。shouldWrite 在真正 put 前再查一次
// （同代际窗口可能在 open 期间开启，R3 冻结）。put 失败（如 206）只吞。
function putIfOk(cacheKey, response, event, shouldWrite) {
  if (!response || response.status !== 200) return;
  let copy;
  try { copy = response.clone(); } catch (e) { return; }
  const put = caches
    .open(CACHE_NAME)
    .then((cache) => {
      if (shouldWrite && !shouldWrite()) return undefined;
      return cache.put(cacheKey, copy);
    })
    .catch(() => {});
  if (event && event.waitUntil) event.waitUntil(withTimeout(put, PUT_WAIT_MS));
}

// 离线且无缓存时的兜底响应：永远给一个真 Response，绝不 respondWith(undefined)。
function offlineResponse() {
  return new Response("离线中，且本地没有这份缓存。联网后再试一次吧。", {
    status: 503,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

// 同代际窗口（Q4+R3）：按 client 分开记截止时刻（clientId ->
// preferCacheUntil），一个标签页慢导航开的窗口不串扰另一个标签页。
// 只存内存——SW 被杀重启后窗口消失，最坏退回逐请求竞速，不会更差。
// 任一窗口活跃期间冻结全部缓存写入（cache 是跨 client 共享的，
// 别的 client 的网络更新同样会拆掉本 client 的旧代际）。
const generationWindows = new Map();
function pruneGenerationWindows(now) {
  for (const [key, until] of generationWindows) {
    if (until <= now) generationWindows.delete(key);
  }
}
function anyGenerationWindowActive() {
  pruneGenerationWindows(Date.now());
  return generationWindows.size > 0;
}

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
  const rootUrl = new URL("./", self.location.href);
  const rootPath = rootUrl.pathname;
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

  // 强刷（Q5+R4）：?v= 是发版强刷的通行写法，带它的已知路径请求绝不
  // 回退旧缓存——剥 query + 4xx 回退会把强刷吃掉，用户拿到旧版还无
  // 提示；响应也不写规范缓存条目（强刷版本不污染离线缓存，R4）。
  const forceFresh = isKnown && url.searchParams.has("v");
  const cacheable = mayCache && !forceFresh;

  // 本 client 的代际窗口 key：导航的子资源挂在 resultingClientId 下，
  // 二次导航的 clientId 是旧 client——两个 key 都查都记（R3 跨 client
  // 不串扰；id 都拿不到时退回共享桶，最坏等于旧全局窗口）。
  const clientKeys = [event.resultingClientId, event.clientId].filter(Boolean);
  const windowKeys = clientKeys.length ? clientKeys : ["__unknown__"];
  function ownWindowActive() {
    const now = Date.now();
    pruneGenerationWindows(now);
    return windowKeys.some((key) => (generationWindows.get(key) || 0) > now);
  }

  // 缓存兜底：先同 key，导航再退首页。S8：只读自己 CACHE_NAME 的缓存，
  // 绝不用 caches.match——它搜全部缓存、按创建序返回首个命中，activate
  // 未跑/失败时旧版（甚至同源其他项目）的条目会影子掉当前版，读写不对称。
  // 根路径与 index.html 是同一文档的两个预缓存 key：cacheKey 归一到
  // index，但预缓存逐个 catch 允许 index 缺失而 "./" 成功——兜底时两个
  // key 都试（index 在先：运行时写入只写 index，它更新），哪个存下了
  // 哪个就能离线开局，根条目不再白存。
  // Q5：缓存读取也竞速超时——Cache Storage 卡死（存储压力/损坏）时
  // 无界 await 会让 respondWith 永远 pending，有缓存也白屏；超时按无缓存处理。
  function cachedFallback() {
    if (forceFresh) return Promise.resolve(null);
    const keys = [cacheKey];
    if (isIndex || isNavigate) {
      for (const key of [indexUrl.href, rootUrl.href]) {
        if (!keys.includes(key)) keys.push(key);
      }
    }
    return withTimeout(
      caches
        .open(CACHE_NAME)
        .then(async (cache) => {
          for (const key of keys) {
            const cached = await cache.match(key);
            if (cached) return cached;
          }
          return null;
        })
        .catch(() => null),
      CACHE_TIMEOUT_MS
    );
  }

  // 同代际（Q4+R3）：本 client 导航刚用了缓存（旧代际 HTML）、窗口未
  // 过期时，已知子资源纯缓存——不发网络、不后台更新，整页同代际；
  // 缓存缺失（预缓存部分失败）宁可 503 也不拿网络新版混搭旧 HTML。
  // ?v= 强刷不受窗口影响。
  if (!isNavigate && isKnown && !forceFresh && ownWindowActive()) {
    event.respondWith(
      cachedFallback().then((cached) => cached || offlineResponse())
    );
    return;
  }
  event.respondWith(networkRace());

  // 只有真正被 serve 的网络响应才写缓存（R3）：导航超时先给缓存后，
  // 后台到达的新版只丢弃、不入缓存，二次慢导航仍是旧 HTML + 旧子
  // 资源；任一同代际窗口活跃期间冻结全部写入（跨 client 共享 cache）。
  // put 不阻塞响应（R4，见 putIfOk）。
  function serveNetworkResult(result) {
    if (result.cacheable && !anyGenerationWindowActive()) {
      putIfOk(cacheKey, result.response, event, () => !anyGenerationWindowActive());
    }
    return result.response;
  }

  // 网络优先竞速：3 秒内网络回来用网络（含其缓存兜底结果）；超时先给
  // 缓存、network 后台跑完但结果丢弃不入缓存（R3）；缓存也没有就等
  // 网络，但总时限到点给 503（Q5：网络挂起 + cache.match 挂起时不
  // 无限白屏）。
  function networkRace() {
    const startedAt = Date.now();
    // network 结果带标记：fromCache 表示最终给的是缓存（4xx/断网回退），
    // 导航据此决定要不要开同代际窗口；cacheable 表示 serve 时可写缓存
    const network = fetch(request)
      .then((response) => {
        if (response.status >= 400) {
          // 4xx/5xx：有缓存用缓存（部署路径写错也不全员看 404），没缓存才透传错误；
          // ?v= 强刷时 cachedFallback 恒 null，错误透传让问题可见
          return cachedFallback().then((cached) =>
            cached
              ? { response: cached, fromCache: true, cacheable: false }
              : { response, fromCache: false, cacheable: false }
          );
        }
        return { response, fromCache: false, cacheable };
      })
      .catch(() =>
        // 断网：回退缓存；未知路径/无缓存给 503 兜底，绝不 undefined
        cachedFallback().then((cached) =>
          cached
            ? { response: cached, fromCache: true, cacheable: false }
            : { response: offlineResponse(), fromCache: false, cacheable: false }
        )
      );
    // 后台 network 活到跑完（结果可能被丢弃，见 serveNetworkResult）；
    // waitUntil 封顶防网络挂起钉死 SW
    event.waitUntil(withTimeout(network.catch(() => {}), TOTAL_DEADLINE_MS + NETWORK_TIMEOUT_MS));

    return (async () => {
      const winner = await withTimeout(network, NETWORK_TIMEOUT_MS);
      if (winner) {
        noteGeneration(winner.fromCache);
        return serveNetworkResult(winner);
      }
      // 网络超时：有缓存先给缓存（导航则开同代际窗口），后台新版丢弃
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
        return serveNetworkResult(late);
      }
      return offlineResponse();
    })();
  }

  // 导航代际记账（按 client，R3）：用了缓存给本 client 开窗口（子资源
  // 跟缓存代际），拿到网络新版关本 client 窗口（子资源跟网络代际，
  // 且本 client 的写入不再被自己的窗口冻结）。子资源不记账。
  function noteGeneration(fromCache) {
    if (!isNavigate) return;
    if (fromCache) {
      const until = Date.now() + GENERATION_WINDOW_MS;
      windowKeys.forEach((key) => generationWindows.set(key, until));
    } else {
      windowKeys.forEach((key) => generationWindows.delete(key));
    }
  }
});
