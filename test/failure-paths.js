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
    };
  }
  const caches = {
    open: async (name) => cacheObj(name),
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
  const self = {
    addEventListener: (t, f) => { handlers[t] = f; },
    location: { origin: "https://example.test", href: swHref },
    skipWaiting: async () => { self._skipped = true; },
    clients: { claim: async () => { self._claimed = true; } },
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
    handlers, cacheStores, advance, flush,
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
    fetchEvent(url, mode, clientId) {
      const ev = {
        request: { url, method: "GET", mode: mode || "cors" },
        clientId: clientId || "client-1",
        resultingClientId: clientId || "client-1",
        respondWith(p) { this.response = p; },
        waitUntil(p) { this.waited = p; },
      };
      handlers.fetch(ev);
      return ev;
    },
  };
}
const textRes = (text, status) => new Response(text, { status: status || 200 });
const pathnameOf = (req) => new URL(typeof req === "string" ? req : req.url).pathname;

async function swTests() {
  // 部分预缓存缺失：app.js 404 只丢它自己，install 仍完成
  let sw = makeSW();
  sw.setFetch(async (req) => pathnameOf(req).endsWith("app.js") ? textRes("not found", 404) : textRes("OLD:" + pathnameOf(req)));
  await sw.install();
  const allKeys = [...sw.cacheStores.values()].flatMap((s) => [...s.keys()]);
  assert(allKeys.some((k) => k.endsWith("index.html")), "SW: precache keeps index when one file 404s");
  assert(["scenery.js", "sprites.js", "effects.js"].every((f) => allKeys.some((k) => k.endsWith(f))),
    "SW: precache includes visual modules scenery/sprites/effects");
  assert(!allKeys.some((k) => k.endsWith("app.js")), "SW: failed precache file absent, install not aborted");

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
}

// ---------------------------------------------------------------- records
function recordsTests() {
  const html = fs.readFileSync(path.join(root, "records.html"), "utf8");
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert(m, "records: inline script found");
  const run = (storage) => {
    const els = {};
    const makeEl = (id) => ({
      id, textContent: "", innerHTML: "", style: {}, className: "", title: "",
      children: [], appendChild(c) { this.children.push(c); },
      addEventListener() {},
    });
    const g = {
      console, JSON, Math, Number, String, isFinite,
      localStorage: { getItem: (k) => storage[k] || null },
      document: {
        getElementById: (id) => els[id] || (els[id] = makeEl(id)),
        createElement: () => makeEl("x"),
      },
      navigator: {}, location: { href: "https://example.test/game/records.html" },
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
}

(async () => {
  await swTests();
  recordsTests();
  totalsTests();
  console.log("FAILURE-PATHS OK");
})().catch((e) => { console.error("FAIL:", e && e.stack || e); process.exit(1); });
