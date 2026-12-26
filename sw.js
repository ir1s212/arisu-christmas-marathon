"use strict";
// 爱丽丝的圣诞马拉松 Service Worker：预缓存游戏文件，离线可玩。
// 更新游戏文件后把 CACHE_VERSION 数字 +1，旧缓存会在 activate 时清掉
// （只清自己前缀的缓存，绝不动同源其他项目的 Cache Storage）。
//
// 策略（N9+M5+Q4+Q5）：同源 GET 网络优先、缓存兜底。网络 3 秒未回先给
// 缓存、后台继续拉新版更新缓存（弱网/captive portal 不白屏）；网络失败或
// 4xx/5xx 时回退缓存（404 也不把错误页给玩家，有缓存用缓存）。
// 同代际（Q4+R3+S9）：竞速决策按导航统一，不逐请求独立竞速——导航
// 超时/失败用了缓存（旧代际 HTML），就把当前缓存整代快照进该 client
// 专属的 gen 缓存（钉代际），该页后续已知子资源只读快照，整页同代际；
// 导航拿到网络新版则清钉，子资源照常网络优先。钉没有时间窗口（旧版
// 15 秒窗口过期后子资源拿网络新版混搭旧 HTML，S9 漏法一），钉的存续
// 只看 gen 缓存是否存在——不活在 SW 内存里，SW 换代/重启、activate
// 删旧版缓存都不清钉（S9 漏法三；activate 只清已关闭 client 的 gen）。
// 快照隔离后主缓存写入不再冻结（旧版任一窗口活跃就冻结全部写入，
// 别的 client 的更新被静默丢弃，S9 漏法二）：其他 client 照常网络
// 优先并更新主缓存，钉住的页读自己的快照，互不拆代际。只有真正被
// serve 的网络响应才写主缓存（导航超时先给缓存后，后台到达的新
// HTML 只丢弃不入缓存，避免二次慢导航快照到新 HTML + 旧 JS 的
// 混合代际）。快照内子资源缺失（预缓存部分失败）宁可 503 也不拿
// 网络新版混搭旧 HTML。快照失败/超时则删半成品 gen、退回无钉
// （子资源读主缓存），导航本身照常给缓存 HTML，不为钉代际白屏。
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
const CACHE_VERSION = "v14"; // v14：去掉无尽结算里已不存在的单局饮料门槛提示，清 v13 旧条目
const NETWORK_TIMEOUT_MS = 3000;
const CACHE_TIMEOUT_MS = 1500;
const PUT_WAIT_MS = 5000; // R4：cache.put 后台写入的 waitUntil 上限，挂起不钉死 SW
const TOTAL_DEADLINE_MS = 6000;
const CACHE_PREFIX = "arisu-christmas-marathon-";
const GEN_CACHE_PREFIX = CACHE_PREFIX + "gen-"; // 每 client 一份代际快照，activate 不删（S9）
const MAX_GEN_CACHES = 6; // 快照约整站大小，封顶防多标签钉爆配额；超限删最旧的钉
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION;
// 核心文件（T6）：任一预缓存失败则 install 整体失败、保留旧 SW 重试——
// 装一个离线必坏的版本还把旧的好缓存 activate 删掉，比没装更糟。
// 其余模块（easter/music/theme/scenery/sprites/effects）app 都有缺失
// 回退，records/manifest 不影响开局，失败只丢自己。
const CORE_PRECACHE_URLS = ["./index.html", "./style.css", "./app.js", "./achievements.js"];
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
      // 逐个 add 并各自 catch 收集失败：非核心 URL 404 只丢它自己；
      // 核心文件（index/style/app/achievements）任一失败则 install
      // 整体 reject（T6）——旧 SW 继续服役，下次访问重试安装，
      // 不 skipWaiting、不 activate 删旧的好缓存。
      .then((cache) =>
        Promise.all(
          PRECACHE_URLS.map((url) =>
            cache.add(url).catch((err) => {
              console.warn("[sw] precache failed:", url, err);
              return url;
            })
          )
        )
      )
      .then((failed) => {
        const coreFailed = failed.filter((url) => url && CORE_PRECACHE_URLS.includes(url));
        if (coreFailed.length) throw new Error("core precache failed: " + coreFailed.join(","));
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then(async (keys) => {
        // 只删自己前缀的旧版本；同源其他项目（GitHub Pages 用户站）的
        // 缓存不碰。gen 代际快照不随换代删（S9：钉住的旧页还要读它），
        // 只清 client 已关闭的 gen（查不到 client 列表时宁可保留，
        // 靠 MAX_GEN_CACHES 封顶兜底）。
        let liveClientIds = null;
        try {
          const clients = await self.clients.matchAll({ includeUncontrolled: true });
          liveClientIds = new Set(clients.map((c) => c.id));
        } catch (e) { /* 保留全部 gen */ }
        await Promise.all(
          keys
            .filter((key) => {
              if (!key.startsWith(CACHE_PREFIX) || key === CACHE_NAME) return false;
              if (key.startsWith(GEN_CACHE_PREFIX)) {
                return liveClientIds !== null &&
                  !liveClientIds.has(key.slice(GEN_CACHE_PREFIX.length));
              }
              return true;
            })
            .map((key) => caches.delete(key))
        );
      })
      .then(() => self.clients.claim())
  );
});

// waitUntil 安全版（T6）：事件已结束/状态非法时 waitUntil 会抛
// InvalidStateError，绝不许它连带丢掉已到达的响应——抛错只吞，
// 后台写入最多被浏览器提前回收，不影响 respondWith。
function safeWaitUntil(event, promise) {
  try {
    if (event && event.waitUntil) event.waitUntil(promise);
  } catch (e) { /* 响应优先，后台任务可丢 */ }
}

// 主缓存写入代际戳：快照拷贝期间若有写入落盘，快照可能混代际，
// 靠戳变化重拷一次（见 snapshotGeneration）。
let cacheWriteEpoch = 0;

// 把 ok 的响应写入指定缓存 key（R4）：不阻塞响应——调用方先把网络响应
// 给页面，写入转 waitUntil 后台跑；cache.put 挂起（Cache Storage 卡死）
// 也不丢已到达的响应。waitUntil 本身竞速 PUT_WAIT_MS 封顶，put 永远
// 不 settle 也不会把 SW 钉死。put 失败（如 206）只吞。
// S9 后写入不再因同代际钉冻结：钉住的页读自己的 gen 快照。
function putIfOk(cacheKey, response, event) {
  if (!response || response.status !== 200) return;
  let copy;
  try { copy = response.clone(); } catch (e) { return; }
  const put = caches
    .open(CACHE_NAME)
    .then((cache) => cache.put(cacheKey, copy))
    .then(() => { cacheWriteEpoch++; })
    .catch(() => {});
  safeWaitUntil(event, withTimeout(put, PUT_WAIT_MS));
}

// 离线且无缓存时的兜底响应：永远给一个真 Response，绝不 respondWith(undefined)。
function offlineResponse() {
  return new Response("离线中，且本地没有这份缓存。联网后再试一次吧。", {
    status: 503,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

// 同代际钉（S9）：导航用了缓存 HTML，就把主缓存整代快照进该 client
// 专属的 gen 缓存；该页已知子资源只读快照。钉的存在 = gen 缓存存在，
// 不记内存、不设过期——SW 重启/换代后新 SW 照样认钉，activate 删
// 旧版主缓存也动不了快照。钉在该 client 下一次拿到网络导航时清除，
// client 关闭后由 activate 清理 + MAX_GEN_CACHES 封顶兜底。
function genCacheName(clientId) {
  return GEN_CACHE_PREFIX + clientId;
}

async function snapshotGeneration(clientId) {
  if (!clientId) return;
  const genName = genCacheName(clientId);
  // R8：超时竞速不取消拷贝，后台 put 会在 delete 后把残缺 gen 写回来
  // 成死钉。取消标志：超时后 copyOnce 每步检查并中止，中止方自删 gen。
  let cancelled = false;
  const copyOnce = async () => {
    const epochAtStart = cacheWriteEpoch;
    const source = await caches.open(CACHE_NAME);
    const gen = await caches.open(genName);
    const requests = await source.keys();
    for (const req of requests) {
      if (cancelled) { await caches.delete(genName).catch(() => {}); return false; }
      const res = await source.match(req.url);
      if (cancelled) { await caches.delete(genName).catch(() => {}); return false; }
      if (res) await gen.put(req.url, res);
    }
    if (cancelled) { await caches.delete(genName).catch(() => {}); return false; }
    return cacheWriteEpoch === epochAtStart;
  };
  try {
    // 拷贝期间主缓存被别的 client 更新过：重拷一次拿一致代际；
    // 仍在变就接受最新一份（有界，不为钉代际无限拖导航）。
    // 整体竞速 CACHE_TIMEOUT_MS：Cache Storage 卡死不许钉死导航，
    // 超时/失败删半成品 gen 退回无钉，HTML 照常给。
    const done = await withTimeout(
      (async () => { if (!(await copyOnce())) await copyOnce(); return true; })(),
      CACHE_TIMEOUT_MS
    );
    if (!done) {
      cancelled = true; // 先置取消，后台拷贝下一步自删；这里再删一次兜底
      await withTimeout(caches.delete(genName).catch(() => {}), CACHE_TIMEOUT_MS);
      return;
    }
    // 封顶：gen 快照按创建序删最旧的（不删刚建的这份）
    const keys = await caches.keys();
    const gens = keys.filter((k) => k.startsWith(GEN_CACHE_PREFIX) && k !== genName);
    for (const old of gens.slice(0, Math.max(0, gens.length + 1 - MAX_GEN_CACHES))) {
      await caches.delete(old).catch(() => {});
    }
  } catch (e) {
    cancelled = true;
    try { await caches.delete(genName); } catch (e2) { /* 无钉退回主缓存 */ }
  }
}

async function clearGeneration(clientId) {
  if (!clientId) return;
  try {
    await withTimeout(caches.delete(genCacheName(clientId)).catch(() => {}), CACHE_TIMEOUT_MS);
  } catch (e) { /* 残留 gen 靠封顶/activate 清理 */ }
}

async function hasGeneration(clientId) {
  if (!clientId || !caches.has) return false;
  try {
    return !!(await withTimeout(caches.has(genCacheName(clientId)).catch(() => false), CACHE_TIMEOUT_MS));
  } catch (e) {
    return false;
  }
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

  // 代际钉的 client：导航的子资源挂在 resultingClientId 下（新页 id），
  // 快照就钉在它名下；二次导航的 clientId 是旧页，拿到网络版时清旧
  // 页的钉。id 都拿不到时不钉（退回逐请求竞速，不用共享桶串扰全员）。
  const pinClientId = event.resultingClientId || event.clientId || null;

  // 缓存兜底：先同 key，导航再退首页。S8：只读自己 CACHE_NAME 的缓存，
  // 绝不用 caches.match——它搜全部缓存、按创建序返回首个命中，activate
  // 未跑/失败时旧版（甚至同源其他项目）的条目会影子掉当前版，读写不对称。
  // 根路径与 index.html 是同一文档的两个预缓存 key：cacheKey 归一到
  // index，但预缓存逐个 catch 允许 index 缺失而 "./" 成功——兜底时两个
  // key 都试（index 在先：运行时写入只写 index，它更新），哪个存下了
  // 哪个就能离线开局，根条目不再白存。
  // Q5：缓存读取也竞速超时——Cache Storage 卡死（存储压力/损坏）时
  // 无界 await 会让 respondWith 永远 pending，有缓存也白屏；超时按无缓存处理。
  function cachedFallback(cacheName) {
    if (forceFresh) return Promise.resolve(null);
    const keys = [cacheKey];
    if (isIndex || isNavigate) {
      for (const key of [indexUrl.href, rootUrl.href]) {
        if (!keys.includes(key)) keys.push(key);
      }
    }
    return withTimeout(
      caches
        .open(cacheName || CACHE_NAME)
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

  // 同代际（S9）：本 client 被 gen 快照钉住（导航用了缓存 HTML）时，
  // 已知子资源只读快照——不发网络、不看主缓存（主缓存可能已被别的
  // client 更新成新代际），整页同代际且无过期；快照缺失该文件宁可
  // 503 也不拿网络新版混搭旧 HTML。?v= 强刷不受钉影响。
  if (!isNavigate && isKnown && !forceFresh && event.clientId) {
    event.respondWith(
      hasGeneration(event.clientId).then((pinned) =>
        pinned
          ? cachedFallback(genCacheName(event.clientId)).then((cached) => cached || offlineResponse())
          : networkRace()
      )
    );
    return;
  }
  event.respondWith(networkRace());

  // 只有真正被 serve 的网络响应才写缓存（R3）：导航超时先给缓存后，
  // 后台到达的新版只丢弃、不入缓存，二次慢导航快照到的仍是旧
  // HTML + 旧子资源，不会被自己的后台更新拆代际。写入不再因钉
  // 冻结（S9）：别的 client 的更新照常落主缓存。
  // put 不阻塞响应（R4，见 putIfOk）。
  function serveNetworkResult(result) {
    if (result.cacheable) putIfOk(cacheKey, result.response, event);
    return result.response;
  }

  // 网络优先竞速：3 秒内网络回来用网络（含其缓存兜底结果）；超时先给
  // 缓存、network 后台跑完但结果丢弃不入缓存（R3）；缓存也没有就等
  // 网络，但总时限到点给 503（Q5：网络挂起 + cache.match 挂起时不
  // 无限白屏）。
  function networkRace() {
    const startedAt = Date.now();
    // network 结果带标记：fromCache 表示最终给的是缓存（4xx/断网回退），
    // 导航据此决定要不要钉代际快照；cacheable 表示 serve 时可写缓存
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
    // waitUntil 封顶防网络挂起钉死 SW，抛错不连带丢响应（T6）
    safeWaitUntil(event, withTimeout(network.catch(() => {}), TOTAL_DEADLINE_MS + NETWORK_TIMEOUT_MS));

    return (async () => {
      const winner = await withTimeout(network, NETWORK_TIMEOUT_MS);
      if (winner) {
        await noteGeneration(winner.fromCache);
        return serveNetworkResult(winner);
      }
      // 网络超时：有缓存先给缓存（导航则钉代际快照），后台新版丢弃
      const cached = await cachedFallback();
      if (cached) {
        await noteGeneration(true);
        return cached;
      }
      // 没缓存：等网络到底，但不超过总时限——到点 503，不无限挂
      const remain = TOTAL_DEADLINE_MS - (Date.now() - startedAt);
      const late = remain > 0 ? await withTimeout(network, remain) : null;
      if (late) {
        await noteGeneration(late.fromCache);
        return serveNetworkResult(late);
      }
      return offlineResponse();
    })();
  }

  // 导航代际记账（S9）：用了缓存 HTML，先把整代快照钉到新页
  // clientId 名下再给 HTML（子资源随后只读快照，不与别的 client
  // 的主缓存更新赛跑）；拿到网络新版则清旧页的钉。子资源不记账。
  // 快照/清钉失败都不阻塞导航（snapshotGeneration 内部已兜底）。
  async function noteGeneration(fromCache) {
    if (!isNavigate) return;
    if (fromCache) {
      await snapshotGeneration(pinClientId);
    } else {
      await clearGeneration(event.clientId);
      if (pinClientId !== event.clientId) await clearGeneration(pinClientId);
    }
  }
});
