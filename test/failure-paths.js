"use strict";
/**
 * failure-paths.js — SW / records / totals 失败路径入仓测试（R10）
 *
 * 覆盖此前只有仓外探针测过的三块：
 *  · sw.js：mock caches/fetch + 假时钟真跑 install/activate/fetch handler，
 *    含部分预缓存缺失、离线回退、同代际窗口、?v= 强刷、未知路径不入缓存，
 *    以及 R3（二次导航不混搭代际）/R4（cache.put 挂起不丢响应、?v= 不污染
 *    规范缓存）的期望行为。
 *  · records.html：抽内联脚本真跑损坏存档，clamp 口径与 app 一致、
 *    速度减耗文案 -3%/级上限 -24%（R9）。
 *  · totals 分段落账失败（R1）：冲线段成就落盘失败、无尽段恢复，
 *    累计不得整段蒸发，下次结算补记且不重复计。
 *
 * 用法：node test/failure-paths.js
 */
const fs = require("fs"), path = require("path"), vm = require("vm");
const root = path.join(__dirname, "..");
const assert = (c, m) => { if (!c) { console.error("FAIL:", m); process.exit(1); } };
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

// ---------------------------------------------------------------- SW harness
function makeSW() {
  const handlers = {};
  const cacheStores = new Map(); // cacheName -> Map(key -> {status, text})
  let fetchImpl = () => Promise.reject(new Error("no fetch impl"));
  let putHangs = false;
  let now = 0, timerSeq = 0;
  const timers = [];
  const fakeSetTimeout = (fn, ms) => { const id = ++timerSeq; timers.push({ id, at: now + ms, fn }); return id; };
  const fakeClearTimeout = (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); };
  async function advance(ms) {
    const target = now + ms;
    for (;;) {
      await flush();
      timers.sort((a, b) => a.at - b.at || a.id - b.id);
      const due = timers.find((t) => t.at <= target);
      if (!due) break;
      timers.splice(timers.indexOf(due), 1);
      now = due.at;
      due.fn();
    }
    now = target;
    await flush();
  }
  const swHref = "https://example.test/game/sw.js";
  function cacheObj(name) {
    if (!cacheStores.has(name)) cacheStores.set(name, new Map());
    const store = cacheStores.get(name);
    return {
      async add(url) {
        const abs = new URL(url, swHref).href;
        const res = await fetchImpl({ url: abs, method: "GET", mode: "cors" });
        if (!res || res.status >= 400) throw new Error("precache " + res.status);
        store.set(abs, { status: res.status, text: await res.text() });
      },
      async put(key, response) {
        if (putHangs) return new Promise(() => {}); // Cache Storage 卡死
        store.set(key, { status: response.status, text: await response.text() });
      },
      async match(key) {
        const hit = store.get(key);
        return hit ? new Response(hit.text, { status: hit.status }) : undefined;
      },
      async keys() {
        return [...store.keys()].map((url) => ({ url }));
      },
    };
  }
  const caches = {
    open: async (name) => cacheObj(name),
    has: async (name) => cacheStores.has(name),
    keys: async () => [...cacheStores.keys()],
    delete: async (name) => cacheStores.delete(name),
    match: async (key) => {
      for (const store of cacheStores.values()) {
        const hit = store.get(key);
        if (hit) return new Response(hit.text, { status: hit.status });
      }
      return undefined;
    },
  };
  const liveClients = new Set();
  const self = {
    addEventListener: (t, f) => { handlers[t] = f; },
    location: { origin: "https://example.test", href: swHref },
    skipWaiting: async () => { self._skipped = true; },
    clients: {
      claim: async () => { self._claimed = true; },
      matchAll: async () => [...liveClients].map((id) => ({ id })),
      get: async (id) => liveClients.has(id) ? { id } : undefined,
    },
  };
  class FakeDate extends Date { static now() { return now; } }
  const g = {
    self, caches, URL, Response, Promise,
    console: { log() {}, warn() {}, error() {} }, // 预缓存失败 warn 是预期路径，不刷测试输出
    fetch: (req) => fetchImpl(req),
    setTimeout: fakeSetTimeout, clearTimeout: fakeClearTimeout,
    Date: FakeDate,
  };
  g.globalThis = g;
  vm.createContext(g);
  vm.runInContext(fs.readFileSync(path.join(root, "sw.js"), "utf8"), g);
  return {
    handlers, cacheStores, advance, flush, self, liveClients,
    setFetch(fn) { fetchImpl = fn; },
    setPutHangs(v) { putHangs = v; },
    async install() {
      const ev = { waitUntil(p) { this.p = p; } };
      handlers.install(ev);
      await ev.p; await flush();
      return ev;
    },
    async activate() {
      const ev = { waitUntil(p) { this.p = p; } };
      handlers.activate(ev);
      await ev.p; await flush();
      return ev;
    },
    fetchEvent(url, mode, clientId, opts) {
      opts = opts || {};
      const cid = clientId || "client-1";
      liveClients.add(cid);
      const ev = {
        request: { url, method: "GET", mode: mode || "cors" },
        clientId: cid,
        resultingClientId: opts.resultingClientId || cid,
        respondWith(p) { this.response = p; },
        // opts.waitUntilThrows：模拟事件已结束时 waitUntil 抛 InvalidStateError（T6）
        waitUntil(p) {
          if (opts.waitUntilThrows) throw new Error("InvalidStateError: waitUntil after event finished");
          this.waited = p;
        },
      };
      if (opts.resultingClientId) liveClients.add(opts.resultingClientId);
      handlers.fetch(ev);
      return ev;
    },
  };
}
const textRes = (text, status) => new Response(text, { status: status || 200 });
const pathnameOf = (req) => new URL(typeof req === "string" ? req : req.url).pathname;

async function swTests() {
  // 部分预缓存缺失：非核心 records.html 404 只丢它自己，install 仍完成
  let sw = makeSW();
  sw.setFetch(async (req) => pathnameOf(req).endsWith("records.html") ? textRes("not found", 404) : textRes("OLD:" + pathnameOf(req)));
  await sw.install();
  const allKeys = [...sw.cacheStores.values()].flatMap((s) => [...s.keys()]);
  assert(allKeys.some((k) => k.endsWith("index.html")), "SW: precache keeps index when one file 404s");
  assert(["scenery.js", "sprites.js", "effects.js"].every((f) => allKeys.some((k) => k.endsWith(f))),
    "SW: precache includes visual modules scenery/sprites/effects");
  assert(!allKeys.some((k) => k.endsWith("records.html")), "SW: failed non-core precache file absent, install not aborted");
  assert(sw.self._skipped === true, "SW: non-core precache failure still skipWaiting");

  // T6 核心文件预缓存失败：install 整体失败、不 skipWaiting（保留旧 SW），
  // 不装离线必坏版本、不 activate 删旧的好缓存
  for (const core of ["app.js", "index.html", "style.css", "achievements.js"]) {
    sw = makeSW();
    sw.setFetch(async (req) => pathnameOf(req).endsWith(core) ? textRes("not found", 404) : textRes("OLD:" + pathnameOf(req)));
    let rejected = false;
    try { await sw.install(); } catch (e) { rejected = true; }
    assert(rejected, "T6: core precache failure rejects install: " + core);
    assert(!sw.self._skipped, "T6: core precache failure does not skipWaiting: " + core);
  }

  // activate 只删自己前缀的旧缓存
  sw.cacheStores.set("arisu-christmas-marathon-v0", new Map());
  sw.cacheStores.set("other-project-v1", new Map());
  await sw.activate();
  assert(!sw.cacheStores.has("arisu-christmas-marathon-v0"), "SW: activate deletes own old cache");
  assert(sw.cacheStores.has("other-project-v1"), "SW: activate keeps other projects' caches");

  // 完整预缓存 OLD 代际，后续场景共用
  sw = makeSW();
  sw.setFetch(async (req) => textRes("OLD:" + pathnameOf(req)));
  await sw.install();

  // 离线导航回退缓存
  sw.setFetch(async () => { throw new Error("offline"); });
  let ev = sw.fetchEvent("https://example.test/game/index.html", "navigate");
  let res = await ev.response;
  assert(res.status === 200 && (await res.text()).includes("OLD:"), "SW: offline navigation falls back to cache");

  // 网络 500 回退缓存
  sw.setFetch(async () => textRes("server error", 500));
  ev = sw.fetchEvent("https://example.test/game/app.js");
  res = await ev.response;
  assert((await res.text()).includes("OLD:"), "SW: 5xx falls back to cache");

  // ?v= 强刷 404 透传，不回退旧缓存
  sw.setFetch(async () => textRes("not found", 404));
  ev = sw.fetchEvent("https://example.test/game/app.js?v=999");
  res = await ev.response;
  assert(res.status === 404, "SW: ?v= force-fresh 404 passthrough, no stale fallback");

  // 未知路径不入缓存：先 200 透传，断网后 503 而不是串体
  sw.setFetch(async () => textRes("api-data"));
  ev = sw.fetchEvent("https://example.test/game/api?x=1");
  res = await ev.response;
  assert((await res.text()) === "api-data", "SW: unknown path passthrough");
  await flush();
  sw.setFetch(async () => { throw new Error("offline"); });
  ev = sw.fetchEvent("https://example.test/game/api?x=1");
  res = await ev.response;
  assert(res.status === 503, "SW: unknown path not cached (503 offline, no cross-body)");

  // 同代际窗口：慢导航给旧 index，随后子资源纯缓存优先给旧 app（不发网络）
  sw = makeSW();
  sw.setFetch(async (req) => textRes("OLD:" + pathnameOf(req)));
  await sw.install();
  let appFetches = 0;
  sw.setFetch((req) => {
    if (pathnameOf(req).endsWith("app.js")) appFetches++;
    return new Promise(() => {}); // 网络挂起
  });
  ev = sw.fetchEvent("https://example.test/game/index.html", "navigate");
  await sw.advance(3000); // 网络超时 -> 缓存 index，开同代际窗口
  res = await ev.response;
  assert((await res.text()).includes("OLD:"), "SW: slow navigation serves cached index");
  ev = sw.fetchEvent("https://example.test/game/app.js");
  res = await ev.response;
  assert((await res.text()).includes("OLD:"), "SW: generation window serves cached app.js");
  assert(appFetches === 0, "SW: generation window does not hit network for subresource");

  // R3 二次导航不混搭：后台更新把 index 换新后，窗口内二次慢导航
  // 不得给新 index + 旧 app（同代际或整页新代际，二选一但不许混）
  sw = makeSW();
  sw.setFetch(async (req) => textRes("OLD:" + pathnameOf(req)));
  await sw.install();
  let releaseIndex;
  sw.setFetch((req) => pathnameOf(req).endsWith("index.html")
    ? new Promise((resolve) => { releaseIndex = () => resolve(textRes("NEW:/game/index.html")); })
    : new Promise(() => {}));
  ev = sw.fetchEvent("https://example.test/game/index.html", "navigate");
  await sw.advance(3000);
  res = await ev.response;
  assert((await res.text()).startsWith("OLD:"), "R3 setup: first slow navigation old index");
  releaseIndex(); // 后台更新完成
  await sw.flush(); await sw.advance(10);
  sw.setFetch(() => new Promise(() => {})); // 二次导航同样慢
  ev = sw.fetchEvent("https://example.test/game/index.html", "navigate");
  await sw.advance(3000);
  const index2 = await (await ev.response).text();
  ev = sw.fetchEvent("https://example.test/game/app.js");
  const app2 = await (await ev.response).text();
  assert(index2.split(":")[0] === app2.split(":")[0],
    "R3: second navigation same generation (index=" + index2 + " app=" + app2 + ")");

  // R4 cache.put 挂起不丢已到达的网络响应
  sw = makeSW();
  sw.setFetch(async (req) => textRes("OLD:" + pathnameOf(req)));
  await sw.install();
  sw.setPutHangs(true);
  sw.setFetch(async () => textRes("NEW:/game/app.js"));
  ev = sw.fetchEvent("https://example.test/game/app.js");
  await sw.advance(6000);
  res = await ev.response;
  assert(res.status === 200 && (await res.text()).startsWith("NEW:"),
    "R4: hanging cache.put does not discard arrived network response");

  // R4 ?v= 强刷不污染规范缓存：强刷拿到 V999 后，普通请求离线回退不得是 V999
  sw = makeSW();
  sw.setFetch(async (req) => textRes("OLD:" + pathnameOf(req)));
  await sw.install();
  sw.setFetch(async () => textRes("V999"));
  ev = sw.fetchEvent("https://example.test/game/app.js?v=999");
  res = await ev.response;
  assert((await res.text()) === "V999", "R4 setup: force-fresh serves fresh body");
  await flush(); await sw.advance(10);
  sw.setFetch(async () => { throw new Error("offline"); });
  ev = sw.fetchEvent("https://example.test/game/app.js");
  res = await ev.response;
  const fallback = await res.text();
  assert(fallback !== "V999", "R4: ?v= response does not pollute canonical cache: " + fallback);

  // S8 根缓存兜底 + 跨缓存影子（M9 变异守卫：cachedFallback 改回
  // caches.match 必须红）：index 条目缺失只剩根条目时离线导航 200；
  // 旧版缓存里有 ANCIENT app.js 且排在创建序前面，离线子资源仍给
  // 当前版 OLD，不被旧缓存影子
  sw = makeSW();
  sw.cacheStores.set("arisu-christmas-marathon-v9", new Map([
    ["https://example.test/game/app.js", { status: 200, text: "ANCIENT:/game/app.js" }],
    ["https://example.test/game/index.html", { status: 200, text: "ANCIENT:/game/index.html" }],
  ]));
  sw.setFetch(async (req) => textRes("OLD:" + pathnameOf(req)));
  await sw.install();
  const curName = [...sw.cacheStores.keys()].find((k) => k !== "arisu-christmas-marathon-v9");
  sw.cacheStores.get(curName).delete("https://example.test/game/index.html"); // 只剩根 "./" 条目
  sw.setFetch(async () => { throw new Error("offline"); });
  ev = sw.fetchEvent("https://example.test/game/index.html", "navigate", "client-root");
  res = await ev.response;
  assert(res.status === 200 && (await res.text()).includes("OLD:"),
    "S8: offline navigation served from root entry when index entry missing");
  ev = sw.fetchEvent("https://example.test/game/app.js", "cors", "client-other");
  res = await ev.response;
  const appBody = await res.text();
  assert(appBody.startsWith("OLD:") && !appBody.includes("ANCIENT"),
    "S8/M9: offline subresource reads own cache only, old cache does not shadow: " + appBody);

  // S9 漏法一：钉无过期——慢导航给旧 index 后等 16 秒（旧窗口 15 秒）
  // 乃至 10 分钟，子资源仍读快照旧版、不发网络，不混搭新版
  sw = makeSW();
  sw.setFetch(async (req) => textRes("OLD:" + pathnameOf(req)));
  await sw.install();
  let appFetches2 = 0;
  sw.setFetch((req) => {
    if (pathnameOf(req).endsWith("app.js")) appFetches2++;
    return new Promise(() => {}); // 网络挂起
  });
  ev = sw.fetchEvent("https://example.test/game/index.html", "navigate", "client-pin");
  await sw.advance(3000);
  res = await ev.response;
  assert((await res.text()).includes("OLD:"), "S9 setup: slow navigation old index");
  await sw.advance(16 * 1000);
  ev = sw.fetchEvent("https://example.test/game/app.js", "cors", "client-pin");
  res = await ev.response;
  assert((await res.text()).includes("OLD:"), "S9: subresource still pinned generation after 16s");
  await sw.advance(10 * 60 * 1000);
  ev = sw.fetchEvent("https://example.test/game/app.js", "cors", "client-pin");
  res = await ev.response;
  assert((await res.text()).includes("OLD:"), "S9: subresource still pinned generation after 10min");
  assert(appFetches2 === 0, "S9: pinned subresource never hits network");

  // S9 漏法二：跨 client 更新不被冻结丢弃——client-pin 钉住期间
  // client-2 拿到 NEW 并写主缓存，client-pin 仍读快照 OLD，
  // 新 client 离线读到的是已更新的 NEW（更新没被静默丢弃）
  sw.setFetch(async (req) => textRes("NEW:" + pathnameOf(req)));
  ev = sw.fetchEvent("https://example.test/game/index.html", "navigate", "client-2");
  res = await ev.response;
  assert((await res.text()).startsWith("NEW:"), "S9: other client navigation gets network NEW while peer pinned");
  ev = sw.fetchEvent("https://example.test/game/app.js", "cors", "client-2");
  res = await ev.response;
  assert((await res.text()).startsWith("NEW:"), "S9: other client subresource gets NEW");
  await flush(); await sw.advance(10); // 等 putIfOk 后台写入落盘
  ev = sw.fetchEvent("https://example.test/game/app.js", "cors", "client-pin");
  res = await ev.response;
  assert((await res.text()).includes("OLD:"), "S9: pinned client still reads snapshot OLD after peer update");
  sw.setFetch(async () => { throw new Error("offline"); });
  ev = sw.fetchEvent("https://example.test/game/app.js", "cors", "client-3");
  res = await ev.response;
  assert((await res.text()).startsWith("NEW:"),
    "S9: peer update persisted to main cache (not discarded by freeze)");

  // S9 漏法三：activate 换代不清钉——删旧版主缓存、保留活 client 的
  // gen 快照；主缓存换成 NEW 后钉住页子资源仍 OLD（模拟新 SW 接管，
  // 钉只认 gen 缓存存在、不认内存窗口）
  const genName = [...sw.cacheStores.keys()].find((k) => k.includes("gen-client-pin"));
  assert(genName, "S9 setup: gen snapshot cache exists for pinned client");
  sw.cacheStores.set("arisu-christmas-marathon-v0", new Map());
  await sw.activate();
  assert(!sw.cacheStores.has("arisu-christmas-marathon-v0"), "S9: activate still deletes old version cache");
  assert(sw.cacheStores.has(genName), "S9: activate keeps live client's gen snapshot");
  const mainName = [...sw.cacheStores.keys()].find((k) => !k.includes("gen-"));
  for (const [k, v] of sw.cacheStores.get(mainName)) {
    if (k.endsWith("app.js")) v.text = "NEW:/game/app.js";
  }
  sw.setFetch(async (req) => textRes("NEW:" + pathnameOf(req)));
  ev = sw.fetchEvent("https://example.test/game/app.js", "cors", "client-pin");
  res = await ev.response;
  assert((await res.text()).includes("OLD:"), "S9: pinned generation survives activate/main-cache swap");
  // client 关闭后 activate 清理其 gen（不无限泄漏）
  sw.liveClients.delete("client-pin");
  await sw.activate();
  assert(!sw.cacheStores.has(genName), "S9: activate prunes gen snapshot of closed client");

  // 拿到网络导航清钉：同一 client 刷新拿到 NEW 后子资源跟网络代际
  sw = makeSW();
  sw.setFetch(async (req) => textRes("OLD:" + pathnameOf(req)));
  await sw.install();
  sw.setFetch(() => new Promise(() => {}));
  ev = sw.fetchEvent("https://example.test/game/index.html", "navigate", "client-r");
  await sw.advance(3000);
  await ev.response;
  assert([...sw.cacheStores.keys()].some((k) => k.includes("gen-client-r")), "S9 setup: pinned before refresh");
  sw.setFetch(async (req) => textRes("NEW:" + pathnameOf(req)));
  ev = sw.fetchEvent("https://example.test/game/index.html", "navigate", "client-r");
  res = await ev.response;
  assert((await res.text()).startsWith("NEW:"), "S9: refresh navigation gets NEW");
  assert(![...sw.cacheStores.keys()].some((k) => k.includes("gen-client-r")), "S9: network navigation clears pin");
  ev = sw.fetchEvent("https://example.test/game/app.js", "cors", "client-r");
  res = await ev.response;
  assert((await res.text()).startsWith("NEW:"), "S9: subresource follows network generation after unpin");

  // T6 waitUntil 抛错不丢已到达响应（putIfOk + 后台 network 两处）
  sw = makeSW();
  sw.setFetch(async (req) => textRes("OLD:" + pathnameOf(req)));
  await sw.install();
  sw.setFetch(async () => textRes("NEW:/game/app.js"));
  ev = sw.fetchEvent("https://example.test/game/app.js", "cors", "client-w", { waitUntilThrows: true });
  res = await ev.response;
  assert(res.status === 200 && (await res.text()).startsWith("NEW:"),
    "T6: waitUntil InvalidStateError does not discard arrived response");
}

// ---------------------------------------------------------------- records
function recordsTests() {
  const html = fs.readFileSync(path.join(root, "records.html"), "utf8");
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert(m, "records: inline script found");
  const run = (storage, navigator) => {
    const els = {};
    const makeEl = (id) => ({
      id, textContent: "", innerHTML: "", style: {}, className: "", title: "",
      children: [], appendChild(c) { this.children.push(c); },
      _h: {}, addEventListener(t, f) { this._h[t] = f; },
    });
    const g = {
      console, JSON, Math, Number, String, isFinite,
      localStorage: { getItem: (k) => storage[k] || null },
      document: {
        getElementById: (id) => els[id] || (els[id] = makeEl(id)),
        createElement: () => makeEl("x"),
      },
      navigator: navigator || {}, location: { href: "https://example.test/game/records.html" },
      requestAnimationFrame: (f) => f(),
    };
    g.window = g;
    vm.createContext(g);
    vm.runInContext(m[1], g);
    return els;
  };
  // 损坏/超限存档 clamp 与 app 同口径（Q10）
  let els = run({ "arisu-marathon": JSON.stringify({
    best: 99999, points: 9999999, runs: 77, bestEndless: 4219, bestTime: 95.5,
    up: { stamina: 99, speed: 99, luck: 99 },
  }) });
  assert(String(els["best"].textContent) === "4219", "records: best clamped 4219: " + els["best"].textContent);
  assert(String(els["points"].textContent) === "999999", "records: points clamped: " + els["points"].textContent);
  assert(String(els["runs"].textContent) === "77", "records: runs shown");
  assert(String(els["total-lv"].textContent) === "23", "records: totalLv capped 23: " + els["total-lv"].textContent);
  assert(String(els["best-endless"].textContent) === "—", "records: bestEndless<=4219 shows dash");
  // R9 速度减耗文案与 app 一致（-3%/级、上限 -24%，Lv.8 显示 -24%）
  const gridHtml = els["upgrade-grid"].children.map((c) => c.innerHTML).join("\n");
  assert(gridHtml.includes("-24%") && gridHtml.includes("-3%/级") && !gridHtml.includes("-20%"),
    "R9: records speed drain text matches app (-3%/lv, cap -24%): " + gridHtml);
  // 坏 JSON 不崩、显示零值
  els = run({ "arisu-marathon": "not json{" });
  assert(String(els["best"].textContent) === "0", "records: corrupt save shows defaults");
  // S12 同族：存档为 "null"/非对象/up 非对象不抛、显示零值
  for (const bad of ["null", "123", "\"x\"", "[1,2]", "{\"best\":100,\"up\":\"x\"}", "{\"best\":100,\"up\":null}"]) {
    els = run({ "arisu-marathon": bad });
    assert(String(els["total-lv"].textContent) === "0",
      "records: non-object save/up shows defaults: " + bad);
  }
  // bestEndless 超限 clamp（S12 信息带同族口径，records 不显示 99999999）
  els = run({ "arisu-marathon": JSON.stringify({ best: 4219, bestEndless: 99999999, bestTime: 999999 }) });
  assert(String(els["best-endless"].textContent) === "999999 m",
    "records: bestEndless clamped: " + els["best-endless"].textContent);
  assert(String(els["best-time"].textContent) === "1666:39",
    "records: bestTime clamped: " + els["best-time"].textContent);
  // clipboard 同步抛错落失败文案（不只 promise reject）
  els = run({ "arisu-marathon": "{\"best\":100}" },
    { clipboard: { writeText() { throw new Error("denied"); } } });
  els["share-btn"]._h.click.call(els["share-btn"]);
  assert(String(els["share-btn"].textContent).includes("复制失败"),
    "records: clipboard sync throw shows failure text: " + els["share-btn"].textContent);
}

// ---------------------------------------------------------------- totals 失败
function totalsTests() {
  const load = (storage, failKeys) => {
    const g = {
      console, JSON, Math, Date, Number, String, Object, Array, isFinite,
      localStorage: {
        _: storage,
        getItem(k) { return this._[k] || null; },
        setItem(k, v) { if (failKeys.has(k)) throw new Error("quota"); this._[k] = v; },
        removeItem(k) { delete this._[k]; },
      },
    };
    g.window = g;
    vm.createContext(g);
    vm.runInContext(fs.readFileSync(path.join(root, "achievements.js"), "utf8"), g);
    g.eval = (e) => vm.runInContext(e, g);
    return g;
  };
  const ACH = "arisu-marathon-achievements";

  // 单段落盘失败：persisted=false、pointsTotal=0、主档不落盘；
  // 恢复后下一局结算时 pending 补记失败段（不蒸发、不双记）
  {
    const storage = {}, fail = new Set([ACH]);
    const g = load(storage, fail);
    const newly = g.eval("checkAchievements({dist: 1000, coins: 50, hits: 1, bestCombo: 3, milestones: 2})");
    assert(newly.persisted === false && newly.pointsTotal === 0, "totals: quota failure defers points");
    assert(!storage[ACH], "totals: failed segment not persisted to main key");
    fail.clear();
    g.eval("checkAchievements({dist: 500, coins: 10, hits: 2, bestCombo: 1, milestones: 1})");
    const t = g.eval("loadAchievements().totals");
    assert(t.runs === 2 && t.totalDist === 1500 && t.totalCoins === 60,
      "totals: failed segment backfilled at next settlement exactly once: " + JSON.stringify(t));
  }

  // R1 分段：冲线段落盘失败、无尽段恢复——4219 段累计不得蒸发
  {
    const storage = {}, fail = new Set([ACH]);
    const g = load(storage, fail);
    g.eval("checkAchievements({dist: 4219, coins: 230, hits: 0, bestCombo: 3, milestones: 6, finished: true, finishTimeSec: 100})");
    fail.clear();
    g.eval("checkAchievements({dist: 1883, coins: 35, runCoins: 265, bestCombo: 9, endlessDist: 6102, countRun: false})");
    let t = g.eval("loadAchievements().totals");
    assert(t.runs === 1, "R1: finish segment run counted after recovery: runs=" + t.runs);
    assert(t.totalDist === 6102, "R1: totalDist includes failed finish segment: " + t.totalDist);
    assert(t.totalCoins === 265, "R1: totalCoins includes failed finish segment: " + t.totalCoins);
    assert(t.bestDist === 6102 && t.bestCoins === 265, "R1: best values full-run");
    assert(t.bestCombo === 9, "R1/R12: endless bestCombo reaches totals: " + t.bestCombo);
    // 再跑一局正常结算：pending 已清，不重复补记
    g.eval("checkAchievements({dist: 500, coins: 10, hits: 2, bestCombo: 1, milestones: 1})");
    t = g.eval("loadAchievements().totals");
    assert(t.runs === 2 && t.totalDist === 6602 && t.totalCoins === 275,
      "R1: pending applied exactly once: " + JSON.stringify(t));
  }

  // R1 反向：冲线段成功、无尽段失败，下一局补记无尽增量
  {
    const storage = {}, fail = new Set();
    const g = load(storage, fail);
    g.eval("checkAchievements({dist: 4219, coins: 230, hits: 0, bestCombo: 3, milestones: 6, finished: true, finishTimeSec: 100})");
    fail.add(ACH);
    g.eval("checkAchievements({dist: 1883, coins: 35, runCoins: 265, endlessDist: 6102, countRun: false})");
    fail.clear();
    g.eval("checkAchievements({dist: 500, coins: 10, hits: 2, bestCombo: 1, milestones: 1})");
    const t = g.eval("loadAchievements().totals");
    assert(t.runs === 2 && t.totalDist === 6102 + 500 && t.totalCoins === 265 + 10,
      "R1: failed endless segment backfilled next settlement: " + JSON.stringify(t));
  }

  // M5/S10 跨刷新 pending：主 key quota、独立 pending key 写得进时，
  // 刷新（新 vm、同一 storage，内存份已丢）后下一局结算必须补记
  // 失败段且只补一次——删 pending 独立 key 写入的变异必须红
  {
    const storage = {}, fail = new Set([ACH]);
    let g = load(storage, fail);
    g.eval("checkAchievements({dist: 4219, coins: 230, hits: 0, bestCombo: 3, milestones: 6, finished: true, finishTimeSec: 100})");
    assert(storage[ACH + "-pending"], "M5: pending delta persisted to independent key on quota failure");
    fail.clear();
    g = load(storage, fail); // 模拟刷新：内存 pending 丢失，只剩独立 key
    g.eval("checkAchievements({dist: 500, coins: 10, hits: 2, bestCombo: 1, milestones: 1})");
    let t = g.eval("loadAchievements().totals");
    assert(t.runs === 2 && t.totalDist === 4719 && t.totalCoins === 240,
      "M5: pending backfilled after refresh exactly once: " + JSON.stringify(t));
    assert(!storage[ACH + "-pending"], "M5: pending key cleared after backfill");
    g = load(storage, fail); // 再刷新一局：不得重复补记
    g.eval("checkAchievements({dist: 500, coins: 10, hits: 2, bestCombo: 1, milestones: 1})");
    t = g.eval("loadAchievements().totals");
    assert(t.runs === 3 && t.totalDist === 5219 && t.totalCoins === 250,
      "M5: no double backfill on second refresh: " + JSON.stringify(t));
  }
}

// ---------------------------------------------------------------- music 失败
// S13/T3：音频入口永不抛错——AudioContext 构造抛错、localStorage 抛错、
// gain 抛错都不许吃启动/结算/按钮状态；构造失败后恢复可重试（不永久毒化）
function musicTests() {
  const loadMusic = (opts) => {
    opts = opts || {};
    const state = { constructions: 0, instances: [] };
    const param = () => ({ value: 0, setValueAtTime() {}, setTargetAtTime() {},
      exponentialRampToValueAtTime() {}, cancelScheduledValues() {} });
    class FakeAC {
      constructor() {
        state.constructions++;
        if (opts.acThrows && opts.acThrows()) throw new Error("AC boom");
        this.state = opts.ctxState || "running";
        this.currentTime = 0;
        this.sampleRate = 44100;
        this.destination = {};
        state.instances.push(this);
      }
      createGain() { return { gain: param(), connect() {} }; }
      createDynamicsCompressor() {
        return { threshold: param(), ratio: param(), attack: param(), release: param(), connect() {} };
      }
      createBiquadFilter() { return { type: "", frequency: param(), Q: param(), connect() {} }; }
      createBuffer(ch, len) { return { getChannelData: () => new Float32Array(len) }; }
      createOscillator() {
        return { type: "", frequency: param(), detune: param(), connect() {}, start() {}, stop() {} };
      }
      createBufferSource() { return { buffer: null, playbackRate: param(), connect() {}, start() {}, stop() {} }; }
      resume() { return Promise.resolve(); }
      close() { this.state = "closed"; }
    }
    const storage = Object.assign({}, opts.storage);
    const g = {
      console, Math, Date, Promise, Float32Array,
      AudioContext: FakeAC,
      localStorage: {
        getItem(k) { if (opts.storageThrows) throw new Error("ls boom"); return storage[k] || null; },
        setItem(k, v) { if (opts.storageThrows) throw new Error("ls boom"); storage[k] = v; },
      },
      setInterval: () => 1, clearInterval: () => {},
    };
    g.window = g;
    vm.createContext(g);
    vm.runInContext(fs.readFileSync(path.join(root, "music.js"), "utf8"), g);
    return { g, api: g.ArisuMusic, state, storage };
  };

  // AudioContext 构造抛错：全部入口不抛、返回失败值；恢复后可重试成功
  {
    let broken = true;
    const { api, g } = loadMusic({ acThrows: () => broken });
    assert(api.getContext() === null, "music: getContext null (no throw) when AC constructor throws");
    assert(api.getDestination() === null, "music: getDestination null when AC throws");
    assert(api.fanfare() === false && api.arpeggio(0) === false, "music: fanfare/arpeggio false when AC throws");
    g.startMusic(); g.stopMusic(); api.setMuted(true); api.setMuted(false);
    assert(api.isMuted() === false && api.isPlaying() === false, "music: start/stop/setMuted survive AC throw");
    broken = false;
    assert(api.getContext() !== null, "music: getContext retries after AC recovery (not poisoned)");
  }

  // localStorage 抛错：加载不死、isMuted/setMuted 不抛
  {
    const { api } = loadMusic({ storageThrows: true });
    assert(api.isMuted() === false, "music: isMuted false when localStorage throws at load");
    api.setMuted(true);
    assert(api.isMuted() === true, "music: setMuted works in memory when localStorage throws");
  }

  // 静音持久化 + 静音时 fanfare/arpeggio 不建 ctx
  {
    const { api, state } = loadMusic({ storage: { "arisu-marathon-muted": "1" } });
    assert(api.isMuted() === true, "music: muted persisted at load");
    assert(api.fanfare() === false && api.arpeggio(3) === false, "music: muted fanfare/arpeggio false");
    assert(state.constructions === 0, "music: muted one-shots do not build AudioContext");
  }

  // gain 抛错不挡取消静音恢复（S13：守卫守「有但坏」，不只守「没有」）
  {
    const { api, g } = loadMusic({});
    const master = api.getDestination();
    assert(master, "music setup: destination built");
    api.setMuted(true);
    g.startMusic(); // 静音开局只记意图
    assert(api.isPlaying() === false, "music: muted start does not schedule");
    master.gain.setTargetAtTime = () => { throw new Error("gain boom"); };
    api.setMuted(false); // gain 抛错被隔离，恢复段照常跑
    assert(api.isMuted() === false && api.isPlaying() === true,
      "music: setMuted(false) resumes despite gain throw");
    g.stopMusic();
    assert(api.isPlaying() === false, "music: stopMusic after gain throw");
  }

  // fanfare/arpeggio 节流与 suspended 不排音（防延迟补响）
  {
    const { api, state } = loadMusic({});
    assert(api.fanfare() === true, "music: fanfare schedules");
    assert(api.fanfare() === false, "music: fanfare throttled within 250ms");
    assert(api.fanfare("finish") === true, "music: finish fanfare bypasses throttle");
    state.instances[0].currentTime += 0.3;
    assert(api.fanfare() === true, "music: fanfare after throttle window");
    assert(api.arpeggio(0) === true, "music: arpeggio schedules");
    assert(api.arpeggio(1) === false, "music: arpeggio throttled within 90ms");
    state.instances[0].currentTime += 0.1;
    assert(api.arpeggio(1) === true, "music: arpeggio after throttle window");
  }
  {
    const { api } = loadMusic({ ctxState: "suspended" });
    assert(api.fanfare() === false && api.arpeggio(0) === false,
      "music: suspended ctx one-shots refuse (no delayed replay)");
  }
}

(async () => {
  await swTests();
  recordsTests();
  totalsTests();
  musicTests();
  console.log("FAILURE-PATHS OK");
})().catch((e) => { console.error("FAIL:", e && e.stack || e); process.exit(1); });
