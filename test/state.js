// 状态机测试：暂停守卫 / 升级购买 / 存档损坏恢复 / 成就解锁。
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..");
function boot(storage) {
  const els = {};
  const makeEl = (id) => {
    const el = { id, textContent: "", innerHTML: "", hidden: false, style: {}, disabled: false, _h: {}, _cls: {},
      addEventListener(t, f) { this._h[t] = f; }, querySelectorAll: () => [],
      appendChild() {}, focus() {}, setAttribute() {}, scrollIntoView() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 370, height: 148 }), clientWidth: 370 };
    el.classList = { add() {}, toggle(c, f) { el._cls[c] = !!f; } };
    return el;
  };
  const ctxStub = new Proxy({}, { get: (t, p) =>
    (p === "createLinearGradient" || p === "createRadialGradient") ? () => ({ addColorStop() {} }) :
    p === "measureText" ? (s) => ({ width: String(s).length * 20 }) : () => {}, set: () => true });
  const g = { window: null, devicePixelRatio: 2, document: null, localStorage: null,
    matchMedia: () => ({ matches: false }), addEventListener() {}, requestAnimationFrame: () => 1,
    navigator: {}, els, console, process, performance, setTimeout, clearTimeout, setInterval, clearInterval };
  g.window = g;
  g.document = { getElementById: (id) => els[id] || (els[id] = makeEl(id)),
    createElement: () => makeEl("x"), addEventListener() {}, hidden: false,
    querySelector: (sel) => els[sel] || (els[sel] = makeEl(sel)) };
  els["game"] = Object.assign(makeEl("game"), { width: 900, height: 360, getContext: () => ctxStub });
  g.localStorage = { _: Object.assign({}, storage), getItem(k) { return this._[k] || null; }, setItem(k, v) { this._[k] = v; } };
  const vm = require("vm");
  const code = ["achievements.js", "easter.js", "music.js", "theme.js", "app.js"]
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

// 升级购买扣分与满级
g.eval("save.points = 1000; renderUpgrades();");
const before = g.eval("save.points");
g.eval("document.getElementById('up-stamina')"); // 存在即可，购买逻辑走同一路径模拟：
g.eval("save.points -= upgradeCost(save.up.stamina); save.up.stamina++; persist(); renderUpgrades();");
assert(g.eval("save.points") === before - 30 && g.eval("save.up.stamina") === 1, "upgrade deducts");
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
assert(g.eval("coins") >= 8 && g.eval("coins") <= 9, "drink +18 overflow to coins: " + g.eval("coins"));

// 擦身连击：地面 gap<64 计连击；飞鸟下蹲不计
g = boot({});
g.eval("start(); player.y = GROUND - 100; player.vy = -400; obstacles = [{x: player.x - 40, emoji: '🎄', flying: false, w: 44, h: 58, y: GROUND}]; update(0.001);");
assert(g.eval("combo") === 1, "ground near-miss combo");
g.eval("combo = 0; player.y = GROUND; player.vy = 0; player.ducking = true; obstacles = [{x: player.x - 40, emoji: '🦉', flying: true, w: 44, h: 36, y: GROUND - 52}]; update(0.001);");
assert(g.eval("combo") === 0, "ducking under bird no combo");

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
fire(g, "game", "pointerdown", { isPrimary: true, button: 0, pointerId: 1, clientX: 341, clientY: 10 });
assert(g.eval("player.jumps") === 0, "moon tap no jump");
fire(g, "game", "pointerup", { pointerId: 1 });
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

// R9 饮料保底 + 饮料 +18
g = boot({}); g.eval("start(); itemsSinceDrink = 2; spawnItem();");
assert(g.eval("items[items.length-1].emoji") === "🥤", "drink pity forces drink");
assert(g.eval("itemsSinceDrink") === 0, "pity counter resets on drink spawn");
g.eval("stamina = 50; items = [{x: player.x, y: player.y - 34, emoji: '🥤'}]; update(0.001);");
assert(g.eval("stamina") > 67.9 && g.eval("stamina") <= 68, "drink +18: " + g.eval("stamina"));

// S8 磁铁每吸 10 币 +1 耐力
g = boot({}); g.eval("start(); magnetT = 8; magnetCoins = 9; stamina = 50; coinList = [{x: player.x, y: player.y - 34}]; update(0.001);");
assert(g.eval("stamina") > 50.9, "magnet 10 coins +1 stamina: " + g.eval("stamina"));

// R10 到达间隔：地面→雪球生成间隔补差，雪球→地面可缩短，到达间隔一致
g = boot({});
const gapGS = g.eval("spawnInterval('ground','snow',600,0.8)");
const gapSG = g.eval("spawnInterval('snow','ground',600,0.8)");
assert(gapGS > 0.8 && gapSG < 0.8, "arrival-gap spawn interval: " + gapGS + "/" + gapSG);
assert(Math.abs((gapGS + 820 / 730 - 820 / 600) - 0.8) < 0.01, "snow arrival gap preserved");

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

// R13 速度 Lv.5 文案如实
g = boot({}); g.eval("save.up.speed = 5; save.points = 9999; renderUpgrades();");
assert(g.els["up-speed"].innerHTML.includes("减耗已满"), "speed lv5 desc honest");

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

console.log("STATE OK");
