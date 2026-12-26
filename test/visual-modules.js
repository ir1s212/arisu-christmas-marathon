// 视觉模块 stub 断言：scenery / sprites / effects 的每帧调用量上限、
// reducedMotion 确定性、W/H clamp、渐变稳态、粒子池上限。
// 方法：计数版假 CanvasRenderingContext2D（方法调用 / fill / stroke / 渐变创建 /
// 属性赋值 / save-restore 配平 / globalAlpha 泄漏），模块经 vm 新鲜加载、
// Math.random 换固定种子，effects 的随机粒子也可复现。调用量上限按 2026-12-26
// 实测最大值留约 20% 余量——超限说明某帧绘制量膨胀，先查是不是重复绘制/缓存失效，
// 不要直接抬上限。运行：node test/visual-modules.js
const fs = require("fs"), path = require("path"), vm = require("vm");
const root = path.join(__dirname, "..");
const H = 360, GROUND = 259.2; // 与 app.js 逻辑坐标一致

let checks = 0;
function assert(c, m) {
  checks++;
  if (!c) { console.error("FAIL:", m); process.exit(1); }
}
function assertEq(a, b, m) { assert(a === b, m + " (got " + a + ", want " + b + ")"); }

// ---------- 计数 ctx stub ----------
// 属性走真实存取 + save/restore 状态栈（与真 canvas 一致，setFill 之类的
// 「同值不重复 set」守卫才能测出真实赋值量）；渐变对象带序号，trace 可比对。
const METHODS = ["save", "restore", "beginPath", "closePath", "moveTo", "lineTo",
  "quadraticCurveTo", "bezierCurveTo", "arc", "ellipse", "rect", "clip", "fill",
  "stroke", "fillRect", "strokeRect", "clearRect", "fillText", "strokeText",
  "translate", "rotate", "scale", "transform", "setTransform", "setLineDash",
  "createLinearGradient", "createRadialGradient", "measureText", "drawImage"];
function makeCtx(trace) {
  const props = { fillStyle: "#000", strokeStyle: "#000", globalAlpha: 1,
    globalCompositeOperation: "source-over", lineWidth: 1, lineCap: "butt",
    lineJoin: "miter", lineDashOffset: 0, font: "10px sans-serif",
    textAlign: "start", textBaseline: "alphabetic" };
  const st = { calls: 0, fills: 0, strokes: 0, gradients: 0, sets: 0,
    saves: 0, restores: 0, byMethod: {} };
  const stack = [];
  let gid = 0;
  const ser = (v) => typeof v === "number" ? String(Math.round(v * 10000) / 10000)
    : Array.isArray(v) ? "[" + v.map(ser).join(",") + "]"
    : (v && v.__gid != null) ? "grad#" + v.__gid : String(v);
  const ctx = {};
  for (const name of METHODS) ctx[name] = (...args) => {
    st.calls++; st.byMethod[name] = (st.byMethod[name] || 0) + 1;
    if (name === "fill" || name === "fillRect" || name === "fillText") st.fills++;
    if (name === "stroke" || name === "strokeRect" || name === "strokeText") st.strokes++;
    if (name === "save") { st.saves++; stack.push(Object.assign({}, props)); }
    if (name === "restore") { st.restores++; const p = stack.pop(); if (p) Object.assign(props, p); }
    if (trace) trace.push(name + "(" + args.map(ser).join(",") + ")");
    if (name === "createLinearGradient" || name === "createRadialGradient") {
      st.gradients++;
      const id = ++gid;
      return { __gid: id, addColorStop(off, col) {
        st.calls++; st.byMethod.addColorStop = (st.byMethod.addColorStop || 0) + 1;
        if (trace) trace.push("grad#" + id + ".addColorStop(" + ser(off) + "," + ser(col) + ")");
      } };
    }
    if (name === "measureText") return { width: String(args[0]).length * 10 };
    return undefined;
  };
  for (const k of Object.keys(props)) Object.defineProperty(ctx, k, {
    get: () => props[k],
    set: (v) => { st.sets++; if (trace) trace.push(k + "=" + ser(v)); props[k] = v; },
  });
  ctx.__stats = st; ctx.__props = props;
  return ctx;
}

// ---------- 模块新鲜加载（状态隔离 + 固定种子随机） ----------
function mulberry(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 15), z | 1);
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  };
}
function load(file, opts) {
  opts = opts || {};
  const m = Object.create(Math);
  m.random = mulberry(opts.seed == null ? 12345 : opts.seed);
  const g = { console, Math: m,
    matchMedia: () => ({ matches: !!opts.reducedMq, addEventListener() {}, addListener() {} }) };
  g.window = g;
  vm.createContext(g);
  vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), g, { filename: file });
  return g;
}

// ---------- 断言工具 ----------
function checkBalanced(label, ctx) {
  assertEq(ctx.__stats.saves, ctx.__stats.restores, label + ": save/restore 配平");
  assertEq(ctx.__props.globalAlpha, 1, label + ": globalAlpha 不泄漏");
}
function assertCap(label, st, caps) {
  console.log("  " + label.padEnd(38),
    "calls=" + st.calls, "fills=" + st.fills, "strokes=" + st.strokes,
    "grad=" + st.gradients, "sets=" + st.sets);
  assert(st.fills > 0, label + ": 应有实际绘制（防空跑假绿）");
  for (const k of Object.keys(caps))
    assert(st[k] <= caps[k], label + ": " + k + "=" + st[k] + " 超上限 " + caps[k]);
}
// 多帧扫参取每项最大值（每帧新 ctx = 渐变冷缓存的最坏帧）；逐帧查配平
function sweepMax(label, frames, fn) {
  const max = { calls: 0, fills: 0, strokes: 0, gradients: 0, sets: 0 };
  for (let i = 0; i < frames; i++) {
    const ctx = makeCtx();
    fn(ctx, i);
    checkBalanced(label + " f" + i, ctx);
    for (const k of Object.keys(max)) max[k] = Math.max(max[k], ctx.__stats[k]);
  }
  return max;
}
function traceOf(fn) { const a = []; fn(makeCtx(a)); return a.join("\n"); }
function assertTraceEq(a, b, m) {
  checks++;
  if (a !== b) {
    const la = a.split("\n"), lb = b.split("\n");
    let i = 0;
    while (i < Math.min(la.length, lb.length) && la[i] === lb[i]) i++;
    console.error("FAIL:", m, "\n  first diff line", i, ":\n   A:", la[i], "\n   B:", lb[i]);
    process.exit(1);
  }
}

// =====================================================================
// 1. 调用量上限
// =====================================================================
console.log("[caps] scenery 背景+地面（dist 全程扫参，冷缓存帧）");
{
  const S = load("scenery.js").ArisuScenery;
  S.setReducedMotion(false);
  for (const [W, caps] of [
    [900, { calls: 3800, fills: 440, strokes: 110, gradients: 16, sets: 640 }],
    [560, { calls: 2550, fills: 305, strokes: 68, gradients: 15, sets: 430 }],
  ]) {
    const max = sweepMax("scenery W" + W, 80, (ctx, i) => {
      const d = i * 53; // 0..4187 覆盖四阶段与阶段过渡
      S.drawBackground(ctx, W, H, GROUND, d, d * 0.013);
      S.drawGround(ctx, W, H, GROUND, d, d * 0.013);
    });
    assertCap("scenery bg+ground W" + W, max, caps);
  }
}

console.log("[caps] sprites 实体（t/phase 扫参）");
{
  const P = load("sprites.js").ArisuSprites;
  P.setReducedMotion(false);
  assertCap("player plain", sweepMax("player plain", 60, (ctx, i) =>
    P.drawPlayer(ctx, { x: 120, y: GROUND, runPhase: i * 0.37 }, { t: i / 20, groundY: GROUND })),
    { calls: 710, fills: 95, strokes: 78, gradients: 1, sets: 225 });
  assertCap("player full buff (空中+全状态)", sweepMax("player full", 60, (ctx, i) =>
    P.drawPlayer(ctx, { x: 120, y: GROUND - 80, runPhase: i * 0.37, vy: -200, jumps: 2 },
      { t: i / 20, groundY: GROUND, shield: true, burst: true, skate: true, hat: true, combo: 12, invuln: 0.4 })),
    { calls: 1030, fills: 125, strokes: 110, gradients: 3, sets: 335 });
  for (const e of ["🎄", "🦉", "🦇", "⛄", "🎁", "🧊", "🪨", "⚪"]) {
    const flying = e === "🦉" || e === "🦇";
    assertCap("obstacle " + e, sweepMax("obstacle " + e, 40, (ctx, i) =>
      P.drawObstacle(ctx, { x: 500, y: flying ? GROUND - 52 : GROUND, emoji: e, flying, snowball: e === "⚪" }, GROUND, i / 20)),
      { calls: 320, fills: 42, strokes: 34, gradients: 2, sets: 80 });
  }
  for (const e of ["🥤", "🧲", "🛡", "⚡", "🛼", "🎅", "🎁", "❤", "⭐", "🍬", "🪙"]) {
    assertCap("item " + e, sweepMax("item " + e, 40, (ctx, i) =>
      P.drawItem(ctx, { x: 500, y: 180, emoji: e }, i / 20)),
      { calls: 135, fills: 16, strokes: 13, gradients: 2, sets: 42 });
  }
  assertCap("coin", sweepMax("coin", 60, (ctx, i) =>
    P.drawCoin(ctx, { x: 500, y: 180 }, i / 20)),
    { calls: 70, fills: 8, strokes: 8, gradients: 3, sets: 26 });
  assertCap("typical entities frame", sweepMax("typical entities", 60, (ctx, i) => {
    const t = i / 20;
    P.drawPlayer(ctx, { x: 120, y: GROUND, runPhase: i * 0.37 }, { t, groundY: GROUND, shield: true, combo: 4 });
    P.drawObstacle(ctx, { x: 520, y: GROUND, emoji: "🎄" }, GROUND, t);
    P.drawObstacle(ctx, { x: 700, y: GROUND - 52, emoji: "🦉", flying: true }, GROUND, t);
    P.drawItem(ctx, { x: 620, y: 180, emoji: "⚡" }, t);
    for (let j = 0; j < 7; j++) P.drawCoin(ctx, { x: 300 + j * 40, y: 180 }, t + j * 0.13);
  }), { calls: 1830, fills: 215, strokes: 175, gradients: 14, sets: 595 });
}

console.log("[caps] effects draw+overlay");
{
  // 正常奔跑（多随机种子取最大）
  let max = { calls: 0, fills: 0, strokes: 0, gradients: 0, sets: 0 };
  for (const seed of [1, 7, 99]) {
    const E = load("effects.js", { seed }).ArisuEffects;
    E.setQuality(2);
    const m = sweepMax("effects normal", 60, (ctx, i) => {
      E.update(1 / 60, { running: true, speed: 520, playerX: 120, playerY: GROUND });
      E.draw(ctx, 900, H, GROUND, 10 + i / 60);
      E.drawOverlay(ctx, 900, H, 10 + i / 60, "夜晚");
    });
    for (const k of Object.keys(max)) max[k] = Math.max(max[k], m[k]);
  }
  assertCap("effects normal W900", max,
    { calls: 870, fills: 40, strokes: 24, gradients: 5, sets: 100 });

  // 里程碑烟花 burst(70) 后衰减全程
  max = { calls: 0, fills: 0, strokes: 0, gradients: 0, sets: 0 };
  for (const seed of [1, 7, 99, 4242]) {
    const E = load("effects.js", { seed }).ArisuEffects;
    E.setQuality(2);
    E.update(1 / 60, { running: true, speed: 520, playerX: 120, playerY: GROUND });
    E.burst(450, 140, ["#ffd75e", "#ff8fb2"], 70);
    const m = sweepMax("effects burst70", 60, (ctx, i) => {
      E.update(1 / 60, { running: true, speed: 520, playerX: 120, playerY: GROUND });
      E.draw(ctx, 900, H, GROUND, 10 + i / 60);
      E.drawOverlay(ctx, 900, H, 10 + i / 60, "极光");
    });
    for (const k of Object.keys(max)) max[k] = Math.max(max[k], m[k]);
  }
  assertCap("effects burst70 W900", max,
    { calls: 1120, fills: 120, strokes: 24, gradients: 5, sets: 215 });
}

console.log("[caps] 组合典型帧 W900 极光（scenery+effects+实体，冷缓存）");
{
  const S = load("scenery.js").ArisuScenery; S.setReducedMotion(false);
  const P = load("sprites.js").ArisuSprites; P.setReducedMotion(false);
  const E = load("effects.js", { seed: 99 }).ArisuEffects; E.setQuality(2);
  E.update(1 / 60, { running: true, speed: 520, playerX: 120, playerY: GROUND });
  const max = sweepMax("combined", 60, (ctx, i) => {
    const d = 2200 + i * 0.22, t = i / 60;
    E.update(1 / 60, { running: true, speed: 520, playerX: 120, playerY: GROUND });
    S.drawBackground(ctx, 900, H, GROUND, d, t, "aurora");
    E.draw(ctx, 900, H, GROUND, t);
    S.drawGround(ctx, 900, H, GROUND, d, t);
    P.drawPlayer(ctx, { x: 120, y: GROUND, runPhase: t * 9 }, { t, groundY: GROUND, shield: true, combo: 4 });
    P.drawObstacle(ctx, { x: 520, y: GROUND, emoji: "🎄" }, GROUND, t);
    P.drawObstacle(ctx, { x: 700, y: GROUND - 52, emoji: "🦉", flying: true }, GROUND, t);
    P.drawItem(ctx, { x: 620, y: 180, emoji: "⚡" }, t);
    for (let j = 0; j < 7; j++) P.drawCoin(ctx, { x: 300 + j * 40, y: 180 }, t + j * 0.13);
    E.drawOverlay(ctx, 900, H, t, "极光");
  });
  assertCap("combined typical W900 aurora", max,
    { calls: 6350, fills: 655, strokes: 290, gradients: 33, sets: 1250 });
}

// =====================================================================
// 2. reducedMotion 确定性：动画时钟冻结 => 同 dist/实体、任意 t 绘制轨迹全等
// =====================================================================
console.log("[reduced] scenery");
{
  // 未手动设置时跟随系统 prefers-reduced-motion
  const S0 = load("scenery.js", { reducedMq: true }).ArisuScenery;
  assertEq(S0.isReducedMotion(), true, "scenery 初始跟随系统 reduced-motion");
  const S = load("scenery.js").ArisuScenery;
  assertEq(S.setReducedMotion(true), true, "setReducedMotion 返回新值");
  for (const [stage, dist] of [["aurora", 2200], ["night", 1100]]) {
    const tr = (t) => traceOf((ctx) => {
      S.drawBackground(ctx, 900, H, GROUND, dist, t, stage);
      S.drawGround(ctx, 900, H, GROUND, dist, t);
    });
    assertTraceEq(tr(1), tr(999.5), "scenery reduced " + stage + ": t 无关轨迹全等");
    S.setReducedMotion(false);
    assert(tr(1) !== tr(2), "scenery normal " + stage + ": t 变化轨迹应不同（防假绿）");
    S.setReducedMotion(true);
  }
  // opts.reducedMotion 持久生效：只给背景传，地面同帧跟随
  S.setReducedMotion(false);
  const viaOpts = traceOf((ctx) => {
    S.drawBackground(ctx, 900, H, GROUND, 2200, 7, "aurora", { reducedMotion: true });
    S.drawGround(ctx, 900, H, GROUND, 2200, 7);
  });
  assertEq(S.isReducedMotion(), true, "opts.reducedMotion 持久生效");
  const viaSetter = traceOf((ctx) => {
    S.drawBackground(ctx, 900, H, GROUND, 2200, 7, "aurora");
    S.drawGround(ctx, 900, H, GROUND, 2200, 7);
  });
  assertTraceEq(viaOpts, viaSetter, "opts 与 setReducedMotion 等效");
}

console.log("[reduced] sprites");
{
  const P = load("sprites.js").ArisuSprites;
  P.setReducedMotion(true);
  assertEq(P.getReducedMotion(), true, "sprites getReducedMotion");
  const cases = [
    // invuln 剩余秒数不同也全等：减动效下常亮半透明、不闪烁
    ["player", (t, inv) => traceOf((ctx) => P.drawPlayer(ctx,
      { x: 120, y: GROUND, runPhase: 1.3 },
      { t, groundY: GROUND, shield: true, combo: 9, invuln: inv }))],
    ["obstacle owl", (t) => traceOf((ctx) =>
      P.drawObstacle(ctx, { x: 500, y: GROUND - 52, emoji: "🦉", flying: true }, GROUND, t))],
    ["item", (t) => traceOf((ctx) => P.drawItem(ctx, { x: 500, y: 180, emoji: "⚡" }, t))],
    ["coin", (t) => traceOf((ctx) => P.drawCoin(ctx, { x: 500, y: 180 }, t))],
  ];
  for (const [label, tr] of cases)
    assertTraceEq(tr(1, 0.31), tr(999.5, 0.97), "sprites reduced " + label + ": t 无关轨迹全等");
  P.setReducedMotion(false);
  assert(cases[3][1](1) !== cases[3][1](1.4), "sprites normal coin: t 变化轨迹应不同（防假绿）");
  // 逐调用 opts 覆盖全局：全局关 + opts 开 == 全局开
  const perCall = traceOf((ctx) => P.drawCoin(ctx, { x: 500, y: 180 }, 999.5, { reducedMotion: true }));
  P.setReducedMotion(true);
  assertTraceEq(perCall, cases[3][1](999.5), "sprites 逐调用 opts.reducedMotion 覆盖全局");
}

console.log("[reduced] effects");
{
  // overlay（色调/光晕/速度线/近层雪）：reduced 时光晕不呼吸 => t 无关全等
  const overlayTrace = (reduced, t) => {
    const E = load("effects.js", { seed: 4242 }).ArisuEffects;
    E.setQuality(2);
    E.update(1 / 60, { running: true, speed: 520, reducedMotion: reduced, playerX: 120, playerY: GROUND });
    return traceOf((ctx) => E.drawOverlay(ctx, 900, H, t, "极光"));
  };
  assertTraceEq(overlayTrace(true, 5), overlayTrace(true, 999),
    "effects reduced overlay: t 无关轨迹全等");
  assert(overlayTrace(false, 5) !== overlayTrace(false, 999),
    "effects normal overlay: t 变化轨迹应不同（防假绿）");

  // burst 粒子数：reduced 严格按 ceil(n*0.45) 减量（+光环），以 draw 的 arc 增量计
  const burstDelta = (reduced, n) => {
    const E = load("effects.js", { seed: 777 }).ArisuEffects;
    E.setQuality(2);
    E.update(0.001, { running: false, reducedMotion: reduced });
    const base = makeCtx(); E.draw(base, 900, H, GROUND, 1);
    E.burst(450, 180, "#ffd75e", n);
    const ctx = makeCtx(); E.draw(ctx, 900, H, GROUND, 1);
    return { delta: (ctx.__stats.byMethod.arc || 0) - (base.__stats.byMethod.arc || 0),
             baseArcs: base.__stats.byMethod.arc || 0 };
  };
  assertEq(burstDelta(false, 40).delta, 42, "burst(40) = 40 火花 + 2 光环");
  assertEq(burstDelta(true, 40).delta, 20, "reduced burst(40) = ceil(40*.45)=18 + 2 光环");
  assert(burstDelta(true, 40).baseArcs < burstDelta(false, 40).baseArcs,
    "reduced 雪量少于 normal");
}

// =====================================================================
// 3. W/H clamp 与非法入参：巨大有限值等价于上界，不挂死、不膨胀
// =====================================================================
console.log("[clamp] W/H 上界与非法入参");
{
  const S = load("scenery.js").ArisuScenery;
  S.setReducedMotion(false);
  const statsOf = (fn) => { const ctx = makeCtx(); fn(ctx); checkBalanced("clamp", ctx); return ctx.__stats; };
  const atCap = statsOf((ctx) => {
    S.drawBackground(ctx, 4096, H, GROUND, 2200, 1, "aurora");
    S.drawGround(ctx, 4096, H, GROUND, 2200, 1);
  });
  const huge = statsOf((ctx) => {
    S.drawBackground(ctx, 1e9, H, GROUND, 2200, 1, "aurora");
    S.drawGround(ctx, 1e9, H, GROUND, 2200, 1);
  });
  for (const k of ["calls", "fills", "strokes", "gradients", "sets"])
    assertEq(huge[k], atCap[k], "scenery W=1e9 等价 W=4096: " + k);
  const hCap = statsOf((ctx) => S.drawBackground(ctx, 900, 2048, GROUND, 2200, 1, "aurora"));
  const hHuge = statsOf((ctx) => S.drawBackground(ctx, 900, 1e9, GROUND, 2200, 1, "aurora"));
  assertEq(hHuge.calls, hCap.calls, "scenery H=1e9 等价 H=2048: calls");
  assertEq(S.moonCenter(1e9).x, 4096 - S.MOON_X_FROM_RIGHT, "moonCenter W clamp");
  assert(S.isMoonTap(1e9, 4096 - S.MOON_X_FROM_RIGHT, S.MOON_Y, 1100), "isMoonTap clamp 后圆心命中");
  assert(!S.isMoonTap(900, 10, 10, 1100), "isMoonTap 远处不命中");
  for (const W of [0, -5, NaN, Infinity]) {
    const ctx = makeCtx();
    S.drawBackground(ctx, W, H, GROUND, 2200, 1, "aurora");
    S.drawGround(ctx, W, H, GROUND, 2200, 1);
    assertEq(ctx.__stats.calls, 0, "scenery 非法 W=" + W + " 不绘制");
  }
}
{
  const fxTrace = (W) => {
    const E = load("effects.js", { seed: 2026 }).ArisuEffects;
    E.setQuality(2);
    E.update(1 / 60, { running: true, speed: 520, playerX: 120, playerY: GROUND });
    return traceOf((ctx) => {
      E.draw(ctx, W, H, GROUND, 5);
      E.drawOverlay(ctx, W, H, 5, "夜晚");
    });
  };
  assertTraceEq(fxTrace(1e9), fxTrace(4096), "effects W=1e9 等价 W=4096 轨迹全等");
  const E = load("effects.js").ArisuEffects;
  for (const W of [0, -5, NaN, Infinity]) {
    const ctx = makeCtx();
    E.draw(ctx, W, H, GROUND, 5);
    E.drawOverlay(ctx, W, H, 5, "夜晚");
    assertEq(ctx.__stats.calls, 0, "effects 非法 W=" + W + " 不绘制");
  }
}
{
  const P = load("sprites.js").ArisuSprites;
  const ctx = makeCtx();
  P.drawPlayer(ctx, null, { t: 1 });
  P.drawObstacle(ctx, null, GROUND, 1);
  P.drawItem(ctx, { x: 1, y: 2, emoji: "⚡", got: true }, 1);
  P.drawCoin(ctx, { x: 1, y: 2, got: true }, 1);
  assertEq(ctx.__stats.calls, 0, "sprites 空实体/已拾取不绘制");
  P.drawPlayer(null, { x: 1, y: 2 }, { t: 1 }); // 不抛错即过
  checks++;
}

// =====================================================================
// 4. 渐变稳态：同 ctx 连续帧不逐帧新建渐变（缓存命中）
// =====================================================================
console.log("[gradient] 稳态新建量");
{
  const S = load("scenery.js").ArisuScenery;
  S.setReducedMotion(false);
  const ctx = makeCtx();
  const per = [];
  for (let i = 0; i < 6; i++) {
    const b = ctx.__stats.gradients;
    S.drawBackground(ctx, 900, H, GROUND, 2200, 3.3, "aurora");
    S.drawGround(ctx, 900, H, GROUND, 2200, 3.3);
    per.push(ctx.__stats.gradients - b);
  }
  assert(per[0] > 0, "scenery 首帧建渐变");
  assertEq(per.slice(1).reduce((a, b) => a + b, 0), 0,
    "scenery 同帧重复: 第 2 帧起渐变新建=0 (" + per.join(",") + ")");
  // 推进中（dist/t 逐帧变）：量化缓存下每帧至多少量、平均 <1
  const ctx2 = makeCtx();
  const per2 = [];
  for (let i = 0; i < 120; i++) {
    const b = ctx2.__stats.gradients;
    S.drawBackground(ctx2, 900, H, GROUND, 2200 + i * 0.22, i / 60, "aurora");
    S.drawGround(ctx2, 900, H, GROUND, 2200 + i * 0.22, i / 60);
    per2.push(ctx2.__stats.gradients - b);
  }
  const steady = per2.slice(10);
  assert(Math.max.apply(null, steady) <= 4,
    "scenery 推进稳态每帧渐变 <=4 (max=" + Math.max.apply(null, steady) + ")");
  assert(steady.reduce((a, b) => a + b, 0) / steady.length <= 1,
    "scenery 推进稳态平均渐变 <=1/帧");
}
{
  const P = load("sprites.js").ArisuSprites;
  P.setReducedMotion(false);
  const gradRun = (label, frames, fn) => {
    const ctx = makeCtx();
    const per = [];
    for (let i = 0; i < frames; i++) {
      const b = ctx.__stats.gradients;
      fn(ctx, i / 60);
      per.push(ctx.__stats.gradients - b);
    }
    console.log("  " + label.padEnd(38), "first=" + per[0],
      "total" + frames + "f=" + per.reduce((a, b) => a + b, 0));
    return per;
  };
  const coins = gradRun("sprites 7 coins", 60, (ctx, t) => {
    for (let j = 0; j < 7; j++) P.drawCoin(ctx, { x: 300 + j * 40, y: 180 }, t + j * 0.13);
  });
  assertEq(Math.max.apply(null, coins.slice(30)), 0, "金币翻面量化缓存: 30 帧后零新建");
  assert(coins.reduce((a, b) => a + b, 0) <= 12, "7 金币 60 帧渐变总新建 <=12");
  const player = gradRun("sprites player shield+combo", 120, (ctx, t) =>
    P.drawPlayer(ctx, { x: 120, y: GROUND, runPhase: t * 9 },
      { t, groundY: GROUND, shield: true, combo: 9 }));
  assert(player.reduce((a, b) => a + b, 0) <= 3, "玩家护盾/连击光晕 120 帧总新建 <=3");
  const item = gradRun("sprites item", 120, (ctx, t) =>
    P.drawItem(ctx, { x: 500, y: 180, emoji: "⚡" }, t));
  assert(item.reduce((a, b) => a + b, 0) <= 8, "道具呼吸光晕 120 帧总新建 <=8（半径量化）");
}
{
  const E = load("effects.js", { seed: 5 }).ArisuEffects;
  E.setQuality(2);
  E.update(1 / 60, { running: true, speed: 520, playerX: 120, playerY: GROUND });
  const ctx = makeCtx();
  const per = [];
  for (let i = 0; i < 10; i++) {
    const b = ctx.__stats.gradients;
    E.draw(ctx, 900, H, GROUND, 5 + i / 60);
    E.drawOverlay(ctx, 900, H, 5 + i / 60, "极光");
    per.push(ctx.__stats.gradients - b);
  }
  // 稳态 3/帧 = 雪面光泽 + 玩家倒影 + 顶部光晕（暗角按尺寸缓存不重建）
  assert(per[0] <= 4, "effects 首帧渐变 <=4 (" + per.join(",") + ")");
  assert(Math.max.apply(null, per.slice(1)) <= 3,
    "effects 稳态每帧渐变 <=3 (" + per.join(",") + ")");
}

// =====================================================================
// 5. 粒子池上限：burst 钳制、池打满不超 420、速度线不超 64、衰减清零
// =====================================================================
console.log("[pool] 粒子池 / 速度线上限");
{
  const burstDelta = (n) => {
    const E = load("effects.js", { seed: 777 }).ArisuEffects;
    E.setQuality(2);
    E.update(0.001, { running: false });
    const base = makeCtx(); E.draw(base, 900, H, GROUND, 1);
    E.burst(450, 180, "#ffd75e", n);
    const ctx = makeCtx(); E.draw(ctx, 900, H, GROUND, 1);
    return (ctx.__stats.byMethod.arc || 0) - (base.__stats.byMethod.arc || 0);
  };
  assertEq(burstDelta(140), 142, "burst(140) = 140 + 2 光环");
  assertEq(burstDelta(100000), 142, "burst(n) 钳制到 140");

  const E = load("effects.js", { seed: 606 }).ArisuEffects;
  E.setQuality(2);
  E.update(0.001, { running: false });
  const base = makeCtx(); E.draw(base, 900, H, GROUND, 1);
  const baseArcs = base.__stats.byMethod.arc || 0;
  for (let i = 0; i < 50; i++) E.burst(450, 180, "#ffd75e", 140); // 7000 颗砸进 420 池
  const full = makeCtx(); E.draw(full, 900, H, GROUND, 1);
  checkBalanced("pool full", full);
  const alive = (full.__stats.byMethod.arc || 0) - baseArcs;
  console.log("  pool hammered 50x burst(140): alive arcs=" + alive);
  assert(alive <= 420, "粒子池不超上限 420 (alive=" + alive + ")");
  assert(alive >= 400, "池确实打满（防空跑假绿）(alive=" + alive + ")");
  assertCap("effects pool-full draw", full.__stats,
    { calls: 2000, fills: 510, strokes: 12, gradients: 2, sets: 540 });
  for (let i = 0; i < 600; i++) E.update(1 / 60, { running: false }); // 10s 衰减
  const dead = makeCtx(); E.draw(dead, 900, H, GROUND, 20);
  const left = (dead.__stats.byMethod.arc || 0) - baseArcs;
  assert(left <= 2, "10s 后粒子全部衰减 (left=" + left + ")");
  E.reset();
  const afterReset = makeCtx(); E.draw(afterReset, 900, H, GROUND, 21);
  assert((afterReset.__stats.byMethod.arc || 0) - baseArcs <= 2, "reset 后无残留粒子");
}
{
  // 速度线：速度突增触发，overlay stroke = 速度线(<=64) + 近层雪晶臂(1)；
  // reduced 时整组关停
  const maxOverlayStrokes = (reduced) => {
    const E = load("effects.js", { seed: 31337 }).ArisuEffects;
    E.setQuality(2);
    for (let i = 0; i < 60; i++)
      E.update(1 / 60, { running: true, speed: 400, reducedMotion: reduced, playerX: 120, playerY: GROUND });
    let max = 0;
    for (let i = 0; i < 120; i++) {
      E.update(1 / 60, { running: true, speed: 1100, reducedMotion: reduced, playerX: 120, playerY: GROUND });
      const ctx = makeCtx();
      E.drawOverlay(ctx, 900, H, 20 + i / 60, "夜晚");
      max = Math.max(max, ctx.__stats.byMethod.stroke || 0);
    }
    return max;
  };
  const normal = maxOverlayStrokes(false);
  console.log("  speed lines overlay strokes: normal max=" + normal + " reduced max=0");
  assert(normal >= 10, "速度突增确实出速度线（防假绿）(max=" + normal + ")");
  assert(normal <= 65, "速度线不超上限 64 (+雪晶臂 1) (max=" + normal + ")");
  assertEq(maxOverlayStrokes(true), 0, "reduced 关速度线");
}

console.log("VISUAL-MODULES OK (" + checks + " checks)");
