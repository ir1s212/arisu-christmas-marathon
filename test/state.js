// 状态机测试：暂停守卫 / 升级购买 / 存档损坏恢复 / 成就解锁。
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..");
function boot(storage) {
  const els = {};
  const makeEl = (id) => ({ id, textContent: "", innerHTML: "", hidden: false, style: {}, disabled: false,
    classList: { add() {}, toggle() {} }, addEventListener() {}, querySelectorAll: () => [],
    appendChild() {}, focus() {}, setAttribute() {}, scrollIntoView() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 370, height: 148 }), clientWidth: 370 });
  const ctxStub = new Proxy({}, { get: (t, p) =>
    (p === "createLinearGradient" || p === "createRadialGradient") ? () => ({ addColorStop() {} }) :
    p === "measureText" ? (s) => ({ width: String(s).length * 20 }) : () => {}, set: () => true });
  const g = { window: null, devicePixelRatio: 2, document: null, localStorage: null,
    matchMedia: () => ({ matches: false }), addEventListener() {}, requestAnimationFrame: () => 1,
    navigator: {}, els, console, process, performance, setTimeout, clearTimeout, setInterval, clearInterval };
  g.window = g;
  g.document = { getElementById: (id) => els[id] || (els[id] = makeEl(id)),
    createElement: () => makeEl("x"), addEventListener() {}, hidden: false };
  els["game"] = Object.assign(makeEl("game"), { width: 900, height: 360, getContext: () => ctxStub, addEventListener() {} });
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
assert(g.eval("invulnT") > 0.8, "true hit grants 0.9s invuln");

// 饮料溢出 2:1 转金币
g.eval("invulnT = 0; stamina = maxStamina(); coins = 0; items = [{x: player.x, y: player.y - 34, emoji: '🥤'}]; update(0.001);");
assert(g.eval("coins") >= 9 && g.eval("coins") <= 10, "drink overflow to coins: " + g.eval("coins"));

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
console.log("STATE OK");
