// 无头冒烟：stub DOM 后加载全部模块，真跑一局到结算 + 完赛结算。
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..");
const els = {};
function makeEl(id) {
  return { id, textContent: "", innerHTML: "", hidden: false, style: {}, disabled: false,
    classList: { add() {}, toggle() {} }, addEventListener() {}, querySelectorAll: () => [],
    appendChild() {}, focus() {}, setAttribute() {}, scrollIntoView() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 370, height: 148 }), clientWidth: 370 };
}
const ctxStub = new Proxy({}, {
  get: (t, p) => {
    if ((p === "createLinearGradient" || p === "createRadialGradient")) return () => ({ addColorStop() {} });
    if (p === "measureText") return (s) => ({ width: String(s).length * 20 });
    return () => {};
  }, set: () => true });
global.window = global;
global.devicePixelRatio = 3;
global.document = { getElementById: (id) => els[id] || (els[id] = makeEl(id)),
  createElement: () => makeEl("x"), addEventListener() {}, hidden: false };
els["game"] = Object.assign(makeEl("game"), { width: 900, height: 360, getContext: () => ctxStub, addEventListener() {} });
global.localStorage = { _: {}, getItem(k) { return this._[k] || null; }, setItem(k, v) { this._[k] = v; } };
global.matchMedia = () => ({ matches: false });
global.addEventListener = () => {};
global.requestAnimationFrame = () => 0;
global.navigator = {};
const code = ["achievements.js", "easter.js", "music.js", "theme.js", "scenery.js", "sprites.js", "effects.js", "app.js"]
  .map((f) => fs.readFileSync(path.join(root, f), "utf8")).join("\n");
const test = `
let finishes = 0; const soakDists = [];
for (let run = 0; run < 12; run++) {
  save.up = { stamina: 2, speed: 1, luck: 2 }; start();
  let sts = performance.now();
  for (let i = 0; i < 60 * 240 && running; i++) {
    sts += 16.7;
    const near = obstacles.filter(o => !o.hit && !o.smashed && o.x > player.x && o.x < player.x + 150).sort((a,b)=>a.x-b.x)[0];
    if (near) { if (near.flying) { if (player.y >= GROUND - 1) player.ducking = true; }
      else if (player.y >= GROUND - 1 && near.x < player.x + 105) jump(); }
    else if (player.y >= GROUND - 1) player.ducking = false;
    loop(sts);
  }
  soakDists.push(Math.floor(dist)); if (dist >= 4219) finishes++;
}
console.log("soak dists:", soakDists.join(","), "finishes:", finishes + "/12");
let assert = (c, m) => { if (!c) { console.error("FAIL:", m); process.exit(1); } };
// 飞鸟几何：站立必撞、下蹲必躲（先 reset 清掉 soak 残留的护盾/无敌帧）
reset();
obstacles = [{ x: player.x, emoji: "🦉", flying: true, w: 44, h: 36, y: GROUND - 52 }];
player.y = GROUND; player.ducking = false; stamina = 100; hits = 0;
update(0.001); assert(hits === 1, "standing must hit bird");
reset(); obstacles = [{ x: player.x, emoji: "🦉", flying: true, w: 44, h: 36, y: GROUND - 52 }];
player.y = GROUND; player.ducking = true; hits = 0;
update(0.001); assert(hits === 0, "ducking must dodge bird");
// 真跑一局
start();
let ts = performance.now();
for (let i = 0; i < 3600 && running; i++) { ts += 16.7; if (i % 45 === 0) jump(); loop(ts); }
console.log("run: dist=" + Math.floor(dist) + " coins=" + coins + " hits=" + hits + " running=" + running);
assert(els["overlay"].hidden === false || running, "game over overlay or still running");
// 完赛结算
if (!running) start();
dist = 4218; speed = 2000; ts += 100; lastTs = ts - 16.7; loop(ts);
assert(!running && Math.floor(dist) === 4219, "finish settlement at 4219");
assert(els["overlay"].hidden === false, "finish overlay shown");
console.log("SMOKE OK");
`;
eval(code + test);
