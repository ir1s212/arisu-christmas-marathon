"use strict";
// scenery.js — 圣诞马拉松场景视差模块：远景 / 中景 / 近景分层，纯 Canvas 矢量绘制，无素材、无 emoji。
//
// 集成方法（主爱丽丝集成时）：
// 1. index.html 在 app.js 之前加一行：<script src="scenery.js"></script>
// 2. app.js 的 draw() 里，用下面两行替换原有的 skyGradient/aurora/月亮/远山小树/
//    地面渐变/跑道压痕那一段（实体、金币、障碍、雪花仍在之后照常画）：
//      ArisuScenery.drawBackground(ctx, W, H, GROUND, dist, tSec, themeStage(dist));
//      ArisuScenery.drawGround(ctx, W, H, GROUND, dist, tSec);
//    tSec 为秒数（如 performance.now() / 1000）。stage 可省略，省略时按 dist 推导。
//
// 接口：
//   ArisuScenery.drawBackground(ctx, W, H, GROUND, dist, t, stage[, opts])
//     天空渐变（按 stage）+ 星星闪烁/流星（夜晚）+ 极光带（极光阶段）+ 月亮光晕
//     + 黄昏/黎明高空日轮（让开道具航道） + 远山雪顶（视差 0.1）+ 丘陵（0.18）
//     + 中景松林剪影两层（0.3 / 0.5，疏林分档高、基线贴同层地形带、均矮于障碍树，无彩灯/礼物/星顶）
//     + 远处小屋窗光/烟囱炊烟（0.42）+ 近景栅栏/雪堆/路灯（0.8）+ 地平线雾带。
//   ArisuScenery.drawGround(ctx, W, H, GROUND, dist, t[, opts])
//     opts 可选：布尔值或 { reducedMotion: bool, stage: 阶段 }（drawGround 的 opts 也可直接传
//     阶段字符串，单独调用时地面配色不必依赖上一次 drawBackground 的强制 stage）。
//   ArisuScenery.MOON / MOON_X_FROM_RIGHT / MOON_Y / MOON_R / MOON_HIT_R / MOON_MIN_ALPHA
//     月亮固定坐标单一真相（R6-2）：圆心 (W-MOON_X_FROM_RIGHT, MOON_Y)、不随 dist 漂移/瞬移；
//     点按判定请用 isMoonTap(W,x,y,dist)（圆形判定 r=MOON_HIT_R，月面 alpha<MOON_MIN_ALPHA 时失效），
//     不要再在 app/easter 各写一份矩形死区。moonCenter(W) 返回 {x,y,r,hitR}。
//   ArisuScenery.drawNearLayer(ctx, W, H, GROUND, dist, t, stage[, opts])
//     单独画近景层（雪堆/栅栏/路灯，0.8）；drawBackground 传 opts.skipNearLayer=true 时
//     跳过近景，集成方可在 shake translate 内补画本函数，使路灯本体与 drawGround 的光池同抖对齐（R6-11）。
//   ArisuScenery.setReducedMotion(bool) / isReducedMotion()
//     减动效开关：停流星、极光流动/垂帘、星星与彩灯闪烁、路灯闪烁、炊烟与雪粒闪光
//     （动画时间冻结在静态相位，极光带/彩灯/炊烟保留静态形态，视差滚动不受影响）。
//     未手动设置时自动跟随系统 prefers-reduced-motion 并监听其变化；手动设置后以手动为准。
//     drawBackground/drawGround 的 opts.reducedMotion 与 setReducedMotion 等效且会持久生效，
//     只给背景传 opts 时地面同帧跟随。
//     雪地渐变（随 dist 变色）+ 雪面高光带 + 地面边缘冰蓝线 + 跑道压痕/脚印（视差 1.0）
//     + 闪光雪粒 + 冰面斑块 + 路灯光池（与背景路灯对齐，0.8）+ 前景雪堆（1.15）。
//
// 约定：
//   - 逻辑坐标系 W×360（W=560 或 900 均可），GROUND 以传入参数为准（app.js 现为 H*0.72≈259，
//     传 292 也能正常画，地面纹理按 H-GROUND 的实际深度排布）。
//   - dist 单位是「米」（与 app.js / theme.js 一致），内部按 PX_PER_M=14 换算成世界像素
//     再乘各层视差系数——与 app.js 里程碑 (m - dist) * 14 的尺度一致，近景速度才跟得上实体。
//   - stage 兼容中文（黄昏/夜晚/极光/黎明，theme.js 的 themeStage 返回值）与英文
//     （dusk/night/aurora/dawn，含 sunset/evening/sunrise 别名，大小写不敏感）。
//     stage 与 dist 推导一致时（正常游戏）调色板按 dist 平滑插值、阶段过渡不跳变；
//     stage 与 dist 不一致时（预览/强制）用该阶段的代表调色板，drawGround 会跟随最近一次
//     强制 stage，直到 drawBackground 收到与 dist 一致的 stage 为止。
//   - 性能：所有伪随机位置在加载时用固定种子预计算成小数组；每帧只做平移取模与视口裁剪，
//     调色板插值写入复用 scratch 对象，不分配大数组、不使用 shadowBlur（光晕走径向渐变）。
//   - 容错：ctx 缺失 / W、H 非正数直接返回；dist、t 非数字按 0 处理，不产生 NaN 颜色。
//     W/H/GROUND 有上界 clamp（4096/2048/2048）、dist clamp 到 1e7，巨大有限值也不会让
//     按 W 步进的循环（栅栏/极光/丘陵）挂死；真实入参只有 560/900，不受影响。
//   - 性能补充：天空/地面/雾/极光/日月/路灯渐变按量化参数缓存复用（同 ctx、最多 96 条，
//     换 ctx 自动清空；渐变色量化到 4/255、alpha 量化到 0.01~0.04，肉眼无差）；
//     星星与闪光雪粒按 alpha 分 16 档批处理为每档一条路径一次 fill；静态表（极光带/
//     月坑/小屋窗位）为模块级常量，路灯位置回调遍历不建数组；W<900 时星星/雪粒/雪团
//     数量按 W/900 缩放（W560 约六成），极光/丘陵步长放大。
(function (global) {
  var PX_PER_M = 14;

  // ---------- 基础工具 ----------
  function finiteOr(v, fallback) {
    var n = Number(v);
    return isFinite(n) ? n : fallback;
  }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function mod(n, m) { return ((n % m) + m) % m; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smooth(t) { return t * t * (3 - 2 * t); }
  function rgb(c) { return "rgb(" + (c[0] | 0) + "," + (c[1] | 0) + "," + (c[2] | 0) + ")"; }
  function rgba(c, a) {
    return "rgba(" + (c[0] | 0) + "," + (c[1] | 0) + "," + (c[2] | 0) + "," + clamp(a, 0, 1).toFixed(3) + ")";
  }
  // 固定种子伪随机（mulberry32）：每次加载布局完全一致
  function rng(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) >>> 0;
      var z = s;
      z = Math.imul(z ^ (z >>> 15), z | 1);
      z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
      return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
    };
  }

  // 入参上界：防 W/H 有限但巨大时按 W 步进的循环挂死（评审第 4 条）
  var MAX_W = 4096, MAX_H = 2048, MAX_DIST = 1e7;

  // ---------- 月亮固定坐标（R6-2 单一真相，导出供 app/easter 判定共用） ----------
  // 圆心恒为 (W-70, 56)：不随 dist/world 漂移、无周期瞬移；判定为圆形 r=28
  // （月面 r19 + 容差），月面 alpha<0.3（黄昏/黎明几乎看不见）时判定失效、不吃跳跃。
  var MOON_X_FROM_RIGHT = 70, MOON_Y = 56, MOON_R = 19, MOON_HIT_R = 28, MOON_MIN_ALPHA = 0.3;
  var MOON = { xFromRight: MOON_X_FROM_RIGHT, y: MOON_Y, r: MOON_R, hitR: MOON_HIT_R, minAlpha: MOON_MIN_ALPHA };
  function moonCenter(W) {
    var w = Math.min(finiteOr(W, 0), MAX_W);
    return { x: w - MOON_X_FROM_RIGHT, y: MOON_Y, r: MOON_R, hitR: MOON_HIT_R };
  }

  // ---------- reducedMotion（减动效） ----------
  var reducedMotion = false, reducedManual = false;
  function setReducedMotion(v) {
    reducedMotion = !!v;
    reducedManual = true;
    return reducedMotion;
  }
  function isReducedMotion() { return reducedMotion; }
  // 解析可选 opts（布尔 / 阶段字符串 / {reducedMotion, stage}），返回阶段字符串或 null；
  // 显式给出的 reducedMotion 持久生效，背景/地面同帧一致。
  function applyOpts(opts) {
    if (opts == null) return null;
    if (typeof opts === "boolean") { setReducedMotion(opts); return null; }
    if (typeof opts === "string") return opts;
    if (typeof opts === "object") {
      if ("reducedMotion" in opts) setReducedMotion(opts.reducedMotion);
      if (typeof opts.stage === "string") return opts.stage;
    }
    return null;
  }
  // 未手动设置时跟随系统偏好并监听变化（老浏览器无 matchMedia 时静默跳过）
  try {
    if (global && typeof global.matchMedia === "function") {
      var mq = global.matchMedia("(prefers-reduced-motion: reduce)");
      if (mq) {
        reducedMotion = !!mq.matches;
        var onMqChange = function (e) { if (!reducedManual) reducedMotion = !!e.matches; };
        if (typeof mq.addEventListener === "function") mq.addEventListener("change", onMqChange);
        else if (typeof mq.addListener === "function") mq.addListener(onMqChange);
      }
    }
  } catch (e) { /* 忽略：保持默认 false */ }

  // ---------- 渐变缓存 ----------
  // 键为量化后的几何+颜色+alpha；同 ctx 复用，换 ctx 清空，上限 96 条整表清空防膨胀。
  // 渐变坐标是使用时的用户空间坐标：路灯光晕建在原点、绘制时 translate 复用；
  // 日/月光晕按 8px 网格量化中心（软光晕偏移不可见）。无渐变 API 的老 ctx 回退纯色字符串。
  var gradCache = {}, gradCacheCtx = null, gradCacheCount = 0;
  function gradGet(ctx, key) {
    if (ctx !== gradCacheCtx) { gradCache = {}; gradCacheCtx = ctx; gradCacheCount = 0; return null; }
    return gradCache[key] || null;
  }
  function gradPut(key, g) {
    if (gradCacheCount >= 96) { gradCache = {}; gradCacheCount = 0; }
    if (!gradCache[key]) gradCacheCount++;
    gradCache[key] = g;
    return g;
  }
  function makeLinear(ctx, x0, y0, x1, y1, fallback) {
    return typeof ctx.createLinearGradient === "function"
      ? ctx.createLinearGradient(x0, y0, x1, y1) : fallback;
  }
  function makeRadial(ctx, x0, y0, r0, x1, y1, r1, fallback) {
    return typeof ctx.createRadialGradient === "function"
      ? ctx.createRadialGradient(x0, y0, r0, x1, y1, r1) : fallback;
  }
  function hasStops(g) { return !!g && typeof g.addColorStop === "function"; }
  // 渐变色量化到 4/255 步进：dist 缓慢变化时缓存键稳定，色差不可见
  function qChan(v) { var q = Math.round(v / 4); return q < 0 ? 0 : q > 63 ? 63 : q; }
  function qRgb(c) {
    return "rgb(" + qChan(c[0]) * 4 + "," + qChan(c[1]) * 4 + "," + qChan(c[2]) * 4 + ")";
  }
  function qColorKey(c) { return (qChan(c[0]) << 12) | (qChan(c[1]) << 6) | qChan(c[2]); }

  // 白色 alpha 字符串缓存（0.01 步进）：星星/雪粒批处理与流星共用，免逐个拼字符串
  var WHITE_ALPHA = [];
  for (var wai = 0; wai <= 100; wai++) WHITE_ALPHA.push("rgba(255,255,255," + wai / 100 + ")");
  function whiteA(a) { return WHITE_ALPHA[Math.round(clamp(a, 0, 1) * 100)]; }

  // 数量按宽度缩放（W560 竖屏降量，评审第 8 条）：W>=900 满额，小屏按比例、下限保底
  function scaledCount(full, W, min) {
    var n = Math.round(full * Math.min(1, W / 900));
    return n < min ? min : n;
  }
  // 路灯闪烁（背景灯体与地面光池共用同一公式保证对齐）；reducedMotion 时恒定亮度
  function lampFlicker(x, t, pal) {
    return (reducedMotion ? 0.96 : 0.92 + 0.08 * Math.sin(t * 7 + x * 0.05)) * pal.lamp;
  }

  // ---------- 调色板关键帧（距离与 theme.js SKY_KEYS 对齐，天空色与 theme 完全一致） ----------
  // 每帧按 dist 在相邻关键帧间 smooth 插值；stage 强制时取代表距离采样。
  var KEYS = [
    { d: 0,    skyTop: [43, 45, 92],    skyMid: [116, 68, 106],  skyBot: [226, 132, 80],
      mtnBack: [104, 80, 118], mtn: [66, 54, 96], snowCap: [252, 226, 214], hill: [74, 58, 96],
      forestFar: [54, 46, 80], forestNear: [35, 37, 63], pineSnow: [214, 196, 220],
      fence: [76, 52, 50], cabin: [88, 60, 56], cabinRoof: [62, 42, 52], pile: [238, 220, 220],
      gTop: [242, 226, 214], gMid: [228, 208, 210], gBot: [200, 184, 202], edge: [168, 202, 232],
      groove: [136, 124, 166], drift: [226, 208, 218],
      star: 0.25, moon: 0.35, aurora: 0, lamp: 0.75, mist: 0.16, sun: 1, sunX: 0.32 },
    { d: 800,  skyTop: [10, 22, 38],    skyMid: [18, 38, 63],    skyBot: [26, 51, 80],
      mtnBack: [32, 50, 74], mtn: [21, 37, 59], snowCap: [206, 226, 246], hill: [24, 42, 62],
      forestFar: [16, 34, 50], forestNear: [10, 26, 38], pineSnow: [150, 182, 216],
      fence: [32, 36, 48], cabin: [40, 38, 50], cabinRoof: [26, 28, 42], pile: [196, 218, 240],
      gTop: [228, 240, 252], gMid: [200, 220, 242], gBot: [166, 194, 226], edge: [120, 186, 240],
      groove: [110, 148, 196], drift: [188, 212, 238],
      star: 1, moon: 1, aurora: 0, lamp: 1, mist: 0.1, sun: 0, sunX: 0.31 },
    { d: 1800, skyTop: [6, 18, 34],     skyMid: [10, 34, 52],    skyBot: [16, 58, 64],
      mtnBack: [24, 48, 60], mtn: [17, 37, 51], snowCap: [198, 236, 234], hill: [19, 44, 54],
      forestFar: [12, 36, 44], forestNear: [8, 28, 34], pineSnow: [140, 204, 200],
      fence: [28, 38, 44], cabin: [36, 40, 46], cabinRoof: [24, 32, 38], pile: [190, 230, 228],
      gTop: [224, 244, 242], gMid: [192, 226, 230], gBot: [154, 198, 210], edge: [110, 220, 214],
      groove: [96, 160, 172], drift: [182, 222, 224],
      star: 1, moon: 0.85, aurora: 1, lamp: 1, mist: 0.12, sun: 0, sunX: 0.3 },
    { d: 3000, skyTop: [24, 34, 72],    skyMid: [64, 62, 102],   skyBot: [128, 94, 108],
      mtnBack: [72, 68, 100], mtn: [50, 52, 82], snowCap: [232, 224, 238], hill: [58, 58, 90],
      forestFar: [42, 50, 74], forestNear: [29, 39, 59], pineSnow: [188, 196, 226],
      fence: [50, 46, 60], cabin: [62, 54, 64], cabinRoof: [44, 40, 56], pile: [222, 222, 238],
      gTop: [234, 232, 242], gMid: [210, 210, 230], gBot: [180, 184, 212], edge: [140, 196, 238],
      groove: [128, 138, 184], drift: [202, 204, 228],
      star: 0.45, moon: 0.5, aurora: 1, lamp: 0.85, mist: 0.18, sun: 0, sunX: 0.29 },
    { d: 4219, skyTop: [52, 84, 140],   skyMid: [158, 98, 98],   skyBot: [204, 142, 104],
      mtnBack: [120, 104, 130], mtn: [86, 80, 114], snowCap: [255, 238, 222], hill: [96, 86, 118],
      forestFar: [68, 74, 98], forestNear: [45, 59, 79], pineSnow: [236, 222, 224],
      fence: [82, 64, 64], cabin: [98, 74, 68], cabinRoof: [70, 52, 60], pile: [246, 232, 224],
      gTop: [246, 232, 216], gMid: [234, 214, 198], gBot: [208, 188, 188], edge: [150, 204, 240],
      groove: [148, 130, 150], drift: [230, 212, 200],
      star: 0, moon: 0.12, aurora: 0, lamp: 0.45, mist: 0.17, sun: 1, sunX: 0.28 },
  ];
  var COLOR_FIELDS = ["skyTop", "skyMid", "skyBot", "mtnBack", "mtn", "snowCap", "hill",
    "forestFar", "forestNear", "pineSnow", "fence", "cabin", "cabinRoof", "pile",
    "gTop", "gMid", "gBot", "edge", "groove", "drift"];
  var SCALAR_FIELDS = ["star", "moon", "aurora", "lamp", "mist", "sun", "sunX"];

  function makeScratch() {
    var s = {};
    for (var i = 0; i < COLOR_FIELDS.length; i++) s[COLOR_FIELDS[i]] = [0, 0, 0];
    for (var j = 0; j < SCALAR_FIELDS.length; j++) s[SCALAR_FIELDS[j]] = 0;
    return s;
  }
  var palBg = makeScratch();     // drawBackground 专用 scratch（复用，不逐帧分配）
  var palGround = makeScratch(); // drawGround 专用 scratch

  function samplePalette(out, dist) {
    var d = clamp(finiteOr(dist, 0), 0, KEYS[KEYS.length - 1].d);
    var i = 0;
    while (i < KEYS.length - 2 && d > KEYS[i + 1].d) i++;
    var a = KEYS[i], b = KEYS[i + 1];
    var t = smooth(clamp((d - a.d) / (b.d - a.d), 0, 1));
    for (var c = 0; c < COLOR_FIELDS.length; c++) {
      var f = COLOR_FIELDS[c], ca = a[f], cb = b[f], co = out[f];
      co[0] = lerp(ca[0], cb[0], t);
      co[1] = lerp(ca[1], cb[1], t);
      co[2] = lerp(ca[2], cb[2], t);
    }
    for (var s = 0; s < SCALAR_FIELDS.length; s++) {
      var sf = SCALAR_FIELDS[s];
      out[sf] = lerp(a[sf], b[sf], t);
    }
    // 极光不走关键帧插值：旧版 800→1800 插值使极光 800 米起渗入「夜晚」
    // （1400 米已 0.65）、3000→4219 插值使它残留进「黎明」（3300 米仍 0.25），
    // 与 theme.js auroraAlpha 及阶段名（极光 1400–3300）对不上。改用与
    // theme 完全相同的窗口：1400 淡入、1800–3000 全盛、3300 消失。
    out.aurora = d < 1400 || d > 3300 ? 0
      : d < 1800 ? (d - 1400) / 400
      : d > 3000 ? 1 - (d - 3000) / 300 : 1;
    return out;
  }

  // 月亮点按判定（R6-2）：圆形判定区与绘制圆心同源；给了 dist 时月面太淡（alpha<0.3）不判定。
  var palMoonTap = null;
  function isMoonTap(W, x, y, dist) {
    var w = Math.min(finiteOr(W, 0), MAX_W);
    if (w <= 0 || !isFinite(Number(x)) || !isFinite(Number(y))) return false;
    if (dist != null && isFinite(Number(dist))) {
      if (!palMoonTap) palMoonTap = makeScratch();
      if (samplePalette(palMoonTap, Number(dist)).moon < MOON_MIN_ALPHA) return false;
    }
    var dx = Number(x) - (w - MOON_X_FROM_RIGHT), dy = Number(y) - MOON_Y;
    return dx * dx + dy * dy <= MOON_HIT_R * MOON_HIT_R;
  }

  // ---------- stage 归一化（中英文兼容） ----------
  var STAGE_ALIAS = {
    "黄昏": "dusk", "dusk": "dusk", "sunset": "dusk", "evening": "dusk",
    "夜晚": "night", "night": "night",
    "极光": "aurora", "aurora": "aurora",
    "黎明": "dawn", "dawn": "dawn", "sunrise": "dawn",
  };
  var STAGE_SAMPLE_DIST = { dusk: 120, night: 1100, aurora: 2200, dawn: 3900 };
  function stageFromDist(dist) {
    var d = Math.max(0, finiteOr(dist, 0));
    if (d < 800) return "dusk";
    if (d < 1400) return "night";
    if (d < 3300) return "aurora";
    return "dawn";
  }
  function normalizeStage(stage) {
    if (typeof stage !== "string") return null;
    return STAGE_ALIAS[stage.trim().toLowerCase()] || STAGE_ALIAS[stage.trim()] || null;
  }
  // 最近一次 drawBackground 的强制 stage（与 dist 不一致时记录），供 drawGround 跟随
  var forcedStage = null;

  // ---------- 预计算布局（固定种子，加载时一次） ----------
  var LIGHT_COLORS = ["#ff5a5a", "#ffd94d", "#5ad2ff", "#7dd8a8", "#ff9ad5", "#ffa94d"];
  // 静态表（模块级常量，勿逐帧重建）
  var AURORA_BANDS = [
    { color: "80,255,170", baseY: 52, amp: 24, speed: 0.32, width: 66, alpha: 0.34 },
    { color: "60,220,255", baseY: 84, amp: 18, speed: 0.47, width: 46, alpha: 0.26 },
    { color: "190,120,255", baseY: 34, amp: 14, speed: 0.23, width: 38, alpha: 0.22 },
  ];
  var MOON_CRATERS = [[-6, -4, 4.2], [6, 3, 3.2], [-2, 8, 2.6], [9, -7, 2.2]];
  var CABIN_WINS = [-24, 14];

  // 星星/雪粒批处理 scratch（预分配复用）：按 alpha 分 16 档，每档一条路径一次 fill
  var BATCH_CAP = 288, batchX = [], batchY = [], batchS = [], batchB = [];
  function flushBatch(ctx, count) {
    if (count <= 0) return;
    var canRect = typeof ctx.rect === "function";
    for (var b = 1; b <= 16; b++) {
      var started = false;
      for (var i = 0; i < count; i++) {
        if (batchB[i] !== b) continue;
        if (!canRect) { // 无 rect 的老 ctx：逐个 fillRect，颜色仍按档复用
          if (!started) { ctx.fillStyle = whiteA(b / 16); started = true; }
          ctx.fillRect(batchX[i], batchY[i], batchS[i], batchS[i]);
          continue;
        }
        if (!started) { ctx.fillStyle = whiteA(b / 16); ctx.beginPath(); started = true; }
        ctx.rect(batchX[i], batchY[i], batchS[i], batchS[i]);
      }
      if (started && canRect) ctx.fill();
    }
  }

  var STARS = (function () {
    var r = rng(20261225), arr = [];
    for (var i = 0; i < 110; i++) {
      arr.push({
        x: r(), y: Math.pow(r(), 1.35) * 0.6, // 向天顶加密
        rad: 0.7 + r() * 1.3, phase: r() * Math.PI * 2,
        speed: 1.2 + r() * 2.2, cross: r() < 0.09,
      });
    }
    return arr;
  })();

  function makePeaks(seed, tile, count, hMin, hMax, wMin, wMax) {
    var r = rng(seed), arr = [], x = 0;
    for (var i = 0; i < count; i++) {
      var halfW = wMin + r() * (wMax - wMin);
      x += tile / count * (0.72 + r() * 0.56);
      arr.push({ x: x % tile, h: hMin + r() * (hMax - hMin), halfW: halfW, seed: r() * 10 });
    }
    return arr;
  }
  var MTN_TILE = 1500, MTN_BACK_TILE = 1700;
  var PEAKS = makePeaks(1125, MTN_TILE, 8, 92, 152, 130, 215);
  var PEAKS_BACK = makePeaks(778, MTN_BACK_TILE, 7, 62, 108, 150, 240);

  // R7-5 松林分三档高（矮/中/高洗牌分配，档内随机）：旧版 30+24 棵/1200
  // 同高同色挤成锯齿墙（竖屏同屏约 25 棵、每 15 实际px 一棵）；现砍三分之一
  // （20+16）并拉开高度档，疏密与高低都有节奏，障碍树不再混在墙里。
  function makeForest(seed, tile, count, tiers, decoratedEvery) {
    var r = rng(seed), arr = [], deck = [];
    for (var d = 0; d < count; d++) deck.push(d % tiers.length);
    for (var sh = count - 1; sh > 0; sh--) { // Fisher-Yates：三档均匀打散不扎堆
      var sj = Math.floor(r() * (sh + 1)), tmp = deck[sh];
      deck[sh] = deck[sj]; deck[sj] = tmp;
    }
    for (var i = 0; i < count; i++) {
      var tier = tiers[deck[i]];
      var h = tier[0] + r() * (tier[1] - tier[0]);
      arr.push({
        x: (i + 0.15 + r() * 0.7) * tile / count,
        h: h, w: h * (0.42 + r() * 0.16),
        phase: r() * Math.PI * 2,
        decorated: decoratedEvery > 0 && i % decoratedEvery === 2,
      });
    }
    return arr;
  }
  var FOREST_FAR_TILE = 1200, FOREST_NEAR_TILE = 1200;
  var FOREST_FAR = makeForest(3401, FOREST_FAR_TILE, 20, [[23, 29], [31, 37], [39, 45]], 0);
  var FOREST_NEAR = makeForest(9021, FOREST_NEAR_TILE, 16, [[27, 33], [35, 41], [43, 48]], 0);
  // 两层最高档仍矮于障碍树(约 57)，且不带装饰，不与障碍树抢语言（R6-3/R7-5）

  var CABIN_TILE = 1900;
  var CABINS = [
    { x: 300, s: 1, flip: 1, phase: 0.7 },
    { x: 1240, s: 0.78, flip: -1, phase: 3.1 },
  ];

  var PILE_TILE = 980;
  var PILES = (function () {
    var r = rng(551), arr = [];
    for (var i = 0; i < 7; i++) {
      arr.push({ x: (i + r() * 0.8) * PILE_TILE / 7, w: 44 + r() * 52, h: 10 + r() * 12 });
    }
    return arr;
  })();

  var SPARKLE_TILE = 900;
  var SPARKLES = (function () {
    var r = rng(2026), arr = [];
    for (var i = 0; i < 90; i++) {
      arr.push({ x: r() * SPARKLE_TILE, fy: Math.pow(r(), 0.8), phase: r() * Math.PI * 2, cross: r() < 0.14 });
    }
    return arr;
  })();

  var CLUMP_TILE = 860;
  var CLUMPS = (function () {
    var r = rng(881), arr = [];
    for (var i = 0; i < 36; i++) {
      arr.push({ x: r() * CLUMP_TILE, fy: 0.08 + r() * 0.88, rx: 12 + r() * 30, ice: r() < 0.35 });
    }
    return arr;
  })();

  var DRIFT_TILE = 1100;
  var DRIFTS = (function () {
    var r = rng(1212), arr = [];
    for (var i = 0; i < 7; i++) {
      arr.push({ x: (i + r() * 0.7) * DRIFT_TILE / 7, w: 90 + r() * 100, h: 6 + r() * 8 }); // R6-14/R7-6 前景雪堆降高+收窄减量，不横贯底沿
    }
    return arr;
  })();

  var LAMP_SPACING = 460, LAMP_OFFSET = 210, FENCE_SPACING = 72; // R6-3 栅栏柱距放宽，不比障碍还密

  // ---------- 绘图小工具 ----------
  function pathEllipse(ctx, x, y, rx, ry) {
    if (typeof ctx.ellipse === "function") { // 原生快路径
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      return;
    }
    var k = 0.5523; // 贝塞尔圆近似常数（老浏览器回退）
    ctx.beginPath();
    ctx.moveTo(x - rx, y);
    ctx.bezierCurveTo(x - rx, y - ry * k, x - rx * k, y - ry, x, y - ry);
    ctx.bezierCurveTo(x + rx * k, y - ry, x + rx, y - ry * k, x + rx, y);
    ctx.bezierCurveTo(x + rx, y + ry * k, x + rx * k, y + ry, x, y + ry);
    ctx.bezierCurveTo(x - rx * k, y + ry, x - rx, y + ry * k, x - rx, y);
    ctx.closePath();
  }
  function fillEllipse(ctx, x, y, rx, ry, style) {
    ctx.fillStyle = style;
    pathEllipse(ctx, x, y, rx, ry);
    ctx.fill();
  }
  // 四角星芒（星星/树顶星/雪粒闪光共用）
  function sparkle(ctx, x, y, r, style) {
    var q = r * 0.22;
    ctx.fillStyle = style;
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.quadraticCurveTo(x, y, x, y + r);
    ctx.quadraticCurveTo(x, y, x - r, y);
    ctx.quadraticCurveTo(x, y, x, y - r);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, q, 0, Math.PI * 2);
    ctx.fill();
  }
  // 平移取模后逐 tile 绘制：fn(tileX) 在每个覆盖视口的 tile 原点调用一次
  function eachTile(world, factor, tile, W, margin, fn) {
    var start = -mod(world * factor, tile) - tile;
    for (var x = start; x < W + margin; x += tile) fn(x);
  }

  // ---------- 各层绘制 ----------
  function drawStars(ctx, W, H, pal, t) {
    if (pal.star <= 0.02) return;
    var count = scaledCount(STARS.length, W, 40), n = 0;
    for (var i = 0; i < count; i++) {
      var s = STARS[i];
      var tw = 0.55 + 0.45 * Math.sin(t * s.speed + s.phase);
      var a = pal.star * tw;
      if (a <= 0.03) continue;
      var x = s.x * W, y = s.y * H;
      if (s.cross && tw > 0.82) {
        sparkle(ctx, x, y, s.rad * 4.2, whiteA(a * 0.85));
      } else {
        // 小星方点入批：同 alpha 档合并一条路径一次 fill（原逐颗 fillRect+拼色）
        var sz = s.rad * 1.7;
        batchX[n] = x - sz / 2; batchY[n] = y - sz / 2; batchS[n] = sz;
        batchB[n] = clamp(Math.round(a * 16), 1, 16);
        n++;
      }
    }
    flushBatch(ctx, n);
    // 流星：每 11 秒一颗，轨迹由周期序号哈希决定（确定性，不随机跳）；reducedMotion 时停
    if (pal.star > 0.6 && !reducedMotion) {
      var cycle = Math.floor(t / 11), ph = t - cycle * 11;
      if (ph < 0.85) {
        var hsh = Math.sin(cycle * 127.1) * 43758.5453;
        var frac = hsh - Math.floor(hsh);
        var sx = W * (0.15 + frac * 0.65), sy = 26 + frac * 60;
        var k = ph / 0.85, hx = sx + k * 150, hy = sy + k * 62;
        var grad = makeLinear(ctx, hx, hy, hx - 74, hy - 31, whiteA(0.5 * (1 - k)));
        if (hasStops(grad)) {
          grad.addColorStop(0, whiteA(0.9 * (1 - k)));
          grad.addColorStop(1, "rgba(255,255,255,0)");
        }
        ctx.strokeStyle = grad;
        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.lineTo(hx - 74, hy - 31);
        ctx.stroke();
      }
    }
  }

  function drawAurora(ctx, W, pal, t) {
    if (pal.aurora <= 0.02) return;
    var bands = AURORA_BANDS;
    var step = W < 700 ? 32 : 24; // 竖屏放大步长降量
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (var bi = 0; bi < bands.length; bi++) {
      var band = bands[bi];
      var aq = Math.round(band.alpha * pal.aurora / 0.01);
      var key = "aurora|" + bi + "|" + aq;
      var grad = gradGet(ctx, key);
      if (!grad) {
        grad = makeLinear(ctx, 0, band.baseY - band.width, 0, band.baseY + band.width * 1.7,
          "rgba(" + band.color + "," + (aq * 0.01).toFixed(2) + ")");
        if (hasStops(grad)) {
          grad.addColorStop(0, "rgba(" + band.color + ",0)");
          grad.addColorStop(0.45, "rgba(" + band.color + "," + (aq * 0.01).toFixed(3) + ")");
          grad.addColorStop(1, "rgba(" + band.color + ",0)");
        }
        gradPut(key, grad);
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      var x, y;
      for (x = -step; x <= W + step; x += step) {
        y = band.baseY
          + Math.sin(x / 190 + t * band.speed + bi * 2.1) * band.amp
          + Math.sin(x / 67 - t * band.speed * 1.7) * band.amp * 0.35;
        if (x === -step) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      for (x = W + step; x >= -step; x -= step) {
        y = band.baseY + band.width
          + Math.sin(x / 190 + t * band.speed + bi * 2.1) * band.amp
          + Math.sin(x / 67 - t * band.speed * 1.7) * band.amp * 0.35;
        ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
      // 主带垂帘光线：沿带体竖直细线，亮度随位置起伏；reducedMotion 时停（保留静态带体）
      if (bi === 0 && !reducedMotion) {
        ctx.lineWidth = 5;
        var rayStep = W < 700 ? 44 : 30;
        for (x = 0; x <= W; x += rayStep) {
          var topY = band.baseY
            + Math.sin(x / 190 + t * band.speed) * band.amp
            + Math.sin(x / 67 - t * band.speed * 1.7) * band.amp * 0.35;
          var rayA = pal.aurora * 0.1 * (0.5 + 0.5 * Math.sin(x / 53 + t * 0.9));
          if (rayA <= 0.01) continue;
          ctx.strokeStyle = "rgba(" + band.color + "," + rayA.toFixed(3) + ")";
          ctx.beginPath();
          ctx.moveTo(x, topY + 4);
          ctx.lineTo(x - 6, topY + band.width * 1.25);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  function drawMoonAndSun(ctx, W, GROUND, pal, world, t) {
    // 黄昏/黎明日光（R7-3）：旧位 (0.46–0.58W, GROUND-110) 正压高空道具/金币航道
    // （道具中心 -46..-136、金币中心 -40..-150），白盘/金币穿过亮盘被吃对比。
    // 现 sunX 全关键帧 0.28–0.32W（避玩家 x≈100/130、0.4–0.65W 跳跃落点区与右侧
    // 入场口/月亮），圆心抬到 GROUND-186、盘 r19 => 盘底 -167，高于金币最高点
    // （中心 -150、币顶 -162）5px、高于道具盘顶（-136-16.2）约 15px，航道整条让开；
    // 光晕 r95→64 并再降 alpha，晕尾扫到航道上沿时已近乎透明。
    if (pal.sun > 0.02) {
      var sunX = clamp(pal.sunX, 0.26, 0.34) * W, sunY = Math.max(34, GROUND - 186);
      var sunQ = Math.round(pal.sun / 0.02), sunA = sunQ * 0.02;
      var scx = Math.round(sunX / 8) * 8, scy = Math.round(sunY / 8) * 8;
      var sgKey = "sun|" + scx + "|" + scy + "|" + sunQ;
      var sg = gradGet(ctx, sgKey);
      if (!sg) {
        sg = makeRadial(ctx, scx, scy, 4, scx, scy, 64,
          "rgba(255,170,100," + (0.14 * sunA).toFixed(3) + ")");
        if (hasStops(sg)) {
          sg.addColorStop(0, "rgba(255,196,120," + (0.22 * sunA).toFixed(3) + ")");
          sg.addColorStop(0.35, "rgba(255,150,90," + (0.09 * sunA).toFixed(3) + ")");
          sg.addColorStop(1, "rgba(255,140,80,0)");
        }
        gradPut(sgKey, sg);
      }
      ctx.fillStyle = sg;
      ctx.fillRect(sunX - 64, sunY - 64, 128, 128);
      // 日轮压暗一档 + 暖色描边（保留）：盘面已让开航道，描边仍给盘面可读边界，
      // 不与月亮的近白盘面混成同一种天体。
      ctx.fillStyle = "rgba(255,214,150," + (0.88 * pal.sun).toFixed(3) + ")";
      ctx.beginPath();
      ctx.arc(sunX, sunY, 19, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(190,100,50," + (0.38 * pal.sun).toFixed(3) + ")";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sunX, sunY, 19, 0, Math.PI * 2);
      ctx.stroke();
    }
    // 月亮（R6-2）：固定圆心 (W-MOON_X_FROM_RIGHT, MOON_Y)，不随 world/dist 漂移、无瞬移；
    // 与导出的判定常量同源（isMoonTap），画在哪判定就在哪。
    if (pal.moon > 0.02) {
      var mx = W - MOON_X_FROM_RIGHT, my = MOON_Y;
      var moonQ = Math.round(pal.moon / 0.02), moonA = moonQ * 0.02;
      var mcx = Math.round(mx / 8) * 8;
      var mgKey = "moon|" + mcx + "|" + moonQ;
      var mg = gradGet(ctx, mgKey);
      if (!mg) {
        mg = makeRadial(ctx, mcx, my, 8, mcx, my, 74,
          "rgba(220,232,255," + (0.25 * moonA).toFixed(3) + ")");
        if (hasStops(mg)) {
          mg.addColorStop(0, "rgba(240,246,255," + (0.5 * moonA).toFixed(3) + ")");
          mg.addColorStop(0.4, "rgba(200,220,255," + (0.18 * moonA).toFixed(3) + ")");
          mg.addColorStop(1, "rgba(200,220,255,0)");
        }
        gradPut(mgKey, mg);
      }
      ctx.fillStyle = mg;
      ctx.fillRect(mx - 74, my - 74, 148, 148);
      ctx.fillStyle = "rgba(246,249,255," + (0.96 * pal.moon).toFixed(3) + ")";
      ctx.beginPath();
      ctx.arc(mx, my, MOON_R, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(196,210,232," + (0.55 * pal.moon).toFixed(3) + ")";
      for (var i = 0; i < MOON_CRATERS.length; i++) {
        ctx.beginPath();
        ctx.arc(mx + MOON_CRATERS[i][0], my + MOON_CRATERS[i][1], MOON_CRATERS[i][2], 0, Math.PI * 2);
        ctx.fill();
      }
      // 月面边缘柔光
      ctx.strokeStyle = "rgba(255,255,255," + (0.35 * pal.moon).toFixed(3) + ")";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(mx, my, MOON_R + 0.5, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  function drawPeaks(ctx, W, GROUND, world, factor, tile, peaks, pal, bodyColor, alpha, withCap) {
    eachTile(world, factor, tile, W, 260, function (tileX) {
      for (var i = 0; i < peaks.length; i++) {
        var p = peaks[i], x = tileX + p.x;
        if (x < -p.halfW - 10 || x > W + p.halfW + 10) continue;
        var topY = GROUND - p.h, baseY = GROUND + 2;
        // 山体
        ctx.fillStyle = rgba(bodyColor, alpha);
        ctx.beginPath();
        ctx.moveTo(x - p.halfW, baseY);
        ctx.lineTo(x, topY);
        ctx.lineTo(x + p.halfW, baseY);
        ctx.closePath();
        ctx.fill();
        // 右坡暗面（立体感）
        ctx.fillStyle = "rgba(8,14,28," + (0.2 * alpha).toFixed(3) + ")";
        ctx.beginPath();
        ctx.moveTo(x, topY);
        ctx.lineTo(x + p.halfW, baseY);
        ctx.lineTo(x + p.halfW * 0.12, baseY);
        ctx.closePath();
        ctx.fill();
        if (!withCap) continue;
        // 雪顶：沿双坡下延 30%，下缘锯齿
        var capH = p.h * 0.3, capHalf = p.halfW * 0.3, capY = topY + capH;
        ctx.fillStyle = rgba(pal.snowCap, 0.92 * alpha);
        ctx.beginPath();
        ctx.moveTo(x - capHalf, capY);
        ctx.lineTo(x, topY);
        ctx.lineTo(x + capHalf, capY);
        var teeth = 4;
        for (var j = 1; j <= teeth; j++) {
          var fx = x + capHalf - (2 * capHalf) * j / teeth;
          var fy = capY - ((j % 2 === 0) ? capH * 0.16 : -capH * 0.05)
            - Math.sin(p.seed + j * 2.3) * 2;
          ctx.lineTo(fx, fy);
        }
        ctx.closePath();
        ctx.fill();
        // 雪顶右半微暗
        ctx.fillStyle = "rgba(120,150,200," + (0.18 * alpha).toFixed(3) + ")";
        ctx.beginPath();
        ctx.moveTo(x, topY);
        ctx.lineTo(x + capHalf, capY);
        ctx.lineTo(x, capY - capH * 0.1);
        ctx.closePath();
        ctx.fill();
      }
    });
  }

  function drawHills(ctx, W, GROUND, world, pal) {
    ctx.fillStyle = rgba(pal.hill, 0.75);
    ctx.beginPath();
    ctx.moveTo(-20, GROUND + 2);
    for (var x = -20; x <= W + 20; x += W < 700 ? 56 : 40) {
      var y = GROUND - 30
        + Math.sin((x + world * 0.18) / 210) * 11
        + Math.sin((x + world * 0.18) / 83 + 1.7) * 4;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W + 20, GROUND + 2);
    ctx.closePath();
    ctx.fill();
  }

  // 松树：分层枝盘 + 树干；near 层带积雪描边。R6-3：背景松一律不带彩灯/树顶星/礼物盒，
  // 不与障碍圣诞树（彩球+星顶）共用视觉语言；decorated 参数保留兼容但不再绘制装饰。
  function drawPine(ctx, x, baseY, h, w, color, pal, t, phase, detailed, decorated) {
    var trunkH = h * 0.13;
    ctx.fillStyle = "rgba(46,32,28,0.9)";
    ctx.fillRect(x - h * 0.028, baseY - trunkH, h * 0.056, trunkH);
    var tiers = detailed ? 4 : 3;
    // 全部枝盘拼一条路径一次填充（同色剪影，省逐层 fill）
    ctx.fillStyle = rgb(color);
    ctx.beginPath();
    for (var i = 0; i < tiers; i++) {
      var ty = baseY - h + i * h * 0.21;
      var by = ty + h * 0.36;
      var halfW = (w / 2) * (0.36 + 0.22 * i);
      ctx.moveTo(x, ty);
      ctx.quadraticCurveTo(x - halfW * 0.6, ty + h * 0.17, x - halfW, by);
      ctx.quadraticCurveTo(x, by - h * 0.055, x + halfW, by);
      ctx.quadraticCurveTo(x + halfW * 0.6, ty + h * 0.17, x, ty);
      ctx.closePath();
    }
    ctx.fill();
    if (detailed) {
      // 枝盘下缘积雪高光，同样合并一条路径一次描边
      ctx.strokeStyle = rgba(pal.pineSnow, 0.4);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (var i2 = 0; i2 < tiers; i2++) {
        var by2 = baseY - h + i2 * h * 0.21 + h * 0.36;
        var halfW2 = (w / 2) * (0.36 + 0.22 * i2);
        ctx.moveTo(x - halfW2 * 0.92, by2 - 1);
        ctx.quadraticCurveTo(x, by2 - h * 0.055 - 1, x + halfW2 * 0.92, by2 - 1);
      }
      ctx.stroke();
    }
    void decorated;
  }

  // R7-5 每层松林有自己的地形带：带顶与树基线取同一函数、同一视差坐标
  // u = x + world*factor，二者同速滚动、永不相对漂移。旧版基线写死 -14/-6，
  // 与丘陵表面（-15..-45、视差 0.18）各走各的，树周期性浮空/被埋、近林与
  // 地面线之间还露一条丘陵色缝。带体半透明压在丘陵上，树种进带顶 2px。
  function forestGroundY(x, world, factor, GROUND, detailed) {
    var u = x + world * factor;
    return GROUND - (detailed ? 8 : 17)
      + Math.sin(u / 190 + (detailed ? 2.1 : 0.6)) * (detailed ? 2.4 : 3)
      + Math.sin(u / 71 + (detailed ? 0.4 : 1.9)) * 1.2;
  }
  function drawForest(ctx, W, GROUND, world, factor, tile, trees, pal, t, detailed) {
    var color = detailed ? pal.forestNear : pal.forestFar;
    ctx.fillStyle = rgba(color, detailed ? 0.6 : 0.48);
    ctx.beginPath();
    ctx.moveTo(-20, GROUND + 2);
    for (var gx = -20; gx <= W + 20; gx += 32)
      ctx.lineTo(gx, forestGroundY(gx, world, factor, GROUND, detailed));
    ctx.lineTo(W + 20, GROUND + 2);
    ctx.closePath();
    ctx.fill();
    eachTile(world, factor, tile, W, 90, function (tileX) {
      for (var i = 0; i < trees.length; i++) {
        var tr = trees[i], x = tileX + tr.x;
        if (x < -70 || x > W + 70) continue;
        drawPine(ctx, x, forestGroundY(x, world, factor, GROUND, detailed) + 2,
          tr.h, tr.w, color, pal, t, tr.phase, detailed, tr.decorated);
      }
    });
  }

  function drawCabin(ctx, x, baseY, s, flip, pal, t, phase) {
    ctx.save();
    ctx.translate(x, baseY);
    ctx.scale(flip * s, s);
    var wallW = 76, wallH = 42;
    // 墙体 + 原木横纹
    ctx.fillStyle = rgb(pal.cabin);
    ctx.fillRect(-wallW / 2, -wallH, wallW, wallH);
    ctx.strokeStyle = "rgba(0,0,0,0.18)";
    ctx.lineWidth = 1;
    ctx.beginPath(); // 原木横纹合并一条路径一次描边
    for (var ly = -wallH + 8; ly < -4; ly += 8) {
      ctx.moveTo(-wallW / 2, ly);
      ctx.lineTo(wallW / 2, ly);
    }
    ctx.stroke();
    // 屋顶 + 积雪
    ctx.fillStyle = rgb(pal.cabinRoof);
    ctx.beginPath();
    ctx.moveTo(-wallW / 2 - 10, -wallH);
    ctx.lineTo(0, -wallH - 30);
    ctx.lineTo(wallW / 2 + 10, -wallH);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = rgba(pal.snowCap, 0.95);
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-wallW / 2 - 8, -wallH - 1);
    ctx.lineTo(0, -wallH - 30);
    ctx.lineTo(wallW / 2 + 8, -wallH - 1);
    ctx.stroke();
    // 烟囱 + 炊烟
    ctx.fillStyle = rgb(pal.cabinRoof);
    ctx.fillRect(20, -wallH - 34, 10, 20);
    ctx.fillStyle = rgba(pal.snowCap, 0.9);
    ctx.fillRect(19, -wallH - 37, 12, 4);
    for (var i = 0; i < 4; i++) {
      var cyc = mod(t * 0.13 + i / 4 + phase, 1);
      var px = 25 + cyc * 16, py = -wallH - 42 - cyc * 34;
      ctx.fillStyle = "rgba(240,246,255," + (0.3 * (1 - cyc)).toFixed(3) + ")";
      ctx.beginPath();
      ctx.arc(px, py, 4 + cyc * 8, 0, Math.PI * 2);
      ctx.fill();
    }
    // 窗光（双窗，火光微闪）+ 窗框十字
    var flicker = 0.86 + 0.14 * Math.sin(t * 2.3 + phase * 3);
    for (var wi = 0; wi < CABIN_WINS.length; wi++) {
      var wx = CABIN_WINS[wi], wy = -wallH + 12, ww = 15, wh = 16;
      fillEllipse(ctx, wx + ww / 2, wy + wh / 2, 20, 16,
        "rgba(255,190,110," + (0.11 * flicker * pal.lamp).toFixed(3) + ")");
      ctx.fillStyle = "rgba(248,204,128," + (0.82 * flicker).toFixed(3) + ")"; // R6-3 窗光不再是背景最亮矩形
      ctx.fillRect(wx, wy, ww, wh);
      ctx.strokeStyle = "rgba(60,40,30,0.9)";
      ctx.lineWidth = 2;
      ctx.strokeRect(wx, wy, ww, wh);
      ctx.beginPath();
      ctx.moveTo(wx + ww / 2, wy); ctx.lineTo(wx + ww / 2, wy + wh);
      ctx.moveTo(wx, wy + wh / 2); ctx.lineTo(wx + ww, wy + wh / 2);
      ctx.stroke();
    }
    // 门 + 门上花环
    ctx.fillStyle = "rgba(52,36,32,0.95)";
    ctx.fillRect(-6, -26, 14, 26);
    ctx.strokeStyle = "#2e7d4f";
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    ctx.arc(1, -19, 4.6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#ff5a5a";
    ctx.beginPath();
    ctx.arc(1, -23.4, 1.8, 0, Math.PI * 2);
    ctx.fill();
    // 屋檐串灯
    for (var j = 0; j < 8; j++) {
      var lx = -wallW / 2 - 4 + j * (wallW + 8) / 7;
      var ly2 = -wallH + 3 + Math.sin(j / 7 * Math.PI) * 4;
      var tw = 0.55 + 0.45 * Math.sin(t * 3 + phase + j * 1.9);
      ctx.fillStyle = LIGHT_COLORS[j % LIGHT_COLORS.length];
      ctx.globalAlpha = (0.4 + 0.6 * tw) * Math.max(0.35, pal.lamp);
      ctx.beginPath();
      ctx.arc(lx, ly2, 2.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  function drawCabins(ctx, W, GROUND, world, pal, t) {
    eachTile(world, 0.42, CABIN_TILE, W, 120, function (tileX) {
      for (var i = 0; i < CABINS.length; i++) {
        var c = CABINS[i], x = tileX + c.x;
        if (x < -90 || x > W + 90) continue;
        // 雪 mound 锚定基线：小屋不再悬在丘陵坡面上，底边有落点（R7-5 同族）
        fillEllipse(ctx, x, GROUND - 8, 54 * c.s, 7 * c.s, rgba(pal.hill, 0.85));
        drawCabin(ctx, x, GROUND - 10, c.s, c.flip, pal, t, c.phase); // R6-3 小屋基线上抬
      }
    });
  }

  function drawMist(ctx, W, GROUND, pal, topOffset, alphaScale) {
    var a = pal.mist * alphaScale;
    if (a <= 0.01) return;
    var aq = Math.round(a / 0.01);
    var key = "mist|" + topOffset + "|" + Math.round(GROUND) + "|" + aq;
    var g = gradGet(ctx, key);
    if (!g) {
      g = makeLinear(ctx, 0, GROUND - topOffset, 0, GROUND + 2,
        "rgba(240,246,255," + (aq * 0.005).toFixed(3) + ")");
      if (hasStops(g)) {
        g.addColorStop(0, "rgba(240,246,255,0)");
        g.addColorStop(0.75, "rgba(240,246,255," + (aq * 0.01).toFixed(3) + ")");
        g.addColorStop(1, "rgba(240,246,255,0)");
      }
      gradPut(key, g);
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, GROUND - topOffset, W, topOffset + 2);
  }

  // 遍历视口内路灯 x（背景灯体与地面光池共用同一公式，保证对齐；回调式免建数组）
  function forEachLamp(world, W, fn) {
    var first = LAMP_OFFSET - mod(world * 0.8, LAMP_SPACING) - LAMP_SPACING;
    for (var x = first; x < W + LAMP_SPACING; x += LAMP_SPACING) fn(x);
  }

  function drawLamp(ctx, x, GROUND, pal, t) {
    var h = 74, topY = GROUND - h; // R7-11 灯高 88→74，灯笼心 -72→-58 不再正压飞鸟中心 -70
    var flicker = lampFlicker(x, t, pal);
    // 光晕（先画，压在雾与林上、灯体之下）：渐变在原点建一次缓存，translate 到灯位复用，
    // flicker 量化到 0.04 步进作键，多盏灯/多帧共用同一渐变对象
    if (flicker > 0.03) {
      var fq = Math.round(flicker / 0.04), fa = fq * 0.04;
      var gKey = "lamp|" + fq;
      var g = gradGet(ctx, gKey);
      if (!g) {
        g = makeRadial(ctx, 0, 16, 3, 0, 16, 38, // R6-11 光晕心=灯笼玻璃心(topY+16)；R7-11 半径 52→38
          "rgba(255,190,110," + (0.18 * fa).toFixed(3) + ")");
        if (hasStops(g)) {
          g.addColorStop(0, "rgba(255,205,130," + (0.38 * fa).toFixed(3) + ")");
          g.addColorStop(0.45, "rgba(255,180,100," + (0.13 * fa).toFixed(3) + ")");
          g.addColorStop(1, "rgba(255,180,100,0)");
        }
        gradPut(gKey, g);
      }
      ctx.save();
      ctx.translate(x, topY);
      ctx.fillStyle = g;
      ctx.fillRect(-38, -22, 76, 76);
      ctx.restore();
    }
    // 灯杆 + 底座 + 横档
    ctx.fillStyle = "rgba(24,28,38,0.95)";
    ctx.fillRect(x - 2.2, topY + 16, 4.4, h - 16);
    ctx.beginPath();
    ctx.moveTo(x - 8, GROUND);
    ctx.lineTo(x - 3.5, GROUND - 12);
    ctx.lineTo(x + 3.5, GROUND - 12);
    ctx.lineTo(x + 8, GROUND);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(x - 7, topY + 34, 14, 3);
    // 灯笼：顶盖积雪 + 玻璃暖光 + 底托
    ctx.fillStyle = "rgba(255,216,150," + (0.35 + 0.65 * flicker).toFixed(3) + ")";
    ctx.beginPath();
    ctx.moveTo(x - 7, topY + 8);
    ctx.lineTo(x + 7, topY + 8);
    ctx.lineTo(x + 5, topY + 24);
    ctx.lineTo(x - 5, topY + 24);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(24,28,38,0.95)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x, topY + 8); ctx.lineTo(x, topY + 24);
    ctx.stroke();
    ctx.fillStyle = "rgba(24,28,38,0.95)";
    ctx.beginPath();
    ctx.moveTo(x - 11, topY + 9);
    ctx.lineTo(x, topY - 4);
    ctx.lineTo(x + 11, topY + 9);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = rgba(pal.snowCap, 0.95);
    ctx.lineWidth = 3.4;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x - 10, topY + 8);
    ctx.lineTo(x, topY - 4);
    ctx.lineTo(x + 10, topY + 8);
    ctx.stroke();
    ctx.fillStyle = "rgba(24,28,38,0.95)";
    ctx.fillRect(x - 6, topY + 24, 12, 3.4);
    ctx.beginPath();
    ctx.arc(x, topY - 7, 2.6, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawNearLayer(ctx, W, GROUND, world, pal, t) {
    // 雪堆（栅栏脚下）
    eachTile(world, 0.8, PILE_TILE, W, 90, function (tileX) {
      for (var i = 0; i < PILES.length; i++) {
        var p = PILES[i], x = tileX + p.x;
        if (x < -p.w || x > W + p.w) continue;
        ctx.fillStyle = rgba(pal.pile, 0.9);
        ctx.beginPath();
        ctx.moveTo(x - p.w / 2, GROUND + 1);
        ctx.quadraticCurveTo(x - p.w * 0.18, GROUND - p.h, x + p.w * 0.12, GROUND - p.h * 0.72);
        ctx.quadraticCurveTo(x + p.w * 0.34, GROUND - p.h * 0.5, x + p.w / 2, GROUND + 1);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.55)";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(x - p.w * 0.3, GROUND - p.h * 0.55);
        ctx.quadraticCurveTo(x - p.w * 0.1, GROUND - p.h * 0.92, x + p.w * 0.14, GROUND - p.h * 0.68);
        ctx.stroke();
      }
    });
    // 栅栏（R7-11）：R6-3 降过头成了脚踝高的花园边，双横梁 -10/-4.5 与跑道槽线
    // +6/+18 在地面线上下夹成四条平行横线、两种速度相对滑动 = 条纹干扰。
    // 现柱顶回 -22（读得出是栅栏）、只留一根横梁 -14、alpha 0.55→0.4 退到背景；
    // 横梁在裙摆下缘(-14.8)之下、只压小腿后方，不横穿身体。雪堆 h≤22 不再吞栅栏。
    var fenceColor = rgba(pal.fence, 0.4);
    ctx.fillStyle = fenceColor;
    ctx.fillRect(-10, GROUND - 14, W + 20, 3);
    ctx.fillStyle = "rgba(255,255,255,0.25)";
    ctx.fillRect(-10, GROUND - 15.2, W + 20, 1.2);
    var firstPost = -mod(world * 0.8, FENCE_SPACING) - FENCE_SPACING;
    // 立柱与柱顶积雪各合并一条路径一次填充
    ctx.fillStyle = fenceColor;
    ctx.beginPath();
    for (var x = firstPost; x < W + FENCE_SPACING; x += FENCE_SPACING) {
      ctx.moveTo(x - 3.2, GROUND);
      ctx.lineTo(x - 3.2, GROUND - 19);
      ctx.lineTo(x, GROUND - 22);
      ctx.lineTo(x + 3.2, GROUND - 19);
      ctx.lineTo(x + 3.2, GROUND);
      ctx.closePath();
    }
    ctx.fill();
    ctx.fillStyle = rgba(pal.snowCap, 0.55);
    ctx.beginPath();
    for (var x2 = firstPost; x2 < W + FENCE_SPACING; x2 += FENCE_SPACING) {
      ctx.moveTo(x2 - 4, GROUND - 18.5);
      ctx.lineTo(x2, GROUND - 22.5);
      ctx.lineTo(x2 + 4, GROUND - 18.5);
      ctx.quadraticCurveTo(x2, GROUND - 16.8, x2 - 4, GROUND - 18.5);
      ctx.closePath();
    }
    ctx.fill();
    // 路灯（最前层）
    forEachLamp(world, W, function (x) {
      if (x > -70 && x < W + 70) drawLamp(ctx, x, GROUND, pal, t);
    });
  }

  // ---------- 公开接口 ----------
  function drawBackground(ctx, W, H, GROUND, dist, t, stage, opts) {
    applyOpts(opts);
    var w = Math.min(finiteOr(W, 0), MAX_W), h = Math.min(finiteOr(H, 0), MAX_H);
    var ground = Math.min(finiteOr(GROUND, 0), MAX_H);
    if (!ctx || w <= 0 || h <= 0 || ground <= 0) return;
    var d = clamp(finiteOr(dist, 0), 0, MAX_DIST);
    // reducedMotion：动画时间冻结在静态相位（闪烁/流动/炊烟静止，视差仍随 dist 滚动）
    var time = reducedMotion ? 0 : mod(finiteOr(t, 0), 3600);
    var world = d * PX_PER_M;

    var wanted = normalizeStage(stage);
    var derived = stageFromDist(d);
    var pal;
    if (wanted && wanted !== derived) {
      forcedStage = wanted;
      pal = samplePalette(palBg, STAGE_SAMPLE_DIST[wanted]);
    } else {
      forcedStage = null;
      pal = samplePalette(palBg, d);
    }

    ctx.save();
    // 天空（渐变缓存：键含高度与量化色，dist 缓慢变色时多帧命中）
    var skyKey = "sky|" + h + "|" + qColorKey(pal.skyTop) + "|" + qColorKey(pal.skyMid)
      + "|" + qColorKey(pal.skyBot);
    var sky = gradGet(ctx, skyKey);
    if (!sky) {
      sky = makeLinear(ctx, 0, 0, 0, h, qRgb(pal.skyMid));
      if (hasStops(sky)) {
        sky.addColorStop(0, qRgb(pal.skyTop));
        sky.addColorStop(0.55, qRgb(pal.skyMid));
        sky.addColorStop(1, qRgb(pal.skyBot));
      }
      gradPut(skyKey, sky);
    }
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    drawStars(ctx, w, h, pal, time);
    drawAurora(ctx, w, pal, time);
    drawMoonAndSun(ctx, w, ground, pal, world, time);
    // 远山双层（0.1）：后层无雪顶更淡，前层雪顶 + 暗面
    drawPeaks(ctx, w, ground, world, 0.1, MTN_BACK_TILE, PEAKS_BACK, pal, pal.mtnBack, 0.65, false);
    drawPeaks(ctx, w, ground, world, 0.1, MTN_TILE, PEAKS, pal, pal.mtn, 0.92, true);
    drawHills(ctx, w, ground, world, pal);
    // 中景松林远层（0.3）→ 小屋（0.42）→ 雾 → 松林近层含圣诞树（0.5）
    drawForest(ctx, w, ground, world, 0.3, FOREST_FAR_TILE, FOREST_FAR, pal, time, false);
    drawCabins(ctx, w, ground, world, pal, time);
    drawMist(ctx, w, ground, pal, 58, 0.5); // R6-4 雾带顶收到 -58，飞鸟中心 -70 不再泡在雾里
    drawForest(ctx, w, ground, world, 0.5, FOREST_NEAR_TILE, FOREST_NEAR, pal, time, true);
    drawMist(ctx, w, ground, pal, 40, 0.8);
    // 近景（0.8）：雪堆 / 栅栏 / 路灯。opts.skipNearLayer 时跳过，集成方在 shake 内
    // 补画公开 drawNearLayer，使灯体与地面光池同抖对齐（R6-11）。
    var skipNear = !!(opts && typeof opts === "object" && (opts.skipNearLayer || opts.nearLayer === false));
    if (!skipNear) drawNearLayer(ctx, w, ground, world, pal, time);
    ctx.restore();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }

  function drawGround(ctx, W, H, GROUND, dist, t, opts) {
    var optStage = normalizeStage(applyOpts(opts));
    var w = Math.min(finiteOr(W, 0), MAX_W), h = Math.min(finiteOr(H, 0), MAX_H);
    var ground = Math.min(finiteOr(GROUND, 0), MAX_H);
    if (!ctx || w <= 0 || h <= 0 || ground <= 0 || ground >= h) return;
    var d = clamp(finiteOr(dist, 0), 0, MAX_DIST);
    var time = reducedMotion ? 0 : mod(finiteOr(t, 0), 3600);
    var world = d * PX_PER_M;
    var depth = h - ground;
    // opts.stage 显式指定时以它为准（单独调 drawGround 不必依赖背景的强制 stage 记录）
    if (optStage) forcedStage = optStage !== stageFromDist(d) ? optStage : null;
    var pal = forcedStage
      ? samplePalette(palGround, STAGE_SAMPLE_DIST[forcedStage])
      : samplePalette(palGround, d);

    ctx.save();
    // 雪地基底渐变（缓存，键含几何与量化色）
    var gKey = "ground|" + Math.round(ground) + "|" + Math.round(h) + "|"
      + qColorKey(pal.gTop) + "|" + qColorKey(pal.gMid) + "|" + qColorKey(pal.gBot);
    var g = gradGet(ctx, gKey);
    if (!g) {
      g = makeLinear(ctx, 0, ground, 0, h, qRgb(pal.gMid));
      if (hasStops(g)) {
        g.addColorStop(0, qRgb(pal.gTop));
        g.addColorStop(0.45, qRgb(pal.gMid));
        g.addColorStop(1, qRgb(pal.gBot));
      }
      gradPut(gKey, g);
    }
    ctx.fillStyle = g;
    ctx.fillRect(-20, ground, w + 40, depth + 20);

    // 路灯光池（R6-11 与背景路灯对齐，0.8）：与灯体共用 forEachLamp 同一 x 公式与
    // lampFlicker 同一闪烁相位；内外两圈同心、正落在灯杆底座正下方（lx, ground+poolY）。
    // 震屏时须与灯体同抖：集成方用 drawBackground(opts.skipNearLayer)+shake 内 drawNearLayer。
    if (pal.lamp > 0.03) {
      var poolY = ground + Math.min(12, depth * 0.1);
      forEachLamp(world, w, function (lx) {
        if (lx < -80 || lx > w + 80) return;
        var flicker = lampFlicker(lx, time, pal);
        fillEllipse(ctx, lx, poolY, 44, Math.max(6, depth * 0.09),
          "rgba(255,196,120," + (0.16 * flicker).toFixed(3) + ")");
        fillEllipse(ctx, lx, poolY, 24, Math.max(4, depth * 0.06),
          "rgba(255,214,150," + (0.14 * flicker).toFixed(3) + ")");
      });
    }

    // 冰面斑块 / 雪团质感（1.0，小屏降量）
    var clumpCount = scaledCount(CLUMPS.length, w, 16);
    eachTile(world, 1, CLUMP_TILE, w, 60, function (tileX) {
      for (var i = 0; i < clumpCount; i++) {
        var c = CLUMPS[i], x = tileX + c.x;
        if (x < -50 || x > w + 50) continue;
        var y = ground + 15 + c.fy * Math.max(8, depth - 24); // R7-6 冰斑/雪团下移，落点带让空
        var rx = c.rx * (0.6 + c.fy * 0.7);
        fillEllipse(ctx, x, y, rx, rx * 0.16,
          c.ice ? rgba(pal.edge, 0.13) : "rgba(255,255,255,0.2)");
      }
    });

    // 跑道压痕（R7-6 地面带减负）：GROUND..+30 带里原有双槽线+中心虚线+脚印
    // 三套周期纹理叠摩尔纹，落点影是最淡最小的那个。现删中心虚线、槽线
    // alpha 0.32→0.14 线宽 3→2.2、脚印间距 58→72 且 alpha 0.45→0.32，
    // 带内只剩「淡槽线 + 疏脚印」，落点影（sprites 侧加深加大）成为带内最实的一团。
    var laneK = clamp(depth / 100, 0.35, 1);
    var laneY = ground + 12 * laneK;
    ctx.strokeStyle = rgba(pal.groove, 0.14);
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.beginPath(); // 双槽线合并一条路径一次描边
    ctx.moveTo(-10, ground + 6 * laneK);
    ctx.lineTo(w + 10, ground + 6 * laneK);
    ctx.moveTo(-10, ground + 18 * laneK);
    ctx.lineTo(w + 10, ground + 18 * laneK);
    ctx.stroke();
    var stepFirst = -mod(world, 72) - 72;
    var stepIndex = Math.floor(world / 72);
    for (var sx = stepFirst, si = 0; sx < w + 72; sx += 72, si++) {
      var leftFoot = (stepIndex + si) % 2 === 0;
      var fy = laneY + (leftFoot ? -3.5 : 3.5) * laneK;
      ctx.save();
      ctx.translate(sx, fy);
      ctx.rotate(leftFoot ? -0.14 : 0.14);
      fillEllipse(ctx, 0, 1.6, 8.5, 3.2, "rgba(255,255,255,0.25)"); // 压痕下缘反光
      fillEllipse(ctx, 0, 0, 8.5, 3.2, rgba(pal.groove, 0.32));
      ctx.restore();
    }

    // 雪面高光带（地面上沿向下渐隐；几何不变时渐变恒定，缓存命中率最高）
    var hlKey = "hl|" + Math.round(ground) + "|" + Math.round(depth * 4);
    var hl = gradGet(ctx, hlKey);
    if (!hl) {
      hl = makeLinear(ctx, 0, ground, 0, ground + depth * 0.26, "rgba(255,255,255,0.2)");
      if (hasStops(hl)) {
        hl.addColorStop(0, "rgba(255,255,255,0.38)"); // R7-6 上沿高光压一档，不与落点影抢
        hl.addColorStop(1, "rgba(255,255,255,0)");
      }
      gradPut(hlKey, hl);
    }
    ctx.fillStyle = hl;
    ctx.fillRect(-20, ground, w + 40, depth * 0.26);

    // 闪光雪粒（1.0，近大远小，闪烁错相；小屏降量，方点按 alpha 档批处理）
    var sparkCount = scaledCount(SPARKLES.length, w, 32), batchN = 0;
    eachTile(world, 1, SPARKLE_TILE, w, 20, function (tileX) {
      for (var i = 0; i < sparkCount; i++) {
        var s = SPARKLES[i], x = tileX + s.x;
        if (x < -8 || x > w + 8) continue;
        var tw = Math.sin(time * 3.1 + s.phase);
        if (tw < 0.25) continue;
        var a = tw * tw * tw * 0.9;
        var y = ground + 11 + s.fy * Math.max(8, depth - 18); // R7-6 雪粒闪点下移出落点带
        var r = 0.8 + s.fy * 1.5;
        if (s.cross && tw > 0.88) {
          sparkle(ctx, x, y, r * 3.4, whiteA(a));
        } else {
          if (batchN >= BATCH_CAP) { flushBatch(ctx, batchN); batchN = 0; }
          batchX[batchN] = x - r / 2; batchY[batchN] = y - r / 2; batchS[batchN] = r;
          batchB[batchN] = clamp(Math.round(a * 16), 1, 16);
          batchN++;
        }
      }
    });
    flushBatch(ctx, batchN);

    // 前景雪堆（1.15，比世界略快，压在画面最下沿营造前景）
    eachTile(world, 1.15, DRIFT_TILE, w, 160, function (tileX) {
      for (var i = 0; i < DRIFTS.length; i++) {
        var dr = DRIFTS[i], x = tileX + dr.x;
        if (x < -dr.w || x > w + dr.w) continue;
        ctx.fillStyle = rgba(pal.drift, 0.95);
        ctx.beginPath();
        ctx.moveTo(x - dr.w / 2, h + 4);
        ctx.quadraticCurveTo(x - dr.w * 0.16, h - dr.h, x + dr.w * 0.14, h - dr.h * 0.7);
        ctx.quadraticCurveTo(x + dr.w * 0.36, h - dr.h * 0.45, x + dr.w / 2, h + 4);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.5)";
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(x - dr.w * 0.32, h - dr.h * 0.5);
        ctx.quadraticCurveTo(x - dr.w * 0.08, h - dr.h * 0.94, x + dr.w * 0.16, h - dr.h * 0.66);
        ctx.stroke();
      }
    });

    // 地面边缘冰蓝线 + 上沿白高光（标定落点，最后画保证清晰）
    ctx.fillStyle = rgba(pal.edge, 0.85);
    ctx.fillRect(-20, ground - 1, w + 40, 3);
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.fillRect(-20, ground - 2.2, w + 40, 1.4);

    ctx.restore();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }

  // 公开近景层（R6-11）：与 drawBackground 内部近景同一绘制；集成方 shake 流程：
  // drawBackground(..., {skipNearLayer:true}) → ctx.translate(shake) → drawNearLayer(...) → drawGround(...)
  var palNear = makeScratch();
  function drawNearLayerPublic(ctx, W, H, GROUND, dist, t, stage, opts) {
    applyOpts(opts);
    var w = Math.min(finiteOr(W, 0), MAX_W), h = Math.min(finiteOr(H, 0), MAX_H);
    var ground = Math.min(finiteOr(GROUND, 0), MAX_H);
    if (!ctx || w <= 0 || h <= 0 || ground <= 0) return;
    var d = clamp(finiteOr(dist, 0), 0, MAX_DIST);
    var time = reducedMotion ? 0 : mod(finiteOr(t, 0), 3600);
    var wanted = normalizeStage(stage);
    var pal = (wanted && wanted !== stageFromDist(d))
      ? samplePalette(palNear, STAGE_SAMPLE_DIST[wanted])
      : samplePalette(palNear, d);
    ctx.save();
    drawNearLayer(ctx, w, ground, d * PX_PER_M, pal, time);
    ctx.restore();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }

  var api = {
    drawBackground: drawBackground,
    drawGround: drawGround,
    drawNearLayer: drawNearLayerPublic,
    setReducedMotion: setReducedMotion,
    isReducedMotion: isReducedMotion,
    // R6-2 月亮判定单一真相（app/easter 勿再写死矩形死区）
    MOON: MOON,
    MOON_X_FROM_RIGHT: MOON_X_FROM_RIGHT,
    MOON_Y: MOON_Y,
    MOON_R: MOON_R,
    MOON_HIT_R: MOON_HIT_R,
    MOON_MIN_ALPHA: MOON_MIN_ALPHA,
    moonCenter: moonCenter,
    isMoonTap: isMoonTap,
    // R6-11 路灯几何（灯体/光池共用，集成方对齐校验用）
    LAMP: { spacing: LAMP_SPACING, offset: LAMP_OFFSET, parallax: 0.8, poolRx: 44 },
  };
  global.ArisuScenery = api;

  // node 测试用（浏览器里无 module，自动跳过）
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
