// 状态机测试：暂停守卫 / 升级购买 / 存档损坏恢复 / 成就解锁。
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..");
// M2 忠实 DOM：静态 id/class 以 index.html 为准预建，getElementById
// 查不到的 id 返回 null（不再自动造元素）——hud-coins 拼错这类变异
// 必须红，而不是被万能 stub 吞掉。动态建的元素经 appendChild 注册。
const indexHtml = fs.readFileSync(path.join(root, "index.html"), "utf8");
const STATIC_IDS = [...indexHtml.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
const STATIC_CLASSES = new Set(
  [...indexHtml.matchAll(/ class="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)));
function boot(storage, opts) {
  opts = opts || {};
  const els = {};
  const makeEl = (id) => {
    const el = { id, textContent: "", innerHTML: "", hidden: false, style: {}, disabled: false, _h: {}, _cls: {}, className: "", dataset: {},
      addEventListener(t, f) { this._h[t] = f; }, querySelectorAll: () => [],
      appendChild(c) { if (c && c.id) els[c.id] = c; }, insertBefore(c) { if (c && c.id) els[c.id] = c; },
      focus() {}, setAttribute() {}, scrollIntoView() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 370, height: 148 }), clientWidth: 370 };
    el.style.setProperty = function (k, v) { this[k] = v; };
    el.classList = { add(c) { el._cls[c] = true; }, remove(c) { el._cls[c] = false; },
      toggle(c, f) { el._cls[c] = f === undefined ? !el._cls[c] : !!f; },
      contains(c) { return !!el._cls[c]; } };
    return el;
  };
  const ctxStub = new Proxy({}, { get: (t, p) => p in t ? t[p] :
    (p === "createLinearGradient" || p === "createRadialGradient") ? () => ({ addColorStop() {} }) :
    p === "measureText" ? (s) => ({ width: String(s).length * 20 }) : () => {},
    set: (t, p, v) => { t[p] = v; return true; } });
  // opts.reduced: prefers-reduced-motion 命中；mq 对象共享且可派发 change（S2 实时接线）
  const reducedMq = { matches: !!opts.reduced, _l: [],
    addEventListener(t, f) { if (t === "change") this._l.push(f); },
    addListener(f) { this._l.push(f); } };
  const g = { window: null, devicePixelRatio: 2, document: null, localStorage: null, _reducedMq: reducedMq,
    // opts.portrait: 窄竖屏媒体查询命中（W560）
    matchMedia: (q) => String(q).includes("reduced-motion") ? reducedMq
      : ({ matches: !!(opts.portrait && String(q).includes("portrait")) }),
    // Q11：window handler 数组 + capture 标记，派发按浏览器顺序（capture 先、bubble 后），
    // 不再单槽覆盖——app keydown 与 easter capture keydown 必须两个都真跑到
    addEventListener(t, f, capture) { ((g._winH = g._winH || {})[t] = g._winH[t] || []).push({ f, capture: !!capture }); },
    // M1 计数 raf：唯一 id + 待跑队列，双循环守卫删掉必须能测出来
    // （旧 stub 恒返回 1，scheduleLoop 调几次都像一条循环）
    requestAnimationFrame: (cb) => { const id = ++g._rafSeq; g._rafQueue.set(id, cb); return id; },
    cancelAnimationFrame: (id) => { g._rafQueue.delete(id); },
    _rafSeq: 0, _rafQueue: new Map(),
    _rafPending: () => g._rafQueue.size,
    _runRaf: (ts) => { const cbs = [...g._rafQueue.values()]; g._rafQueue.clear(); cbs.forEach((cb) => cb(ts)); },
    navigator: {}, els, console, process, performance, setTimeout, clearTimeout, setInterval, clearInterval };
  g.window = g;
  // 忠实 DOM（Q11+M2）：index.html 静态元素预建（endless-btn hidden、
  // class=endless-btn），没有 continue-btn（app 动态兜底路径）；
  // 未知 id 返回 null、未知 class 返回 null，与浏览器一致。
  for (const id of STATIC_IDS) els[id] = makeEl(id);
  g.document = { getElementById: (id) => els[id] || null,
    createElement: () => makeEl("x"), addEventListener() {}, hidden: false,
    documentElement: makeEl("html"), body: makeEl("body"),
    querySelector: (sel) => (typeof sel === "string" && sel.startsWith(".") && STATIC_CLASSES.has(sel.slice(1)))
      ? (els[sel] || (els[sel] = makeEl(sel))) : null };
  els["game"] = Object.assign(makeEl("game"), { width: 900, height: 360, getContext: () => ctxStub });
  els["endless-btn"] = Object.assign(makeEl("endless-btn"), { hidden: true, textContent: "♾️ 继续无尽模式" });
  els["endless-btn"]._cls["endless-btn"] = true;
  g.localStorage = { _: Object.assign({}, storage), getItem(k) { return this._[k] || null; }, setItem(k, v) { this._[k] = v; } };
  const vm = require("vm");
  const code = ["achievements.js", "easter.js", "music.js", "theme.js", "scenery.js", "sprites.js", "effects.js", "app.js"]
    .map((f) => fs.readFileSync(path.join(root, f), "utf8")).join("\n");
  vm.createContext(g);
  vm.runInContext(code, g);
  g.eval = (expr) => vm.runInContext(expr, g);
  return g;
}
const assert = (c, m) => { if (!c) { console.error("FAIL:", m); process.exit(1); } };

// 损坏存档恢复
let g = boot({ "arisu-marathon": '{"best":"x","up":null}' });
assert(g.eval("maxStamina()") === 100, "corrupt save -> default stamina");
g = boot({ "arisu-marathon": "not json{" });
assert(g.eval("save.best") === 0, "bad json -> defaults");
g = boot({ "arisu-marathon": '{"best":2500,"points":500,"up":{"stamina":2}}' });
assert(g.eval("maxStamina()") === 130 && g.eval("save.up.luck") === 0, "partial up merged");

// 暂停守卫：连按暂停/继续不产生双循环（rafId 守卫）
g = boot({});
g.eval("start()");
g.eval("togglePause(); togglePause(); togglePause(); togglePause();");
assert(g.eval("paused") === false, "pause toggles back");
assert(g.eval("rafId") !== 0, "exactly one raf scheduled");

// 升级购买扣分与满级（直调真实 click handler，非手写算术模拟）
g.eval("dist = 100; gameOver(); save.points = 1000; renderUpgrades();");
const before = g.eval("save.points");
g.els["up-stamina"]._h.click({ preventDefault() {} });
assert(g.eval("save.points") === before - 30 && g.eval("save.up.stamina") === 1, "upgrade handler deducts");
g.eval("save.up.luck = 5; renderUpgrades();");
assert(g.els["up-luck"].disabled === true, "luck maxed disabled");

// 成就解锁
g = boot({});
const newly = g.eval("checkAchievements({dist: 4300, coins: 120, hits: 0, bestCombo: 12, milestones: 4, finished: true})");
assert(newly.length >= 8, "achievements unlock batch: " + newly.length);
const again = g.eval("checkAchievements({dist: 100, coins: 0, hits: 3, bestCombo: 0, milestones: 0, finished: false})");
assert(again.length === 0, "no duplicate unlock");

// 升级封顶：存档超限 clamp（耐力10/速度8/幸运5），满级按钮禁用
g = boot({ "arisu-marathon": '{"points":9999,"up":{"stamina":99,"speed":99,"luck":99}}' });
assert(g.eval("save.up.stamina") === 10 && g.eval("save.up.speed") === 8 && g.eval("save.up.luck") === 5, "upgrade caps clamp");
g.eval("renderUpgrades()");
assert(g.els["up-stamina"].disabled === true && g.els["up-speed"].disabled === true, "maxed upgrades disabled");

// hits 口径：护盾挡下不计 hits、不清连击、+6 耐力；无敌帧内穿过不计；真撞才计
g = boot({});
g.eval("start()");
g.eval("stamina = 50; combo = 3; shield = true; obstacles = [{x: player.x, emoji: '🎄', flying: false, w: 44, h: 58, y: GROUND}]; update(0.001);");
assert(g.eval("hits") === 0 && g.eval("shield") === false, "shield block not a hit");
assert(g.eval("combo") === 3, "shield block keeps combo");
assert(g.eval("stamina") > 55 && g.eval("stamina") <= 56, "shield block +6 stamina: " + g.eval("stamina"));
assert(g.eval("invulnT") > 0.4, "shield block grants 0.5s invuln");
g.eval("obstacles = [{x: player.x, emoji: '🎄', flying: false, w: 44, h: 58, y: GROUND}]; update(0.001);");
assert(g.eval("hits") === 0, "invuln pass-through not a hit");
g.eval("invulnT = 0; obstacles = [{x: player.x, emoji: '🎄', flying: false, w: 44, h: 58, y: GROUND}]; update(0.001);");
assert(g.eval("hits") === 1 && g.eval("combo") === 0, "true hit counts and clears combo");
assert(g.eval("invulnT") > 0.6 && g.eval("invulnT") <= 0.7, "true hit grants 0.7s invuln: " + g.eval("invulnT"));

// 饮料溢出 2:1 转金币
g.eval("invulnT = 0; stamina = maxStamina(); coins = 0; items = [{x: player.x, y: player.y - 34, emoji: '🥤'}]; update(0.001);");
const drinkHalf = Math.floor(g.eval("DRINK_STAMINA") / 2);
assert(g.eval("coins") >= drinkHalf - 1 && g.eval("coins") <= drinkHalf, "drink overflow to coins: " + g.eval("coins"));

// 擦身连击：地面 gap<64 计连击；飞鸟下蹲擦身计连击（X7，正确躲法）
g = boot({});
g.eval("start(); player.y = GROUND - 100; player.vy = -400; obstacles = [{x: player.x - 40, emoji: '🎄', flying: false, w: 44, h: 58, y: GROUND}]; update(0.001);");
assert(g.eval("combo") === 1, "ground near-miss combo");
g.eval("combo = 0; player.y = GROUND; player.vy = 0; player.ducking = true; obstacles = [{x: player.x - 40, emoji: '🦉', flying: true, w: 44, h: 36, y: GROUND - 52}]; update(0.001);");
assert(g.eval("combo") === 1, "X7: ducking under bird counts combo (gap=18)");

// 结算文案含新成就 + 撞击数；gameOver 重入不重复加分
g = boot({});
g.eval("start(); dist = 1200; hits = 2; gameOver();");
assert(g.els["overlay-text"].innerHTML.includes("成就解锁"), "settlement shows new achievements");
assert(g.els["overlay-text"].innerHTML.includes("撞击 2 次"), "settlement shows hits");
const pts = g.eval("save.points");
g.eval("gameOver();");
assert(g.eval("save.points") === pts, "gameOver reentry guard");

// ---- Round2 回归 ----
const fire = (g, id, type, ev) => g.els[id]._h[type](Object.assign({ preventDefault() {} }, ev || {}));
// window 事件真派发（Q11）：capture handler 先、bubble 后，与浏览器一致
const fireWindow = (g, type, ev) => {
  const hs = (g._winH[type] || []).slice().sort((a, b) => (b.capture ? 1 : 0) - (a.capture ? 1 : 0));
  hs.forEach((h) => h.f(Object.assign({ preventDefault() {} }, ev || {})));
};

// N1 静音持久化初始化刷按钮 DOM
g = boot({ "arisu-marathon-muted": "1" });
assert(g.els["sound-btn"].textContent.includes("音效关"), "muted init syncs sound btn: " + g.els["sound-btn"].textContent);
assert(g.els["pause-btn"].textContent.includes("暂停"), "pause btn init synced");

// R1 暂停 setDuck 不快速下落；进暂停清 duckHeld
g = boot({}); g.eval("start(); player.y = GROUND - 80; player.vy = 0; togglePause();");
g.eval("setDuck(true, 'keyboard')");
assert(g.eval("player.vy") === 0 && g.eval("duckHeld") === false, "paused setDuck no fast-fall");
g.eval("togglePause(); setDuck(true, 'keyboard');");
assert(g.eval("duckHeld") === true && g.eval("player.vy") >= 900, "resumed setDuck fast-falls");
g.eval("togglePause()");
assert(g.eval("duckHeld") === false, "entering pause clears duckHeld");

// N5 duck 多源计数：松开按钮不取消键盘
g = boot({}); g.eval("start(); setDuck(true,'keyboard'); setDuck(true,'button'); setDuck(false,'button');");
assert(g.eval("duckHeld") === true && g.eval("player.ducking") === true, "duck sources independent");
g.eval("setDuck(false,'keyboard')");
assert(g.eval("duckHeld") === false, "all duck sources released");

// R2 局中禁买升级（按钮禁用 + 文案），结算后恢复
g = boot({}); g.eval("save.points = 500; start(); renderUpgrades();");
assert(g.els["up-stamina"].disabled === true, "upgrades disabled while running");
assert(g.els["up-stamina"].innerHTML.includes("本局结束后可升级"), "running upgrade hint text");
g.eval("togglePause(); renderUpgrades();");
assert(g.els["up-stamina"].disabled === true, "upgrades disabled while paused");
g.eval("togglePause(); dist = 100; gameOver();");
assert(g.els["up-stamina"].disabled === false, "upgrades enabled after game over");

// R3 蹲伏耐力消耗 ×1.4
g = boot({}); g.eval("start(); stamina = 100; dist = 0; player.ducking = false; update(0.1);");
const dropStand = 100 - g.eval("stamina");
g.eval("stamina = 100; dist = 0; player.ducking = true; update(0.1);");
const dropDuck = 100 - g.eval("stamina");
assert(dropDuck > dropStand * 1.3, "ducking drains faster: " + dropStand + " vs " + dropDuck);

// R4/N6 指针：右键/第二指不跳，月亮不跳，下滑返还跳跃转下蹲
g = boot({}); g.eval("start()");
fire(g, "game", "pointerdown", { isPrimary: true, button: 2, pointerId: 1, clientX: 100, clientY: 100 });
assert(g.eval("player.jumps") === 0, "right click no jump");
fire(g, "game", "pointerdown", { isPrimary: false, button: 0, pointerId: 2, clientX: 100, clientY: 100 });
assert(g.eval("player.jumps") === 0, "second finger no jump");
// R6-2 月亮固定圆心逻辑 (W-70,56)=(830,56)，画布 rect 370x148/W900
// 换算 client (341,23)；判定圆 r28 外的 (341,10)->逻辑 (829,24) 距圆心
// 32px，不再吃跳跃，点那里正常起跳
fire(g, "game", "pointerdown", { isPrimary: true, button: 0, pointerId: 1, clientX: 341, clientY: 23 });
assert(g.eval("player.jumps") === 0, "moon tap no jump");
fire(g, "game", "pointerup", { pointerId: 1 });
fire(g, "game", "pointerdown", { isPrimary: true, button: 0, pointerId: 1, clientX: 341, clientY: 10 });
assert(g.eval("player.jumps") === 1, "R6-2: old moon dead zone tap jumps");
fire(g, "game", "pointerup", { pointerId: 1 });
g.eval("player.jumps = 0; player.vy = 0; player.y = GROUND;");
fire(g, "game", "pointerdown", { isPrimary: true, button: 0, pointerId: 1, clientX: 100, clientY: 60 });
assert(g.eval("player.jumps") === 1, "tap jumps immediately");
fire(g, "game", "pointermove", { pointerId: 1, clientX: 102, clientY: 95 });
assert(g.eval("player.jumps") === 0, "swipe down refunds jump");
assert(g.eval("duckHeld") === true && g.eval("player.ducking") === true, "swipe down ducks");
assert(g.eval("player.vy") >= 0, "swipe down cancels rise vy=" + g.eval("player.vy"));

// R5 无敌帧内爆发/轮滑击碎照常发奖
g = boot({}); g.eval("start(); invulnT = 0.5; burstT = 2; coins = 0; obstacles = [{x: player.x, emoji: '🎄', flying: false, w: 44, h: 58, y: GROUND}]; update(0.001);");
assert(g.eval("coins") === 2 && g.eval("obstacles[0].smashed") === true, "burst smash during invuln pays");
g.eval("burstT = 0; skateT = 2; invulnT = 0.5; coins = 0; obstacles = [{x: player.x, emoji: '🎄', flying: false, w: 44, h: 58, y: GROUND}]; update(0.001);");
assert(g.eval("coins") === 3, "skate smash during invuln pays");

// R6 雪球擦身通过线移出判定宽（hitW=40，px-40 不发，px-44 才发）
g = boot({}); g.eval("start(); player.y = GROUND - 100; player.vy = -400; combo = 0; obstacles = [{x: player.x - 40, snowball: true, flying: false, w: 56, h: 62, y: GROUND, roll: 0, spin: 0}]; update(0.001);");
assert(g.eval("combo") === 0, "snowball near-miss not yet past hit width");
g.eval("obstacles[0].x = player.x - 44; update(0.001);");
assert(g.eval("combo") === 1, "snowball near-miss after clearing hit width");

// R9/T5 饮料保底：强制饮料 + 站立可吃高度 + 饮料回耐值
g = boot({}); g.eval("start(); itemsSinceDrink = DRINK_PITY; spawnItem();");
assert(g.eval("items[items.length-1].emoji") === "🥤", "drink pity forces drink");
assert(g.eval("items[items.length-1].y") === g.eval("GROUND - 50"), "pity drink at standing height");
assert(g.eval("itemsSinceDrink") === g.eval("DRINK_PITY"), "U5: pity counter NOT reset on drink spawn");
g.eval("stamina = 50; items = [{x: player.x, y: player.y - 34, emoji: '🥤'}]; update(0.001);");
assert(Math.abs(g.eval("stamina") - (50 + g.eval("DRINK_STAMINA"))) < 0.1, "drink stamina value: " + g.eval("stamina"));
assert(g.eval("itemsSinceDrink") === 0, "U5: pity counter resets only when drink is drunk");

// T11 磁铁每吸 6 币 +1 耐力（帽子双倍不计入计数）
g = boot({}); g.eval("start(); magnetT = 8; magnetCoins = 5; stamina = 50; coinList = [{x: player.x, y: player.y - 34}]; update(0.001);");
assert(g.eval("stamina") > 50.9, "magnet 6 coins +1 stamina: " + g.eval("stamina"));
g.eval("magnetCoins = 0; hatT = 5; coins = 0; coinList = [{x: player.x, y: player.y - 34}]; update(0.001);");
assert(g.eval("coins") === 2 && g.eval("magnetCoins") === 1, "hat double coin counts once for magnet");

// T10 到达间隔：按雪球真实 roll 算补差，ground→snow minGap=0.85，到达间隔守恒
g = boot({});
const travelDist = g.eval("(W + 50) - player.x");
const gapFast = g.eval("spawnInterval('ground','snow',600,0.8,0,170)");
const gapSlow = g.eval("spawnInterval('ground','snow',600,0.8,0,90)");
assert(gapFast > gapSlow, "faster snowball needs larger spawn interval: " + gapFast + "/" + gapSlow);
assert(Math.abs((gapFast + travelDist / 770 - travelDist / 600) - 0.85) < 0.01, "snow arrival gap = minGap 0.85 (fast roll)");
assert(Math.abs((gapSlow + travelDist / 690 - travelDist / 600) - 0.85) < 0.01, "snow arrival gap = minGap 0.85 (slow roll)");
assert(g.eval("minGap('ground','snow')") > 0, "ground->snow minGap > 0");

// R11 教学 flash 只前 3 局
g = boot({}); g.eval("save.runs = 5; save.best = 2000; reset();");
assert(g.eval("showTutorial") === false, "tutorial off for veteran");
g.eval("flashText = ''; spawnObstacle('bird');");
assert(g.eval("flashText") === "", "no bird tutorial flash for veteran");
g.eval("save.runs = 0; save.best = 0; reset(); spawnObstacle('bird');");
assert(g.eval("flashText").includes("飞鸟"), "bird tutorial flash in first runs");

// R12 跳跃缓冲：二段跳用完、落地前按跳，落地即跳
g = boot({}); g.eval("start(); player.y = GROUND - 2; player.vy = 500; player.jumps = 2; jump();");
assert(g.eval("jumpBufferT") > 0, "jump buffered when jumps exhausted");
g.eval("update(0.016)");
assert(g.eval("player.jumps") === 1 && g.eval("player.vy") < 0, "buffered jump fires on landing");

// R13 速度减耗文案如实：-3%/级，Lv.5 未满、Lv.8 才满（6–8 级仍有收益）
g = boot({}); g.eval("save.up.speed = 5; save.points = 9999; renderUpgrades();");
assert(g.els["up-speed"].innerHTML.includes("-3%/级") && !g.els["up-speed"].innerHTML.includes("减耗已满"), "speed lv5 desc: -3%/lv not maxed");
g.eval("save.up.speed = 8; renderUpgrades();");
assert(g.els["up-speed"].innerHTML.includes("减耗已满"), "speed lv8 desc: reduction maxed at -24%");

// 经济：成本二次 + 积分距离主导
g = boot({});
assert(g.eval("upgradeCost(0)") === 30 && g.eval("upgradeCost(2)") === 140 && g.eval("upgradeCost(5)") === 455, "quadratic upgrade cost");
g.eval("checkAchievements({dist: 9999, coins: 9999, hits: 0, bestCombo: 99, milestones: 6, finished: true});"); // 先解锁全部，隔离成就分
g.eval("start(); dist = 3500; coins = 100; const p0 = save.points; gameOver(); window._delta = save.points - p0;");
assert(g.els["overlay-text"].innerHTML.includes("获得里程积分 170 分（距离 100 + 金币 70"), "earned = dist/35 + coins*0.7: " + g.els["overlay-text"].innerHTML);

// N15 start 重入守卫
g = boot({}); g.eval("start(); dist = 500; start();");
assert(g.eval("dist") === 500 && g.eval("running") === true, "start reentry guard keeps run");

// 完赛用时 + 无尽模式：冲线结算 -> 继续 -> 耐力归零最终结算记 4219 用时与无尽距离
g = boot({}); g.eval("start(); runTime = 123; dist = 4218.9; speed = 720; stamina = 80; update(0.05);");
assert(g.eval("pendingFinish") === true && g.eval("running") === false && g.eval("dist") === 4219, "finish line settlement");
assert(g.els["overlay-title"].textContent.includes("用时 2:03"), "finish time in settlement: " + g.els["overlay-title"].textContent);
g.eval("continueEndless()");
assert(g.eval("running") === true && g.eval("endless") === true, "endless continues");
g.eval("dist = 4300; stamina = 0.01; update(0.05);");
assert(g.eval("running") === false, "endless ends on stamina");
assert(g.eval("lastScore.endless") > 0 && g.eval("lastScore.time") > 120, "lastScore has endless + time");
assert(g.els["overlay-text"].innerHTML.includes("无尽模式跑到"), "final settlement shows endless distance");
assert(g.eval("save.best") === 4219 && g.eval("save.bestEndless") > 4219, "best capped 4219, bestEndless tracked");

// flash 队列：里程碑不被 good 顶掉，同级排队
g = boot({}); g.eval("start(); flash('里程碑','milestone'); flash('道具','good');");
assert(g.eval("flashText") === "里程碑", "milestone flash not topped by good");
g.eval("flash('撞击','bad');");
assert(g.eval("flashText") === "里程碑" && g.eval("flashQueue.length") === 1, "same-prio flash queued");
g.eval("update(1.7)");
assert(g.eval("flashText") === "撞击", "queued flash shows next");

// buffs 带剩余秒数
g = boot({}); g.eval("start(); magnetT = 7.2; burstT = 2.1; updateHud();");
assert(g.els["buffs"].textContent.includes("🧲8s") && g.els["buffs"].textContent.includes("⚡3s"), "buffs show seconds: " + g.els["buffs"].textContent);

// ---- Round3 回归 ----

// T2/M1+T4+T1 冲线即落账（刷新不丢）、成就按 4219 快照、无尽只结增量、纪录展示
g = boot({}); g.eval("start(); runTime = 120; coins = 70; hits = 0; bestCombo = 3; dist = 4218.9; speed = 720; stamina = 80; update(0.05);");
assert(g.eval("pendingFinish") === true, "pendingFinish at finish line");
const persistedAtFinish = JSON.parse(g.localStorage._["arisu-marathon"]);
assert(persistedAtFinish.best === 4219 && persistedAtFinish.points > 0, "finish settled+persisted immediately: " + JSON.stringify(persistedAtFinish));
assert(Math.abs(persistedAtFinish.bestTime - 120) < 1, "bestTime persisted at finish");
assert(g.els["overlay-text"].innerHTML.includes("已落账"), "finish overlay says settled");
assert(g.els["overlay-text"].innerHTML.includes("最佳完赛用时"), "finish overlay shows best time");
const pointsAtFinish = g.eval("save.points"), snapCoins = g.eval("finishSnapshot.coins");
g.eval("continueEndless(); hits = 1; coins += 35; dist = 4300; stamina = 0.01; obstacles = []; items = []; coinList = []; spawnT = 99; itemT = 99; coinT = 99; update(0.05);");
const expectedIncrement = (Math.floor(g.eval("dist") / 35) - Math.floor(4219 / 35)) +
  (Math.floor(g.eval("coins") * 0.7) - Math.floor(snapCoins * 0.7));
assert(g.eval("save.points") === pointsAtFinish + expectedIncrement, "endless settles increment only: +" + expectedIncrement);
const achStore = JSON.parse(g.localStorage._["arisu-marathon-achievements"]);
assert(achStore.unlocked["no-hit-finish"], "no-hit-finish survives endless hit (snapshot judging)");
assert(g.els["overlay-text"].innerHTML.includes("无尽段增量积分"), "final overlay shows endless increment");
assert(g.els["overlay-text"].innerHTML.includes("无尽最佳") && g.els["overlay-text"].innerHTML.includes("最佳完赛用时"), "final overlay shows records");

// M2+T3+R3-1 pendingFinish 防误触 + 禁买 handler + 静态 endless-btn（Q11 生产路径）
g = boot({});
assert(g.els["endless-btn"] && g.els["endless-btn"].hidden === true, "static endless-btn present+hidden at load (faithful DOM)");
assert(!g.els["continue-btn"], "no continue-btn in static DOM");
assert((g._winH.keydown || []).length >= 2, "Q11: app+easter keydown handlers both registered: " + (g._winH.keydown || []).length);
assert((g._winH.keydown || []).some((h) => h.capture) && (g._winH.keydown || []).some((h) => !h.capture), "Q11: capture+bubble keydown both present");
g.eval("start(); dist = 4218.9; speed = 720; stamina = 80; update(0.05);");
assert(g.eval("pendingFinish") === true, "pendingFinish for misclick tests");
assert(g.els["endless-btn"].hidden === false && g.els["endless-btn"]._cls["continue-btn"] && g.els["endless-btn"]._cls["endless-btn"], "static endless-btn shown with CSS classes at finish");
g.eval("save.points = 500; renderUpgrades();");
assert(g.els["up-stamina"].disabled === true, "upgrades disabled in pendingFinish");
g.els["up-stamina"]._h.click({ preventDefault() {} });
assert(g.eval("save.up.stamina") === 0 && g.eval("save.points") === 500, "pendingFinish upgrade handler refuses");
fireWindow(g, "keydown", { code: "Space", target: null });
assert(g.eval("pendingFinish") === true && g.eval("running") === false, "space does not restart in pendingFinish (dual-handler dispatch)");
fireWindow(g, "keydown", { code: "ArrowUp", target: null });
assert(g.eval("pendingFinish") === true && g.eval("running") === false, "ArrowUp/Konami does not restart in pendingFinish (dual-handler dispatch)");
fire(g, "jump-btn", "pointerdown", { button: 0 });
assert(g.eval("pendingFinish") === true && g.eval("running") === false, "jump-btn does not restart in pendingFinish");
g.els["endless-btn"]._h.click({ preventDefault() {} });
assert(g.eval("running") === true && g.eval("endless") === true, "static endless-btn click enters endless");

// T5 生成门旱期计数：连续判定无道具也计数，到阈值绕过生成门必出低空饮料
g = boot({}); g.eval("start(); Math.random = () => 0.99;");
g.eval("for (let i = 0; i < DRINK_PITY; i++) spawnItemCheck();");
assert(g.eval("items.length") === 0 && g.eval("itemsSinceDrink") === g.eval("DRINK_PITY"), "gate drought counts toward pity");
assert(g.eval("DRINK_PITY") === 5, "V1: drink pity threshold is 5");
g.eval("stamina = 50; spawnItemCheck();"); // V6：满耐力不发保底，降到 80% 以下才补发
assert(g.eval("items.length") === 1 && g.eval("items[0].emoji") === "🥤" && g.eval("items[0].y") === g.eval("GROUND - 50"), "pity drink forced low despite gate");
assert(g.eval("itemsSinceDrink") === g.eval("DRINK_PITY"), "U5: counter stays capped until drunk, not reset on spawn");
g.eval("spawnItemCheck(); spawnItemCheck();");
assert(g.eval("items.length") === 1, "U5: no second bottle while pity drink on screen (gate failed)");
g.eval("items = []; spawnItemCheck();");
assert(g.eval("items.length") === 1 && g.eval("items[0].emoji") === "🥤", "U5: missed pity drink re-forced next check");

// T15 饮料溢出钳制：stamina 超上限不反向印钞
g = boot({}); g.eval("start(); stamina = 10000; coins = 0; items = [{x: player.x, y: player.y - 34, emoji: '🥤'}]; update(0.001);");
assert(g.eval("coins") <= Math.floor(g.eval("DRINK_STAMINA") / 2), "drink overflow clamped: " + g.eval("coins"));

// M4 duck 定时器分源：click-duck 后下滑，两个释放定时器互不杀，蹲伏不卡死
g = boot({}); g.eval("start();");
g.eval("window._timers = []; setTimeout = (f, ms) => { window._timers.push(f); return window._timers.length; }; clearTimeout = (id) => { if (id) window._timers[id - 1] = null; };");
fire(g, "duck-btn", "click", { detail: 0 });
assert(g.eval("duckSources.button") === true, "click-duck sets button source");
fire(g, "game", "pointerdown", { isPrimary: true, button: 0, pointerId: 1, clientX: 100, clientY: 60 });
fire(g, "game", "pointermove", { pointerId: 1, clientX: 102, clientY: 95 });
fire(g, "game", "pointerup", { pointerId: 1 });
assert(g.eval("duckSources.swipe") === true, "swipe sets swipe source");
g.eval("window._timers.forEach((f) => f && f());");
assert(g.eval("duckHeld") === false && g.eval("duckSources.button") === false && g.eval("duckSources.swipe") === false, "per-source duck timers both release");

// M12 跳跃缓冲：下滑清缓冲；按住 ↓ 落地不起跳
g = boot({}); g.eval("start(); player.y = GROUND - 50; player.vy = 0; player.jumps = 2; jump();");
assert(g.eval("jumpBufferT") > 0, "buffer armed before swipe");
fire(g, "game", "pointerdown", { isPrimary: true, button: 0, pointerId: 1, clientX: 100, clientY: 60 });
fire(g, "game", "pointermove", { pointerId: 1, clientX: 102, clientY: 95 });
assert(g.eval("jumpBufferT") === 0, "swipe clears jump buffer");
g = boot({}); g.eval("start(); player.y = GROUND - 2; player.vy = 500; player.jumps = 2; jumpBufferT = 0.12; setDuck(true, 'keyboard'); update(0.016);");
assert(g.eval("player.y") === g.eval("GROUND") && g.eval("player.ducking") === true && g.eval("player.vy") === 0, "duck landing does not buffered-jump");

// R3-3 flash 队列：info 入队重播、抢占清低优先、start/continueEndless 清状态
g = boot({}); g.eval("start(); flash('宝箱','milestone'); flash('飞鸟教学','info');");
assert(g.eval("flashText") === "宝箱" && g.eval("flashQueue.length") === 1, "info queued behind milestone, not dropped");
g.eval("update(1.7)");
assert(g.eval("flashText") === "飞鸟教学", "queued info replays");
g.eval("clearFlashState(); flash('教学A','info'); flash('教学B','info'); flash('撞击','bad');");
assert(g.eval("flashText") === "撞击" && g.eval("flashQueue.length") === 1, "U8: bad preempt keeps queued info (only good cleared)");
g.eval("update(1.7)");
assert(g.eval("flashText") === "教学B", "U8: queued info replays after bad");
g.eval("dist = 100; gameOver(); flash('旧消息','milestone'); flash('排队','bad'); start();");
assert(g.eval("flashText") === "" && g.eval("flashQueue.length") === 0, "start clears flash state");
g = boot({}); g.eval("start(); dist = 4218.9; speed = 720; stamina = 80; update(0.05); flash('旧消息','milestone'); flash('排队','bad'); continueEndless();");
assert(g.eval("flashText").includes("无尽模式") && g.eval("flashQueue.length") === 0, "continueEndless clears old flash");

// T12 蹲伏代价教学 flash
g = boot({}); g.eval("start(); setDuck(true, 'keyboard');");
assert(g.eval("flashText").includes("更耗耐力"), "duck cost taught on first duck: " + g.eval("flashText"));

// M11 beep 关闭 ctx 自愈
g = boot({}); g.eval("soundOn = true; audioCtx = { state: 'closed', createOscillator() { throw new Error('closed'); } }; beep(440, 0.1);");
assert(g.eval("audioCtx === null || audioCtx.state !== 'closed'"), "beep discards closed ctx");

// M6 draw/finalize 异常隔离：无 ellipse 不抛；points DOM 抛错结算页照常
g = boot({}); g.eval("start(); ctx.ellipse = undefined; draw();");
assert(true, "draw without ellipse does not throw");
g = boot({}); g.eval("start(); dist = 100;");
Object.defineProperty(g.els["points"], "textContent", { set() { throw new Error("dom boom"); } });
g.eval("gameOver();");
assert(g.els["overlay"].hidden === false && g.eval("save.points") > 0, "finalize DOM failure still settles + shows overlay");

// T1 无尽难度爬升：4219 后额外消耗 (dist-4219)/3000
g = boot({}); g.eval("start(); finished4219 = true; endless = true; milestonesHit = new Set([500,1000,2000,3000,3600,4219]); spawnT = 99; itemT = 99; coinT = 99; dist = 5000; stamina = 100; update(0.1);");
assert(100 - g.eval("stamina") > 0.45, "endless extra drain at 5000m: " + (100 - g.eval("stamina")));

// W560 竖屏裁视野：逻辑宽/player.x/CSS 约定/旋转无敌
g = boot({}, { portrait: true });
assert(g.eval("W") === 560 && g.eval("player.x") === 100, "portrait W=560 player.x=100");
assert(g.document.documentElement.style["--game-w"] === "560" && g.document.documentElement._cls["portrait-narrow"], "CSS var + class on html");
assert(g.els["stage-wrap"]._cls["portrait-narrow"] && g.els["game-shell"]._cls["portrait-narrow"], "portrait-narrow class on shell/stage");
assert(g.els["game"].dataset.logicalWidth === "560", "canvas dataset logicalWidth");
g.eval("start();");
g.matchMedia = () => ({ matches: false });
g.eval("applyViewportWidth();");
assert(g.eval("W") === 900 && g.eval("player.x") === 130 && g.eval("invulnT") >= 0.3, "rotation switch: W900 + 0.3s invuln");

// bestTime/bestEndless 存档载入 + medals 展示
g = boot({ "arisu-marathon": '{"best":4219,"bestEndless":5000,"bestTime":95.5}' });
assert(g.eval("save.bestTime") === 95.5 && g.eval("save.bestEndless") === 5000, "records load from save");
g.eval("renderUpgrades();");
assert(g.els["medals"].textContent.includes("无尽最佳 5000") && g.els["medals"].textContent.includes("最佳完赛用时"), "medals shows records");

// ---- Round4 回归 ----

// Q11 app keydown handler 真跑到（不是只测 easter capture）：未开局空格开局
g = boot({});
fireWindow(g, "keydown", { code: "Space", target: null });
assert(g.eval("running") === true, "Q11: app bubble keydown handler actually starts game");

// U1/Q1 无尽 totals 补记：d<6000 也补判，增量进累计、bestDist/bestCoins 用全程值、runs 只计 1
g = boot({}); g.eval("start(); runTime = 110; coins = 100; hits = 0; dist = 4218.9; speed = 720; stamina = 80; update(0.05);");
const snapCoins4 = g.eval("finishSnapshot.coins");
g.eval("continueEndless(); coins += 35; dist = 5000; stamina = 0.01; obstacles = []; items = []; coinList = []; spawnT = 99; itemT = 99; coinT = 99; update(0.05);");
const totals4 = g.eval("loadAchievements().totals"), finalD4 = Math.floor(g.eval("dist"));
assert(totals4.runs === 1, "U1: endless delta does not recount run: " + totals4.runs);
assert(totals4.totalDist === finalD4, "U1: totalDist includes endless segment: " + totals4.totalDist + " vs " + finalD4);
assert(totals4.totalCoins === snapCoins4 + 35, "U1: totalCoins includes endless coins: " + totals4.totalCoins);
assert(totals4.bestDist === finalD4 && totals4.bestCoins === snapCoins4 + 35, "U1: bestDist/bestCoins use full-run values");

// Q2 persist 失败文案不撒谎：主存档 quota 时冲线/结算写存档失败、不写已落账
g = boot({});
const origSet4 = g.localStorage.setItem.bind(g.localStorage);
g.localStorage.setItem = (k, v) => { if (k === "arisu-marathon") throw new Error("quota"); origSet4(k, v); };
g.eval("start(); dist = 4218.9; speed = 720; stamina = 80; update(0.05);");
assert(g.els["overlay-text"].innerHTML.includes("存档失败") && !g.els["overlay-text"].innerHTML.includes("已落账"),
  "Q2: finish overlay honest on persist failure: " + g.els["overlay-text"].innerHTML);
g = boot({});
const origSet4b = g.localStorage.setItem.bind(g.localStorage);
g.localStorage.setItem = (k, v) => { if (k === "arisu-marathon") throw new Error("quota"); origSet4b(k, v); };
g.eval("start(); dist = 500; gameOver();");
assert(g.els["overlay-text"].innerHTML.includes("存档失败"), "Q2: gameover overlay shows persist failure");

// Q3 deferred notice 如实 + 拼接去重
g = boot({});
const origSet4c = g.localStorage.setItem.bind(g.localStorage);
g.localStorage.setItem = (k, v) => { if (k === "arisu-marathon-achievements") throw new Error("quota"); origSet4c(k, v); };
const achNotice4 = g.eval("settleAchievements({dist: 4300, coins: 120, hits: 0, bestCombo: 3, milestones: 6, finished: true, finishTimeSec: 100})");
assert(achNotice4.includes("成就记录失败") && achNotice4.includes("重新判定") && !achNotice4.includes("下局重新判定补发"),
  "Q3: deferred notice truthful: " + achNotice4);
const dedup4 = g.eval("appendAchText('<br>🏆 成就记录失败，再次达成条件时重新判定', '<br>🏆 成就记录失败，再次达成条件时重新判定')");
assert(dedup4.split("成就记录失败").length === 2, "Q3: deferred notice not duplicated: " + dedup4);

// Q6/R4-4 + R5 W560 切换重排保到达时间 + 暂停切换给无敌 + 冷却防链式刷
g = boot({}, { portrait: true }); g.eval("start();");
g.eval("obstacles = [{x: 600, emoji: '🎄', flying: false, w: 44, h: 58, y: GROUND}]; items = [{x: 400, y: GROUND - 50, emoji: '🛡️'}]; coinList = [{x: 300, y: GROUND - 40}]; togglePause(); invulnT = 0;");
g.matchMedia = () => ({ matches: false });
g.eval("applyViewportWidth();");
// 低速段横竖有效速度相同（330），保到达时间 = 距玩家距离不变（旧比例重排会拉远）
assert(Math.abs(g.eval("obstacles[0].x") - 630) < 1, "R5: obstacle arrival time preserved: " + g.eval("obstacles[0].x"));
assert(Math.abs(g.eval("items[0].x") - 430) < 1, "R5: item arrival time preserved");
assert(Math.abs(g.eval("coinList[0].x") - 330) < 1, "R5: coin arrival time preserved");
assert(g.eval("invulnT") >= 0.3, "Q6: paused switch also grants invuln");
g.eval("invulnT = 0;");
g.matchMedia = (q) => ({ matches: String(q).includes("portrait") });
g.eval("applyViewportWidth();");
assert(g.eval("W") === 560 && Math.abs(g.eval("obstacles[0].x") - 600) < 1, "R5: switch back remaps entities back");
assert(g.eval("invulnT") === 0, "Q6: viewport invuln cooldown blocks chain farming");
// 高速段：竖屏 640 封顶、横屏 720，距玩家 640px（1.0s 预警）切横屏应变 720px 仍 1.0s
g = boot({}, { portrait: true }); g.eval("start(); speed = 720; obstacles = [{x: 740, emoji: '🎄', flying: false, w: 44, h: 58, y: GROUND}]; spawnT = 0.5; itemT = 1.0; coinT = 1.0;");
const spawnTBefore5 = g.eval("spawnT");
g.matchMedia = () => ({ matches: false });
g.eval("applyViewportWidth();");
assert(Math.abs((g.eval("obstacles[0].x") - 130) / 720 - 1.0) < 0.01, "R5: high-speed warning time preserved 1.0s: x=" + g.eval("obstacles[0].x"));
assert(g.eval("spawnT") < spawnTBefore5, "R5: spawnT compensated for longer landscape travel: " + spawnTBefore5 + "->" + g.eval("spawnT"));

// Q7 start/continueEndless/updateHud 异常隔离
g = boot({});
Object.defineProperty(g.els["points"], "textContent", { set() { throw new Error("dom boom"); } });
g.eval("start();");
assert(g.eval("running") === true && g.eval("rafId") !== 0, "Q7: start DOM failure still schedules loop");
g = boot({}); g.eval("start(); dist = 4218.9; speed = 720; stamina = 80; update(0.05);");
Object.defineProperty(g.els["points"], "textContent", { set() { throw new Error("dom boom"); } });
g.eval("continueEndless();");
assert(g.eval("running") === true && g.eval("endless") === true && g.eval("rafId") !== 0, "Q7: continueEndless DOM failure still schedules loop");
g = boot({}); g.eval("start(); magnetT = 7;");
Object.defineProperty(g.els["hud-dist"], "textContent", { set() { throw new Error("dom boom"); } });
g.eval("updateHud();");
assert(g.els["buffs"].textContent.includes("🧲"), "Q7: updateHud one setter failure does not kill rest");
g.eval("dist = 0; lastTs = 1000; loopAcc = 0; loop(1016.7);");
assert(g.eval("dist") > 0, "Q7: loop still updates+draws when hud setter throws");

// Q9 finishLine 通知彩蛋：pendingFinish 按 ↑ 走蓄力（seqBeganIdle）
g = boot({}); g.eval("start(); dist = 4218.9; speed = 720; stamina = 80; update(0.05);");
assert(g.eval("pendingFinish") === true, "Q9: pendingFinish reached");
fireWindow(g, "keydown", { code: "ArrowUp", target: null });
assert(g.eval("eggs._state().seqBeganIdle") === true, "Q9: easter knows run ended at finish line (Konami banks)");

// Q12 固定步长：100ms 帧 runTime 按真实时间涨；跳高与帧率无关
g = boot({}); g.eval("start(); obstacles = []; items = []; coinList = []; spawnT = 99; itemT = 99; coinT = 99; dist = 0; runTime = 0; lastTs = 1000; loopAcc = 0; loop(1100);");
assert(g.eval("runTime") > 0.09, "Q12: 100ms frame advances runTime ~0.1s not clamped 0.05: " + g.eval("runTime"));
const jumpApex = (fps) => {
  const gg = boot({}); gg.eval("start(); obstacles = []; items = []; coinList = []; spawnT = 99; itemT = 99; coinT = 99; stamina = 10000; jump(); lastTs = 0; loopAcc = 0;");
  let minY = gg.eval("GROUND"), ts = 0;
  for (let i = 0; i < fps; i++) { ts += 1000 / fps; gg.eval("loop(" + ts + ")"); minY = Math.min(minY, gg.eval("player.y")); }
  return gg.eval("GROUND") - minY;
};
const apex30 = jumpApex(30), apex120 = jumpApex(120);
assert(apex30 > 140 && Math.abs(apex30 - apex120) < 3, "Q12: jump apex frame-rate consistent: " + apex30 + " vs " + apex120);

// Q13 backing 上限 1920
g = boot({}); g.els["game"].clientWidth = 2560; g.eval("fitCanvas();");
assert(g.els["game"].width <= 1920, "Q13: backing width capped 1920: " + g.els["game"].width);

// U11 低耐力池阈值按上限 30%：上限 250、耐力 60（24%）进保命池（旧绝对值 30 不进）
g = boot({}); g.eval("start(); save.up.stamina = 10; stamina = 60; items = []; itemsSinceDrink = 0; Math.random = () => 0.55; spawnItem();");
assert(g.eval("items[items.length-1].emoji") === "🧲", "U11: low-stamina pool at 24% of max (index4=magnet)");
g.eval("stamina = 100; items = []; itemsSinceDrink = 0; spawnItem();");
assert(g.eval("items[items.length-1].emoji") === "🛡️", "U11: normal pool at 40% of max (index4=shield)");

// U8/V11 flash 队列：info 不过期静默丢（排队再久也重播）+ 满队列 info 最后挤/合并
g = boot({}); g.eval("start(); flash('宝箱','milestone'); flash('飞鸟教学','info'); flashQueue[0].at -= 7000; update(1.7);");
assert(g.eval("flashText") === "飞鸟教学", "V11: queued info replays even after 7s, not silently dropped");
g.eval("clearFlashState(); flash('撞击','bad'); flash('教学1','info'); flash('宝箱','milestone'); flash('撞击2','bad'); flash('教学2','info');");
const queueTexts4 = g.eval("flashQueue.map((q) => q.text).join(',')");
assert(queueTexts4.includes("教学1") && queueTexts4.includes("教学2"), "U8: full queue evicts non-info first: " + queueTexts4);
// V11 全 info 队列满：合并播报不挤最旧
g.eval("clearFlashState(); flash('当前','bad'); flash('教学A','info'); flash('教学B','info'); flash('教学C','info'); flash('教学D','info');");
const mergedTexts = g.eval("flashQueue.map((q) => q.text).join(',')");
assert(mergedTexts.includes("教学A") && mergedTexts.includes("教学D"), "V11: all-info full queue merges instead of dropping: " + mergedTexts);

// R4-2 竖屏速度封顶 640 + 雪球 roll 进 spawnX
g = boot({}, { portrait: true }); g.eval("start(); speed = 720; burstT = 0; skateT = 0; update(0.001);");
assert(g.eval("curSpeedNow") === 640, "R4-2: portrait effective speed capped 640: " + g.eval("curSpeedNow"));
g = boot({}); g.eval("start(); speed = 720; nextKind = 'snow'; nextRoll = 170; spawnT = 0; obstacles = []; update(0.001);");
assert(g.eval("obstacles[0].x") > 975, "R4-2: snowball spawnX includes roll: " + g.eval("obstacles[0].x"));

// R4-7 道具/金币 spawn 外推保预警（竖屏）
g = boot({}, { portrait: true }); g.eval("start(); curSpeedNow = 640; items = []; spawnItem(true); coinList = []; spawnCoins();");
assert(g.eval("items[0].x") > 610, "R4-7: item spawn extrapolated beyond W+50: " + g.eval("items[0].x"));
assert(g.eval("coinList[0].x") > 610, "R4-7: coin spawn extrapolated beyond W+50: " + g.eval("coinList[0].x"));

// R4-6 雪人不冒充障碍；R4-9 障碍投影绘制；Q8 draw 状态重置
g = boot({}); g.eval("start(); obstacles = []; for (let i = 0; i < 50; i++) spawnObstacle('ground', 600);");
assert(!g.eval("obstacles.some((o) => o.emoji === '⛄')"), "R4-6: snowman not in obstacle pool");
g.eval("window._arcs = 0; const _arc = ctx.arc; ctx.arc = (...a) => { window._arcs++; if (_arc) _arc(...a); }; obstacles = [{x: 400, emoji: '🎄', flying: false, w: 44, h: 58, y: GROUND}]; ctx.shadowBlur = 99; draw();");
assert(g.eval("window._arcs") > 0, "R4-9: obstacle ground shadow drawn");
assert(g.eval("ctx.shadowBlur") === 0, "Q8: draw resets shadowBlur after easter draw");

// R4-13/R5-11 下滑判定（16px+方向比+速度门）+ canvas 按下涟漪
g = boot({}); g.eval("start();");
fire(g, "game", "pointerdown", { isPrimary: true, button: 0, pointerId: 1, clientX: 100, clientY: 60 });
assert(g.eval("player.jumps") === 1 && g.eval("tapRipples.length") >= 1, "R4-13: tap jumps + ripple feedback");
fire(g, "game", "pointermove", { pointerId: 1, clientX: 100, clientY: 75 });
assert(g.eval("duckHeld") === false && g.eval("player.jumps") === 1, "R5-11: 15px finger roll does not false-trigger swipe");
fire(g, "game", "pointermove", { pointerId: 1, clientX: 100, clientY: 78 });
assert(g.eval("duckHeld") === true && g.eval("player.jumps") === 0, "R5-11: 18px fast swipe ducks + refunds jump");

// 速度减耗 -3%/级上限 -24%：Lv.6/7/8 每级仍减耗
const drainAtSpeedLv = (lv) => {
  const gg = boot({}); gg.eval("save.up.speed = " + lv + "; start(); obstacles = []; items = []; coinList = []; spawnT = 99; itemT = 99; coinT = 99; dist = 0; stamina = 100; player.ducking = false; update(0.1);");
  return 100 - gg.eval("stamina");
};
assert(drainAtSpeedLv(6) > drainAtSpeedLv(7) && drainAtSpeedLv(7) > drainAtSpeedLv(8), "speed Lv6-8 each still reduces drain");
assert(Math.abs(drainAtSpeedLv(8) - 1.15 * 0.76 * 0.1) < 0.005, "speed Lv8 drain -24%: " + drainAtSpeedLv(8));

// ---- Round5 回归（V1/V4/V6/V10/V11/R2/R5/R6/R7/R11/R5-1/R5-11/R5-12/R5-14）----

// V6 保底在途不堵门 + 满耐力不发保底
g = boot({}); g.eval("start(); stamina = 50; itemsSinceDrink = DRINK_PITY; items = [{x: 800, y: GROUND - 50, emoji: '🥤'}]; Math.random = () => 0; spawnItemCheck();");
assert(g.eval("items.length") === 2 && g.eval("items[1].emoji") !== "🥤", "V6: pity drink in transit, check still spawns non-drink: " + g.eval("items.map(i=>i.emoji).join(',')"));
assert(g.eval("itemsSinceDrink") === g.eval("DRINK_PITY"), "V6: counter stays capped while drink in transit");
g.eval("items = []; stamina = maxStamina(); spawnItemCheck();");
assert(g.eval("items.length") === 1 && g.eval("items[0].emoji") !== "🥤", "V6: full stamina defers pity, spawns non-drink instead");
g.eval("items = []; stamina = maxStamina() * 0.8; spawnItemCheck();");
assert(g.eval("items.length") === 1 && g.eval("items[0].emoji") === "🥤", "V6: pity fires once stamina drops to 80%");

// V4 用时奖励分 + 面板性价比提示
g = boot({});
assert(g.eval("finishTimeBonus(112)") === 0 && g.eval("finishTimeBonus(102)") === 10 &&
  g.eval("finishTimeBonus(80)") === 30 && g.eval("finishTimeBonus(120)") === 0, "V4: finish time bonus curve + cap");
g.eval("save.points = 9999; renderUpgrades();");
assert(g.els["up-speed"].innerHTML.includes("后期刷用时") && g.els["up-speed"].innerHTML.includes("封顶+30"),
  "V4/X3: speed panel shows late-game + bonus cap hint: " + g.els["up-speed"].innerHTML);
g.eval("start(); runTime = 100; coins = 0; dist = 4218.9; speed = 720; stamina = 80; update(0.05);");
assert(g.els["overlay-text"].innerHTML.includes("用时奖励 11"), "V4: finish settlement includes time bonus: " + g.els["overlay-text"].innerHTML);

// V10/S5/W1/X1 切后台 vs 关页面口径：visibilitychange 只自动暂停绝不
// 结算（回来点继续），pagehide 是真关页面、dist>100 无条件结算——
// 暂停与否无关（真实关页顺序 visibilitychange→pagehide，自动暂停后
// 关页整局不许蒸发）
g = boot({}); g.eval("start(); dist = 500; coins = 10;");
fireWindow(g, "pagehide", {});
assert(g.eval("running") === false && g.eval("save.points") > 0, "V10: pagehide settles run over 100m");
assert(JSON.parse(g.localStorage._["arisu-marathon"]).points === g.eval("save.points"), "V10: pagehide settlement persisted");
const ptsHide = g.eval("save.points");
fireWindow(g, "pagehide", {});
assert(g.eval("save.points") === ptsHide, "V10: double pagehide does not double-settle");
g = boot({}); g.eval("start(); dist = 500; coins = 10;");
g.document.hidden = true;
fireWindow(g, "visibilitychange", {});
assert(g.eval("running") === true && g.eval("paused") === true && g.eval("save.points") === 0,
  "W1: visibility hidden auto-pauses long run, does not settle");
g.document.hidden = false;
g.eval("togglePause();"); // 回来点继续
assert(g.eval("running") === true && g.eval("paused") === false, "W1: resume after background pause");
fireWindow(g, "pagehide", {});
assert(g.eval("running") === false && g.eval("save.points") > 0, "W1: pagehide after resume settles");
g = boot({}); g.eval("start(); dist = 500; coins = 10; togglePause();");
g.document.hidden = true;
fireWindow(g, "visibilitychange", {});
assert(g.eval("running") === true && g.eval("paused") === true && g.eval("save.points") === 0,
  "S5: paused run backgrounded is not settled");
fireWindow(g, "pagehide", {});
assert(g.eval("running") === false && g.eval("save.points") > 0,
  "X1: manually paused run pagehide settles (closing page is final)");
g = boot({}); g.eval("start(); dist = 50;");
g.document.hidden = true;
fireWindow(g, "visibilitychange", {});
assert(g.eval("running") === true && g.eval("paused") === true && g.eval("save.points") === 0, "V10: short run only auto-pauses");
g = boot({}); g.eval("start(); dist = 4218.9; speed = 720; stamina = 80; update(0.05); continueEndless(); dist = 4500;");
fireWindow(g, "pagehide", {});
assert(g.eval("running") === false && g.eval("save.bestEndless") === 4500, "V10: endless segment settled on pagehide");

// R7 loopAcc 异常不膨胀 + 步数封顶
g = boot({});
g.eval("start(); const bad = {emoji: '🎄', flying: false, w: 44, h: 58, y: GROUND}; Object.defineProperty(bad, 'x', { get() { throw new Error('boom'); } }); obstacles = [bad]; lastTs = 1000; loopAcc = 0;");
for (let i = 1; i <= 10; i++) g.eval("loop(" + (1000 + i * 16.7) + ")");
assert(g.eval("loopAcc") <= g.eval("STEP"), "R7: loopAcc does not inflate on update throw: " + g.eval("loopAcc"));
assert(g.eval("running") === true, "R7: loop survives throwing update");
g = boot({}); g.eval("start(); obstacles = []; items = []; coinList = []; spawnT = 99; itemT = 99; coinT = 99; stamina = 10000; runTime = 0; loopAcc = 10; lastTs = 1000; loop(1016.7);");
assert(g.eval("runTime") <= 0.26 && g.eval("loopAcc") < g.eval("STEP"), "R7: single frame catch-up capped at 0.25s: runTime=" + g.eval("runTime"));

// R2 persist 文案时机：中间失败最终成功报已落账；中间成功最终失败报存档失败
g = boot({}); g.eval("start();");
{
  const orig = g.localStorage.setItem.bind(g.localStorage); let n = 0;
  g.localStorage.setItem = (k, v) => { if (k === "arisu-marathon" && ++n === 1) throw new Error("quota"); orig(k, v); };
}
g.eval("runTime = 100; dist = 4218.9; speed = 720; stamina = 80; update(0.05);");
assert(g.els["overlay-text"].innerHTML.includes("已落账") && !g.els["overlay-text"].innerHTML.includes("存档失败"),
  "R2: final persist success wins the wording: " + g.els["overlay-text"].innerHTML);
assert(JSON.parse(g.localStorage._["arisu-marathon"]).points === g.eval("save.points"), "R2: storage holds full total incl. achievement reward");
g = boot({}); g.eval("start();");
{
  const orig = g.localStorage.setItem.bind(g.localStorage); let n = 0;
  g.localStorage.setItem = (k, v) => { if (k === "arisu-marathon" && ++n === 2) throw new Error("quota"); orig(k, v); };
}
g.eval("runTime = 100; dist = 4218.9; speed = 720; stamina = 80; update(0.05);");
assert(g.els["overlay-text"].innerHTML.includes("存档失败") && !g.els["overlay-text"].innerHTML.includes("已落账"),
  "R2: final persist failure reported, no false settled claim: " + g.els["overlay-text"].innerHTML);
// R2 升级失败 DOM 可见 + start 落盘失败 flash
g = boot({}); g.eval("save.points = 500; renderUpgrades();");
{
  const orig = g.localStorage.setItem.bind(g.localStorage);
  g.localStorage.setItem = (k, v) => { if (k === "arisu-marathon") throw new Error("quota"); orig(k, v); };
}
g.els["up-stamina"]._h.click({ preventDefault() {} });
assert(g.eval("flashText").includes("存档失败"), "R2: upgrade persist failure flashes");
assert(g.els[".rotate-hint"] && g.els[".rotate-hint"].textContent.includes("存档失败"), "R2: upgrade failure visible in DOM hint (not just canvas)");
assert(g.els["sr-status"] && g.els["sr-status"].textContent.includes("存档失败"), "R2: upgrade failure announced to aria-live");
g = boot({});
{
  const orig = g.localStorage.setItem.bind(g.localStorage);
  g.localStorage.setItem = (k, v) => { if (k === "arisu-marathon") throw new Error("quota"); orig(k, v); };
}
g.eval("start();");
assert(g.eval("running") === true && g.eval("flashText").includes("存档失败"), "R2: start persist failure not silent");

// R6 start/continueEndless DOM 顺序：overlay 先藏、单项故障不拖其余
g = boot({}); g.eval("$('overlay')");
g.els["overlay"].hidden = false; // 结算页可见
Object.defineProperty(g.els["pause-btn"], "textContent", { set() { throw new Error("dom boom"); }, get() { return ""; } });
g.eval("start();");
assert(g.els["overlay"].hidden === true && g.eval("running") === true, "R6: overlay hidden before syncToolButtons can throw: hidden=" + g.els["overlay"].hidden + " running=" + g.eval("running"));
g = boot({}); g.eval("$('overlay')");
Object.defineProperty(g.els["overlay"], "hidden", { set() { throw new Error("dom boom"); }, get() { return true; } });
g.eval("start();");
assert(g.eval("running") === true && g.eval("rafId") !== 0 && g.els["pause-btn"].textContent.includes("暂停"),
  "R6: overlay setter throw does not block rest of start");
g = boot({}); g.eval("start(); dist = 4218.9; speed = 720; stamina = 80; update(0.05);");
Object.defineProperty(g.els["overlay"], "hidden", { set() { throw new Error("dom boom"); }, get() { return true; } });
g.eval("continueEndless();");
assert(g.eval("running") === true && g.eval("endless") === true && g.eval("flashText").includes("无尽模式"),
  "R6: continueEndless survives overlay setter throw");

// R11 updateHud 每帧一次：update() 不写 HUD，loop 一帧只写一次 boxShadow
g = boot({}); g.eval("start(); stamina = 10; dist = 500;");
g.els["hud-dist"].textContent = "X";
g.eval("update(0.001);");
assert(g.els["hud-dist"].textContent === "X", "R11: update() substep does not write HUD");
let shadowWrites = 0;
Object.defineProperty(g.els["stamina-fill"].style, "boxShadow", { set() { shadowWrites++; }, get() { return ""; } });
g.eval("obstacles = []; items = []; coinList = []; spawnT = 99; itemT = 99; coinT = 99; lastTs = 1000; loopAcc = 0; loop(1016.7);");
assert(shadowWrites <= 1, "R11: boxShadow written at most once per frame (2 substeps): " + shadowWrites);
assert(g.els["hud-dist"].textContent !== "X", "R11: loop refreshes HUD once per frame");

// R5-1 边缘标记常亮 + 按到达变色 + 类型图标 + eta 门控
g = boot({}); g.eval("start(); window._texts = []; ctx.fillText = (t, x, y) => { window._texts.push([String(t), ctx.fillStyle]); };");
g.eval("obstacles = [{x: 920, emoji: '🎄', flying: false, w: 44, h: 58, y: GROUND}]; curSpeedNow = 720; window._texts = []; draw();");
let marker = g.eval("window._texts.filter(([t]) => t.includes('◀'))");
assert(marker.length === 1 && marker[0][0].includes("🎄"), "R5-1: ground marker always drawn with type icon: " + JSON.stringify(marker));
assert(String(marker[0][1]).includes("255,217,77"), "R5-1: eta>0.6 marker yellow: " + marker[0][1]);
g.eval("obstacles = [{x: 920, emoji: '⚪', snowball: true, flying: false, w: 56, h: 62, y: GROUND, roll: 170, spin: 0}]; curSpeedNow = 3000; window._texts = []; draw();");
marker = g.eval("window._texts.filter(([t]) => t.includes('◀'))");
assert(marker.length === 1 && marker[0][0].includes("⚪"), "R5-1: snowball marker has own icon: " + JSON.stringify(marker));
assert(String(marker[0][1]).includes("255,107,107"), "R5-1: eta<=0.35 marker red: " + marker[0][1]);
g.eval("obstacles = [{x: 1400, emoji: '🎄', flying: false, w: 44, h: 58, y: GROUND}]; curSpeedNow = 720; window._texts = []; draw();");
assert(g.eval("window._texts.filter(([t]) => t.includes('◀')).length") === 0, "R5-1/R5-12: far obstacle eta>1.1 no early marker");

// R5-12 spawnInterval 算外推：爆发速度下到达间隔守恒
g = boot({});
const burstInterval = g.eval("spawnInterval('ground','ground',1116,1.2,0,0,820)");
const burstTravelNext = (Math.max(950, 130 + 1116 * 0.95) - 130) / 1116;
assert(Math.abs((burstInterval + burstTravelNext - 820 / 1116) - 1.2) < 0.01,
  "R5-12: burst arrival gap conserved with extrapolated spawnX: interval=" + burstInterval);

// R5-14 跑动锁滚动 class：start/continue 加、结算/完赛移除
g = boot({});
assert(!g.document.body._cls["is-running"], "R5-14: no scroll lock before start");
g.eval("start();");
assert(g.document.body._cls["is-running"] && g.document.documentElement._cls["is-running"] && g.els["game-shell"]._cls["is-running"],
  "R5-14: is-running class on html/body/shell while running");
g.eval("dist = 4218.9; speed = 720; stamina = 80; update(0.05);");
assert(!g.document.body._cls["is-running"], "R5-14: lock released at finish pending choice");
g.eval("continueEndless();");
assert(g.document.body._cls["is-running"], "R5-14: lock re-applied in endless");
g.eval("dist = 4300; stamina = 0.01; obstacles = []; items = []; coinList = []; spawnT = 99; itemT = 99; coinT = 99; update(0.05);");
assert(!g.document.body._cls["is-running"], "R5-14: lock released at settlement");

// 画面重构集成：scenery/sprites/effects 真加载，全实体 draw + loop 特效推进不抛；
// 里程碑烟花/fanfare 路径、拾取 burst/arpeggio 路径真跑；三模块全缺回退旧绘制不崩
g = boot({});
assert(g.eval("typeof ArisuScenery === 'object' && typeof ArisuSprites === 'object' && typeof ArisuEffects === 'object'"),
  "visual modules loaded in harness");
g.eval("start(); coinList = [{x: 300, y: 200}]; items = [{x: 400, y: 200, emoji: '🥤'}];" +
  "obstacles = [{x: 500, emoji: '🎄', flying: false, w: 44, h: 58, y: GROUND}," +
  "{x: 600, emoji: '🦉', flying: true, w: 44, h: 36, y: GROUND - 52}," +
  "{x: 700, emoji: '⚪', snowball: true, flying: false, w: 56, h: 62, y: GROUND, roll: 120, spin: 0}];" +
  "burstT = 1; shield = true; hatT = 1; draw(); lastTs = performance.now(); loop(lastTs + 16.7);");
assert(g.eval("running") === true, "visual: draw+loop with all entities keeps running");
g.eval("dist = 499.9; speed = 720; stamina = 100; burstT = 0; skateT = 0; obstacles = []; items = []; coinList = [{x: player.x + 20, y: player.y - 34}]; coins = 0; update(0.05);");
assert(g.eval("milestonesHit.has(500) && fxAnimUntil > performance.now()"), "visual: milestone burst arms fxAnimUntil");
assert(g.eval("coins") >= 6, "visual: milestone chest + coin pickup still settle: " + g.eval("coins"));
g.eval("ArisuScenery = undefined; ArisuSprites = undefined; ArisuEffects = undefined; draw();");
assert(true, "visual: modules missing -> legacy draw fallback does not throw");

// ---- Round6 回归（S1/S2/S3/S4/S6/S7/R6-2/R6-7/W12）----

// S1 部分抛错逐实体回退不双画 + ctx 状态不泄漏
g = boot({}); g.eval("start(); coinList = [{x: 300, y: 200}, {x: 400, y: 200}, {x: 500, y: 200}]; items = []; obstacles = [];" +
  "window._coinEmoji = 0; window._vectorCoins = [];" +
  "ctx.fillText = (t, x, y) => { if (t === '🪙') window._coinEmoji++; };" +
  "ArisuSprites.drawCoin = (c2, coin) => { if (coin.x === 400) { ctx.globalCompositeOperation = 'lighter'; ctx.shadowBlur = 99; throw new Error('coin boom'); }" +
  " window._vectorCoins.push(coin.x); ctx.globalCompositeOperation = 'lighter'; ctx.shadowBlur = 99; };" +
  "draw();");
assert(JSON.stringify(g.eval("window._vectorCoins")) === "[300,500]" && g.eval("window._coinEmoji") === 1,
  "S1: coin partial throw falls back only that coin, no class double-draw: " +
  g.eval("JSON.stringify(window._vectorCoins)") + "/" + g.eval("window._coinEmoji"));
assert(g.eval("ctx.globalCompositeOperation") === "source-over" && g.eval("ctx.shadowBlur") === 0 && g.eval("ctx.globalAlpha") === 1,
  "S1: ctx state reset after module throw");
g = boot({}); g.eval("start(); coinList = []; items = []; obstacles = []; window._moonFallback = false;" +
  "ctx.fillText = (t) => { if (t === '🌕') window._moonFallback = true; };" +
  "ArisuScenery.drawBackground = () => { ctx.globalCompositeOperation = 'lighter'; ctx.shadowBlur = 99; ctx.globalAlpha = 0.3; throw new Error('bg boom'); };" +
  "ArisuScenery.drawGround = () => { ctx.globalCompositeOperation = 'lighter'; throw new Error('ground boom'); };" +
  "draw();");
assert(g.eval("window._moonFallback") === true, "S1: scenery partial throw falls back to legacy sky/moon");
assert(g.eval("ctx.globalCompositeOperation") === "source-over" && g.eval("ctx.shadowBlur") === 0 && g.eval("ctx.globalAlpha") === 1,
  "S1: scenery leak does not poison rest of frame");
g = boot({}); g.eval("start(); coinList = []; items = []; obstacles = []; window._runnerState = null;" +
  "ctx.fillText = (t) => { if (String(t).includes('🏃')) window._runnerState = [ctx.globalCompositeOperation, ctx.shadowBlur]; };" +
  "ArisuSprites.drawPlayer = () => { ctx.globalCompositeOperation = 'lighter'; ctx.shadowBlur = 99; throw new Error('player boom'); };" +
  "draw();");
assert(JSON.stringify(g.eval("window._runnerState")) === '["source-over",0]',
  "S1: player fallback drawn with clean ctx state: " + g.eval("JSON.stringify(window._runnerState)"));

// S2 sprites/scenery reducedMotion 接线 + 实时 matchMedia；S3 effects 喂 frameMs
g = boot({}, { reduced: true });
assert(g.eval("REDUCED_MOTION") === true && g.eval("ArisuSprites.getReducedMotion()") === true &&
  g.eval("ArisuScenery.isReducedMotion()") === true, "S2: reduced motion synced to sprites+scenery at init");
g.eval("start(); coinList = [{x: 300, y: 200}]; items = []; obstacles = []; window._rmOpts = {};" +
  "ArisuSprites.drawPlayer = (c2, p, opts) => { window._rmOpts.player = opts.reducedMotion; };" +
  "ArisuSprites.drawCoin = (c2, coin, t, opts) => { window._rmOpts.coin = opts && opts.reducedMotion; };" +
  "ArisuScenery.drawBackground = (c2, w, h, gr, d, t, stage, opts) => { window._rmOpts.bg = opts && opts.reducedMotion; };" +
  "draw();");
assert(g.eval("window._rmOpts.player") === true && g.eval("window._rmOpts.coin") === true && g.eval("window._rmOpts.bg") === true,
  "S2: per-call reducedMotion opts passed: " + g.eval("JSON.stringify(window._rmOpts)"));
g._reducedMq.matches = false;
g._reducedMq._l.forEach((f) => f({ matches: false }));
assert(g.eval("REDUCED_MOTION") === false && g.eval("ArisuSprites.getReducedMotion()") === false &&
  g.eval("ArisuScenery.isReducedMotion()") === false, "S2: live matchMedia change syncs all modules");
g.eval("obstacles = []; items = []; coinList = []; spawnT = 99; itemT = 99; coinT = 99; stamina = 10000;" +
  "window._fxOpts = null; ArisuEffects.update = (dt, opts) => { window._fxOpts = opts; };" +
  "lastTs = 1000; loopAcc = 0; loop(1016.7);");
assert(g.eval("window._fxOpts.reducedMotion") === false, "S2: effects gets live reducedMotion");
assert(g.eval("window._fxOpts.frameMs") > 16 && g.eval("window._fxOpts.frameMs") < 17.5,
  "S3: effects fed frameMs: " + g.eval("window._fxOpts.frameMs"));

// S4 4219 宝箱不 beep 双响（号角归 finishLine）；普通宝箱 fanfare 失败才 beep
g = boot({}); g.eval("start(); window._beeps = []; window._fan = [];" +
  "beep = (f) => window._beeps.push(f);" +
  "ArisuMusic.fanfare = (kind) => { window._fan.push(kind || 'milestone'); return true; };" +
  "dist = 4218.9; speed = 720; stamina = 80; obstacles = []; items = []; coinList = []; update(0.05);");
assert(!g.eval("window._beeps.includes(784)") && !g.eval("window._beeps.includes(1047)"),
  "S4: 4219 chest does not beep over finish fanfare: " + g.eval("JSON.stringify(window._beeps)"));
assert(g.eval("window._fan.includes('finish')") && g.eval("pendingFinish") === true, "S4: finish fanfare still plays");
g = boot({}); g.eval("start(); window._beeps = []; beep = (f) => window._beeps.push(f);" +
  "ArisuMusic.fanfare = () => false;" +
  "dist = 499.9; speed = 720; stamina = 80; obstacles = []; items = []; coinList = []; update(0.05);");
assert(g.eval("window._beeps.includes(784)"), "S4: non-4219 chest beeps when fanfare unavailable");

// S6 循环必达：game-shell / sr-status 抛错不留死局
g = boot({});
{
  const origGet = g.document.getElementById;
  g.document.getElementById = (id) => { if (id === "game-shell") throw new Error("shell boom"); return origGet(id); };
}
g.eval("rafId = 0; start();");
assert(g.eval("running") === true && g.eval("rafId") !== 0, "S6: start survives game-shell throw, loop scheduled");
g = boot({}); g.eval("start(); dist = 4218.9; speed = 720; stamina = 80; obstacles = []; items = []; coinList = []; update(0.05);");
{
  const origGet = g.document.getElementById;
  g.document.getElementById = (id) => { if (id === "sr-status") throw new Error("sr boom"); return origGet(id); };
}
g.eval("rafId = 0; continueEndless();");
assert(g.eval("running") === true && g.eval("endless") === true && g.eval("rafId") !== 0 &&
  g.eval("flashText").includes("无尽模式"), "S6: continueEndless survives sr-status throw, loop scheduled");

// S7 僵尸局守卫：update 每帧抛错连续 30 帧强制结算（10 帧内仍隔离续跑，见 R7 段）
g = boot({});
g.eval("start(); const bad2 = {emoji: '🎄', flying: false, w: 44, h: 58, y: GROUND};" +
  "Object.defineProperty(bad2, 'x', { get() { throw new Error('boom'); } });" +
  "obstacles = [bad2]; lastTs = 1000; loopAcc = 0;");
for (let i = 1; i <= 35; i++) g.eval("loop(" + (1000 + i * 16.7) + ")");
assert(g.eval("running") === false && g.eval("finalized") === true && g.els["overlay"].hidden === false,
  "S7: 30 consecutive update throws force-settle instead of zombie run");

// R6-2 月亮固定位置点月面计数、黎明月亮不可见时判定失效
g = boot({}); g.eval("start(); dist = 400; coins = 0;"); // 月面固定逻辑 (830,56) -> client (341,23)
for (let i = 0; i < 5; i++) {
  fire(g, "game", "pointerdown", { isPrimary: true, button: 0, pointerId: 1, clientX: 341, clientY: 23 });
  fire(g, "game", "pointerup", { pointerId: 1 });
}
assert(g.eval("player.jumps") === 0 && g.eval("coins") >= 12,
  "R6-2: tapping fixed moon counts, grants coins: jumps=" + g.eval("player.jumps") + " coins=" + g.eval("coins"));
g.eval("dist = 4000; player.jumps = 0;"); // alpha<0.3 月亮几乎不可见，判定区失效
fire(g, "game", "pointerdown", { isPrimary: true, button: 0, pointerId: 1, clientX: 341, clientY: 23 });
assert(g.eval("player.jumps") === 1, "R6-2: invisible dawn moon does not eat jump");

// R6-7 预警标记在 overlay 之上；彩虹光环落在精灵光环同位不双环
g = boot({}); g.eval("start(); window._order = [];" +
  "ArisuEffects.drawOverlay = () => window._order.push('overlay');" +
  "ctx.fillText = (t) => { if (String(t).includes('◀')) window._order.push('marker'); };" +
  "obstacles = [{x: 920, emoji: '🎄', flying: false, w: 44, h: 58, y: GROUND}]; curSpeedNow = 720; draw();");
assert(g.eval("window._order.indexOf('overlay')") >= 0 &&
  g.eval("window._order.indexOf('overlay')") < g.eval("window._order.indexOf('marker')"),
  "R6-7: edge warning drawn after effects overlay: " + g.eval("JSON.stringify(window._order)"));
g = boot({}); g.eval("start();");
["up", "up", "down", "down", "left", "right", "left", "right", "b", "a"].forEach((a) => g.eval("egg('onInput', '" + a + "')"));
assert(g.eval("egg('_state').rainbowT") > 0, "R6-7: konami rainbow active");
g.eval("window._haloRects = []; window._translates = [];" +
  "ctx.roundRect = (x, y, w, h) => window._haloRects.push([x, y, w, h]);" +
  "ctx.translate = (x, y) => window._translates.push([x, y]);" +
  "player.y = GROUND; player.ducking = false; player.runPhase = 0; hatT = 0; obstacles = []; items = []; coinList = []; draw();");
{
  // R7-2 彩虹环与精灵光环同形（27x7 圆角矩形）且锚点在 y-54
  const rainbow = g.eval("window._haloRects.filter(([x, y, w, h]) => w === 27 && h === 7)");
  const anchor = g.eval("window._translates.filter(([x, y]) => Math.abs(y - (GROUND - 54)) < 2)");
  assert(rainbow.length >= 1 && anchor.length >= 1,
    "R7-2: rainbow halo same-shape rect at sprite halo anchor (y-54): rects=" +
    JSON.stringify(rainbow) + " translates=" + JSON.stringify(g.eval("window._translates")));
}

// W12 HUD 最佳封顶 4219 与 records 同口径
g = boot({}); g.eval("start(); save.best = 4219; dist = 6000; updateHud();");
assert(String(g.els["hud-best"].textContent) === "4219", "W12: HUD best capped at 4219 in endless: " + g.els["hud-best"].textContent);
g.eval("save.best = 100; dist = 3000; updateHud();");
assert(String(g.els["hud-best"].textContent) === "3000", "W12: HUD best still tracks current run under cap");

// ---- Round7 变异盲区回归（M1/M2/M4/M6，见 review-round7-code.md）----

// M1 双循环守卫：计数 raf 下 start/暂停连按/scheduleLoop 连调都只许
// 一条待跑循环；跑一帧后恰好重排一条。删 scheduleLoop 守卫必须红。
g = boot({});
g.eval("start();");
assert(g._rafPending() === 1, "M1: start schedules exactly one raf: " + g._rafPending());
g.eval("scheduleLoop(); scheduleLoop(); scheduleLoop();");
assert(g._rafPending() === 1, "M1: repeated scheduleLoop does not double-schedule: " + g._rafPending());
g.eval("togglePause(); togglePause(); togglePause(); togglePause();");
assert(g._rafPending() === 1, "M1: pause toggles keep exactly one raf: " + g._rafPending());
g.eval("lastTs = performance.now();");
g._runRaf(performance.now() + 16.7);
assert(g._rafPending() === 1, "M1: loop frame reschedules exactly one raf: " + g._rafPending());

// M2 HUD id 真接线：未知 id 返回 null（harness 不自动造元素），
// hud-coins/hud-dist 真写进 index 静态元素。拼错 id 必须红。
g = boot({});
assert(g.document.getElementById("hud-coinz") === null, "M2: unknown id returns null, harness does not invent elements");
g.eval("start(); coins = 42; dist = 1234; updateHud();");
assert(String(g.els["hud-coins"].textContent) === "42",
  "M2: hud-coins shows coins: " + g.els["hud-coins"].textContent);
assert(String(g.els["hud-dist"].textContent) === "1234",
  "M2: hud-dist shows dist: " + g.els["hud-dist"].textContent);

// M6 拾取 arpeggio 真调用（spy）：金币拾取走 arpeggio(combo) 且不叠
// 990 beep；arpeggio 返回 false 时回退 beep。删 arpeggio 调用必须红。
g = boot({}); g.eval("start(); window._arp = []; window._beeps = [];" +
  "ArisuMusic.arpeggio = (step) => { window._arp.push(step); return true; };" +
  "beep = (f) => window._beeps.push(f);" +
  "combo = 3; coins = 0; obstacles = []; items = []; coinList = [{x: player.x, y: player.y - 34}]; update(0.001);");
assert(JSON.stringify(g.eval("window._arp")) === "[3]",
  "M6: coin pickup calls arpeggio(combo): " + g.eval("JSON.stringify(window._arp)"));
assert(!g.eval("window._beeps.includes(990)"), "M6: arpeggio success does not stack coin beep");
g.eval("ArisuMusic.arpeggio = () => false; lastCoinBeep = 0;" +
  "coinList = [{x: player.x, y: player.y - 34}]; update(0.001);");
assert(g.eval("window._beeps.includes(990)"), "M6: arpeggio failure falls back to coin beep");

// M4 fx 续播真跑：里程碑武装 fxAnimUntil 后结算停局，loop 仍逐帧
// 重排（烟花不冻在结算页后），到期后停排。只断言武装不够——
// 删 loop 续播重排的变异必须红。
g = boot({}); g.eval("start(); dist = 499.9; speed = 720; stamina = 100;" +
  "obstacles = []; items = []; coinList = []; update(0.05);");
assert(g.eval("fxAnimUntil > performance.now()"), "M4 setup: milestone arms fxAnimUntil");
g.eval("gameOver();");
assert(g.eval("running") === false, "M4 setup: settled, run stopped");
g._rafQueue.clear(); g.eval("rafId = 0; scheduleLoop();");
assert(g._rafPending() === 1, "M4: fx continuation schedules a frame after settlement");
let fxFrames = 0;
for (let i = 0; i < 5; i++) {
  g.eval("lastTs = performance.now();");
  g._runRaf(performance.now() + 16.7);
  if (g._rafPending() === 1) fxFrames++;
}
assert(fxFrames === 5, "M4: fx continuation keeps rescheduling while armed: " + fxFrames + "/5");
g.eval("fxAnimUntil = performance.now() - 1; lastTs = performance.now();");
g._runRaf(performance.now() + 16.7);
assert(g._rafPending() === 0, "M4: fx continuation stops after fxAnimUntil expires");

// ---- Round7 回归（X1/X3/X6/X7/X8/X9 + 视觉 app 侧 + T1/T3/T4/T5/T7/T8/T9/S11/S14）----

// X1 真实关页顺序：visibilitychange 自动暂停 -> pagehide 必须落账
g = boot({}); g.eval("start(); dist = 500; coins = 10;");
g.document.hidden = true;
fireWindow(g, "visibilitychange", {});
assert(g.eval("paused") === true && g.eval("save.points") === 0, "X1: hidden auto-pauses, no settle yet");
fireWindow(g, "pagehide", {});
assert(g.eval("running") === false && g.eval("save.points") > 0 && g.eval("save.runs") === 1,
  "X1: hidden->pagehide settles the auto-paused run instead of evaporating it");
// T9 blur 自动暂停（写明口径）+ blur 后关页照常结算
g = boot({}); g.eval("start(); dist = 500; coins = 10;");
fireWindow(g, "blur", {});
assert(g.eval("paused") === true && g.eval("save.points") === 0, "T9: blur auto-pauses visible window");
fireWindow(g, "pagehide", {});
assert(g.eval("running") === false && g.eval("save.points") > 0, "X1: blur-paused run pagehide settles");
// 短局关页不结算、局数不计（两边一致）
g = boot({}); g.eval("start(); dist = 50;");
g.document.hidden = true;
fireWindow(g, "visibilitychange", {});
fireWindow(g, "pagehide", {});
assert(g.eval("save.points") === 0 && g.eval("save.runs") === 0 && g.eval("running") === true,
  "X1/X8: short run pagehide neither settles nor counts");

// X3 面板 desc 与 index 静态文案同步：只有一个第一优先、速度含封顶
g = boot({}); g.eval("save.points = 9999; renderUpgrades();");
{
  const panel = ["up-stamina", "up-speed", "up-luck"].map((id) => g.els[id].innerHTML).join("|");
  assert(g.els["up-luck"].innerHTML.includes("第一优先") && g.els["up-stamina"].innerHTML.includes("第二优先"),
    "X3: luck first, stamina second in live panel: " + panel);
  assert(panel.split("第一优先").length === 2 && !panel.includes("先点"),
    "X3: exactly one first-priority, no stale 先点: " + panel);
  assert(g.els["up-speed"].innerHTML.includes("封顶+30"), "X3: speed desc states bonus cap");
}

// X6 无尽段越过单局门槛：不补判但结算页写明；冲线页预告口径
g = boot({}); g.eval("start(); runTime = 110; coins = 95; dist = 4218.9; speed = 720; stamina = 80; obstacles = []; items = []; coinList = []; update(0.05);");
assert(g.eval("finishSnapshot.coins") < 200, "X6 setup: snapshot coins under 200: " + g.eval("finishSnapshot.coins"));
assert(g.els["overlay-text"].innerHTML.includes("单局成就已按冲线时成绩判定"),
  "X6: finish overlay states single-run judging point");
g.eval("continueEndless(); coins = 260; drinksRun = 12; dist = 4500; stamina = 0.01; obstacles = []; items = []; coinList = []; spawnT = 99; itemT = 99; coinT = 99; update(0.05);");
assert(g.els["overlay-text"].innerHTML.includes("无尽段新达到单局成就门槛") &&
  g.els["overlay-text"].innerHTML.includes("金币 200") &&
  g.els["overlay-text"].innerHTML.includes("无尽段不补判"),
  "X6: endless threshold crossing explained on settlement: " + g.els["overlay-text"].innerHTML);
assert(g.eval("!loadAchievements().unlocked['coins-200']"), "X6: coins-200 not granted from endless segment");

// X8 局数单账：开局不计、结算计一次、save.runs 与 totals.runs 一致
g = boot({}); g.eval("start();");
assert(g.eval("save.runs") === 0, "X8: run not counted at start");
g.eval("dist = 500; gameOver();");
assert(g.eval("save.runs") === 1 && g.eval("loadAchievements().totals.runs") === 1,
  "X8: save.runs and totals.runs agree after settle");
g.eval("start(); dist = 4218.9; speed = 720; stamina = 80; obstacles = []; items = []; coinList = []; update(0.05);");
assert(g.eval("save.runs") === 2, "X8: finish line counts the run");
g.eval("continueEndless(); dist = 4500; stamina = 0.01; obstacles = []; items = []; coinList = []; spawnT = 99; itemT = 99; coinT = 99; update(0.05);");
assert(g.eval("save.runs") === 2 && g.eval("loadAchievements().totals.runs") === 2,
  "X8: endless finalize does not recount");

// X9 无尽段月亮可点：黎明 alpha 不再让判定永久失效，点月不跳、给金币
g = boot({}); g.eval("start(); dist = 5000; endless = true; finished4219 = true; coins = 0;");
for (let i = 0; i < 5; i++) {
  fire(g, "game", "pointerdown", { isPrimary: true, button: 0, pointerId: 1, clientX: 341, clientY: 23 });
  fire(g, "game", "pointerup", { pointerId: 1 });
}
assert(g.eval("player.jumps") === 0 && g.eval("coins") >= 12,
  "X9: endless moon tappable, grants coins without jumping: jumps=" + g.eval("player.jumps") + " coins=" + g.eval("coins"));

// R7-1 easter reducedMotion 接线：减动效彩虹静态单色 hsl(265) 无辉光
g = boot({}, { reduced: true }); g.eval("start();");
["up", "up", "down", "down", "left", "right", "left", "right", "b", "a"].forEach((a) => g.eval("egg('onInput', '" + a + "')"));
g.eval("window._strokes = []; ctx.stroke = () => window._strokes.push([String(ctx.strokeStyle), ctx.shadowBlur]);" +
  "obstacles = []; items = []; coinList = []; draw();");
assert(g.eval("window._strokes.some(([s, b]) => s.includes('hsl(265') && b === 0)"),
  "R7-1: easter rainbow static under reducedMotion: " + g.eval("JSON.stringify(window._strokes)"));
// S2 effects reduced 同步：偏好切换即 update(0) 同步，不等下一帧 loop
g = boot({});
g.eval("window._fxSync = null; ArisuEffects.update = (dt, opts) => { window._fxSync = opts; };");
g._reducedMq.matches = true;
g._reducedMq._l.forEach((f) => f({ matches: true }));
assert(g.eval("window._fxSync && window._fxSync.reducedMotion") === true,
  "S2: effects reducedMotion synced on preference change before next loop frame");

// R6-11 近景震屏接线：skipNearLayer + shake 内 drawNearLayer 在 drawGround 前
g = boot({}); g.eval("start(); window._order = []; window._bgOpts = null; shake = 0.3;" +
  "ArisuScenery.drawBackground = (c, w, h, gr, d, t, stage, opts) => { window._order.push('bg'); window._bgOpts = opts; };" +
  "ArisuScenery.drawNearLayer = () => window._order.push('near');" +
  "ArisuScenery.drawGround = () => window._order.push('ground');" +
  "ctx.translate = () => window._order.push('translate');" +
  "obstacles = []; items = []; coinList = []; draw();");
{
  const order = g.eval("window._order");
  assert(g.eval("window._bgOpts.skipNearLayer") === true, "R6-11: background told to skip near layer");
  assert(order.indexOf("bg") < order.indexOf("near") && order.indexOf("near") < order.indexOf("ground") &&
    order.slice(order.indexOf("bg"), order.indexOf("near")).includes("translate"),
    "R6-11: near layer drawn inside shake, before ground pools: " + JSON.stringify(order));
}

// R7-9 里程碑牌世界层：shake 内、玩家之前画，不糊脸
g = boot({}); g.eval("start(); dist = 490; shake = 0.3; window._order = [];" +
  "ctx.translate = () => window._order.push('translate');" +
  "ctx.fillText = (t) => { if (String(t).includes('🏁') || String(t).includes('500m')) window._order.push('sign'); };" +
  "ArisuSprites.drawPlayer = () => window._order.push('player');" +
  "obstacles = []; items = []; coinList = []; draw();");
{
  const order = g.eval("window._order");
  assert(order.includes("sign") && order.indexOf("translate") < order.indexOf("sign") &&
    order.indexOf("sign") < order.indexOf("player"),
    "R7-9: milestone sign inside shake, behind player: " + JSON.stringify(order));
}

// R7-10 长 flash 不盖月亮：竖屏横幅右缘避开月亮区（月心 W-70=490）
g = boot({}, { portrait: true }); g.eval("start(); window._rects = [];" +
  "ctx.roundRect = (x, y, w, h) => window._rects.push([x, y, w, h]);" +
  "flashText = '长'.repeat(60); flashT = 1.6; flashKind = 'info'; obstacles = []; items = []; coinList = []; draw();");
{
  const banner = g.eval("window._rects.filter(([x, y, w, h]) => w >= 300 && y < 120)");
  assert(banner.length >= 1 && banner.every(([x, y, w]) => x + w <= 460),
    "R7-10: long flash banner right edge clears moon zone: " + JSON.stringify(banner));
}

// T1 drawIsolated 深度平衡 + 标量补全：多 save 抛错 / 多 restore 都不泄漏
g = boot({}); g.eval("start(); window._depth = 0;" +
  "ctx.save = () => window._depth++; ctx.restore = () => window._depth--;" +
  "ArisuSprites.drawPlayer = () => { ctx.save(); ctx.save(); ctx.filter = 'blur(9px)'; ctx.shadowOffsetX = 77; throw new Error('boom'); };" +
  "obstacles = []; items = []; coinList = []; draw();");
assert(g.eval("window._depth") === 0, "T1: unbalanced extra saves balanced back: depth=" + g.eval("window._depth"));
assert(g.eval("ctx.filter") === "none" && g.eval("ctx.shadowOffsetX") === 0,
  "T1: filter/shadowOffset reset after module throw");
g = boot({}); g.eval("start(); window._depth = 0;" +
  "ctx.save = () => window._depth++; ctx.restore = () => window._depth--;" +
  "ArisuSprites.drawPlayer = () => { ctx.restore(); ctx.restore(); };" +
  "obstacles = []; items = []; coinList = []; draw();");
assert(g.eval("window._depth") === 0, "T1: unbalanced extra restores balanced back: depth=" + g.eval("window._depth"));

// T3 音频全局抛错不吃结算/不冻按钮
g = boot({}); g.eval("start(); stopMusic = () => { throw new Error('music boom'); };" +
  "dist = 4218.9; speed = 720; stamina = 80; obstacles = []; items = []; coinList = []; update(0.05);");
assert(g.eval("pendingFinish") === true && g.eval("save.points") > 0 && g.els["overlay"].hidden === false,
  "T3: stopMusic throw does not eat finish settlement");
g = boot({}); g.eval("start(); stopMusic = () => { throw new Error('music boom'); }; dist = 500; gameOver();");
assert(g.eval("save.points") > 0 && g.els["overlay"].hidden === false,
  "T3: stopMusic throw does not eat game-over settlement");
g = boot({}); g.eval("setMuted = () => { throw new Error('mute boom'); };");
g.els["sound-btn"]._h.click({});
assert(g.eval("soundOn") === false && g.els["sound-btn"].textContent.includes("音效关"),
  "T3: setMuted throw still syncs sound button");

// T4 stamina HUD 缓存后写：style 抛错后同 pct 重试成功
g = boot({}); g.eval("start(); stamina = 80; updateHud();");
assert(g.els["stamina-pct"].textContent === "80%", "T4 setup: stamina pct 80");
Object.defineProperty(g.els["stamina-fill"].style, "width", { configurable: true, set() { throw new Error("style boom"); } });
g.eval("stamina = 50; updateHud();");
assert(g.els["stamina-pct"].textContent === "80%", "T4: style throw leaves pct stale that frame");
Object.defineProperty(g.els["stamina-fill"].style, "width", { configurable: true, writable: true, value: "" });
g.eval("updateHud();");
assert(g.els["stamina-pct"].textContent === "50%", "T4: same pct retries after style recovers (cache not pre-written)");

// T5 applyViewportWidth DOM 抛错不断 fitCanvas
g = boot({});
{
  const origGet = g.document.getElementById;
  g.document.getElementById = (id) => { if (id === "game-shell") throw new Error("shell boom"); return origGet(id); };
}
g.eval("onViewportResize();");
assert(g.eval("W") === 900 && g.els["game"].width > 0, "T5: resize survives game-shell throw, fitCanvas ran");

// T7 双标签陈旧存档不整段覆盖；买升级不被 max 顶回
g = boot({}); g.eval("start(); dist = 500; gameOver();");
g.localStorage._["arisu-marathon"] = JSON.stringify({ best: 3500, points: 245, runs: 5, bestEndless: 0, bestTime: 0, up: { stamina: 2, speed: 0, luck: 0 } });
g.eval("start();");
assert(g.eval("save.points") >= 245 && g.eval("save.best") === 3500 && g.eval("save.up.stamina") === 2,
  "T7: external tab progress merged, not overwritten: points=" + g.eval("save.points"));
g.eval("dist = 350; gameOver();");
{
  const stored = JSON.parse(g.localStorage._["arisu-marathon"]);
  assert(stored.points >= 245 && stored.best === 3500 && stored.runs === 6,
    "T7: settlement keeps other tab's points/best: " + JSON.stringify(stored));
}
g = boot({ "arisu-marathon": '{"points":500}' }); g.eval("renderUpgrades();");
g.els["up-stamina"]._h.click({ preventDefault() {} });
assert(JSON.parse(g.localStorage._["arisu-marathon"]).points === 470,
  "T7: upgrade spend persisted, not resurrected by merge");

// T8 flash 合并长度上限
g = boot({}); g.eval("start(); clearFlashState(); flash('当前', 'bad');" +
  "for (let i = 0; i < 20; i++) flash('教学条目第' + i + '条内容很长很长很长', 'info');");
assert(g.eval("flashQueue.every((q) => q.text.length <= 72)"),
  "T8: merged flash capped at 72 chars: " + g.eval("JSON.stringify(flashQueue.map((q) => q.text.length))"));

// S11 死亡粒子续播 + flash 不冻；effects 缺失里程碑不武装空转
g = boot({}); g.eval("start(); dist = 500; gameOver();");
assert(g.eval("fxAnimUntil > performance.now()"), "S11: death arms fx continuation");
g.eval("flashText = '续播'; flashT = 1.6; flashQueue = []; lastTs = performance.now(); loop(lastTs + 100);");
assert(g.eval("flashT") < 1.6, "S11: flash decays during fx continuation frames: " + g.eval("flashT"));
g = boot({}); g.eval("start(); ArisuEffects = undefined; fxAnimUntil = 0;" +
  "dist = 499.9; speed = 720; stamina = 100; obstacles = []; items = []; coinList = []; update(0.05);");
assert(g.eval("milestonesHit.has(500) && fxAnimUntil === 0"),
  "S11: milestone without effects module does not arm empty continuation");

// S14 双解锁行合并 + 雪球 travel 重排含 roll；S7 streak 暂停清零；buffs 连击在前
g = boot({});
{
  const merged = g.eval("appendAchText('<br>🏆 成就解锁：A（成就奖励 +10 分）', '<br>🏆 成就解锁：B（成就奖励 +25 分）')");
  assert(merged.split("成就解锁").length === 2 && merged.includes("A、B") && merged.includes("+35"),
    "S14: two unlock lines merged into one: " + merged);
}
g = boot({}, { portrait: true }); g.eval("start(); speed = 720; lastKind = 'snow'; lastRoll = 170; lastSpawnTravel = 810;");
g.matchMedia = () => ({ matches: false });
g.eval("applyViewportWidth();");
assert(Math.abs(g.eval("lastSpawnTravel") - 890) < 1,
  "S14: snowball spawn travel remapped with roll ratio: " + g.eval("lastSpawnTravel"));
g = boot({}); g.eval("start(); updateErrorStreak = 29; togglePause(); togglePause();");
assert(g.eval("updateErrorStreak") === 0, "S7: pause/resume clears update error streak");
g.eval("combo = 3; shield = true; updateHud();");
assert(g.els["buffs"].textContent.startsWith("🔥x3"), "R6-12: combo first in buffs, not ellipsis fodder");

console.log("STATE OK");
