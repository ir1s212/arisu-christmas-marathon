"use strict";
// scenery.js — 圣诞马拉松场景视差模块：远景 / 中景 / 近景分层，纯 Canvas 矢量绘制，无素材、无 emoji。
//
// 集成方法（主爱丽丝集成时）：
// 1. index.html 在 app.js 之前加一行：<script src="scenery.js"></script>
// 2. app.js 的 draw() 里，用下面两行替换原有的 skyGradient/aurora/月亮/远山小树/
//    地面渐变/跑道虚线那一段（实体、金币、障碍、雪花仍在之后照常画）：
//      ArisuScenery.drawBackground(ctx, W, H, GROUND, dist, tSec, themeStage(dist));
//      ArisuScenery.drawGround(ctx, W, H, GROUND, dist, tSec);
//    tSec 为秒数（如 performance.now() / 1000）。stage 可省略，省略时按 dist 推导。
//
// 接口：
//   ArisuScenery.drawBackground(ctx, W, H, GROUND, dist, t, stage)
//     天空渐变（按 stage）+ 星星闪烁/流星（夜晚）+ 极光带（极光阶段）+ 月亮光晕
//     + 黄昏/黎明低空日光 + 远山雪顶（视差 0.1）+ 丘陵（0.18）
//     + 中景松林剪影两层（0.3 / 0.5，近层含带彩灯的圣诞树）
//     + 远处小屋窗光/烟囱炊烟（0.42）+ 近景栅栏/雪堆/路灯（0.8）+ 地平线雾带。
//   ArisuScenery.drawGround(ctx, W, H, GROUND, dist, t)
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

  // ---------- 调色板关键帧（距离与 theme.js SKY_KEYS 对齐，天空色与 theme 完全一致） ----------
  // 每帧按 dist 在相邻关键帧间 smooth 插值；stage 强制时取代表距离采样。
  var KEYS = [
    { d: 0,    skyTop: [43, 45, 92],    skyMid: [122, 74, 110],  skyBot: [240, 150, 90],
      mtnBack: [104, 80, 118], mtn: [66, 54, 96], snowCap: [252, 226, 214], hill: [74, 58, 96],
      forestFar: [54, 46, 80], forestNear: [35, 37, 63], pineSnow: [214, 196, 220],
      fence: [76, 52, 50], cabin: [88, 60, 56], cabinRoof: [62, 42, 52], pile: [238, 220, 220],
      gTop: [248, 234, 224], gMid: [234, 216, 218], gBot: [208, 192, 210], edge: [168, 202, 232],
      groove: [150, 140, 178], drift: [226, 208, 218],
      star: 0.25, moon: 0.35, aurora: 0, lamp: 0.75, mist: 0.16, sun: 1, sunX: 0.8 },
    { d: 800,  skyTop: [10, 22, 38],    skyMid: [18, 38, 63],    skyBot: [26, 51, 80],
      mtnBack: [32, 50, 74], mtn: [21, 37, 59], snowCap: [206, 226, 246], hill: [24, 42, 62],
      forestFar: [16, 34, 50], forestNear: [10, 26, 38], pineSnow: [150, 182, 216],
      fence: [32, 36, 48], cabin: [40, 38, 50], cabinRoof: [26, 28, 42], pile: [196, 218, 240],
      gTop: [228, 240, 252], gMid: [200, 220, 242], gBot: [166, 194, 226], edge: [120, 186, 240],
      groove: [110, 148, 196], drift: [188, 212, 238],
      star: 1, moon: 1, aurora: 0, lamp: 1, mist: 0.1, sun: 0, sunX: 0.8 },
    { d: 1800, skyTop: [6, 18, 34],     skyMid: [10, 34, 52],    skyBot: [16, 58, 64],
      mtnBack: [24, 48, 60], mtn: [17, 37, 51], snowCap: [198, 236, 234], hill: [19, 44, 54],
      forestFar: [12, 36, 44], forestNear: [8, 28, 34], pineSnow: [140, 204, 200],
      fence: [28, 38, 44], cabin: [36, 40, 46], cabinRoof: [24, 32, 38], pile: [190, 230, 228],
      gTop: [224, 244, 242], gMid: [192, 226, 230], gBot: [154, 198, 210], edge: [110, 220, 214],
      groove: [96, 160, 172], drift: [182, 222, 224],
      star: 1, moon: 0.85, aurora: 1, lamp: 1, mist: 0.12, sun: 0, sunX: 0.8 },
    { d: 3000, skyTop: [24, 34, 72],    skyMid: [64, 62, 102],   skyBot: [128, 94, 108],
      mtnBack: [72, 68, 100], mtn: [50, 52, 82], snowCap: [232, 224, 238], hill: [58, 58, 90],
      forestFar: [42, 50, 74], forestNear: [29, 39, 59], pineSnow: [188, 196, 226],
      fence: [50, 46, 60], cabin: [62, 54, 64], cabinRoof: [44, 40, 56], pile: [222, 222, 238],
      gTop: [234, 232, 242], gMid: [210, 210, 230], gBot: [180, 184, 212], edge: [140, 196, 238],
      groove: [128, 138, 184], drift: [202, 204, 228],
      star: 0.45, moon: 0.5, aurora: 0.3, lamp: 0.85, mist: 0.18, sun: 0, sunX: 0.25 },
    { d: 4219, skyTop: [52, 84, 140],   skyMid: [176, 112, 104], skyBot: [222, 164, 116],
      mtnBack: [120, 104, 130], mtn: [86, 80, 114], snowCap: [255, 238, 222], hill: [96, 86, 118],
      forestFar: [68, 74, 98], forestNear: [45, 59, 79], pineSnow: [236, 222, 224],
      fence: [82, 64, 64], cabin: [98, 74, 68], cabinRoof: [70, 52, 60], pile: [246, 232, 224],
      gTop: [253, 242, 228], gMid: [242, 224, 210], gBot: [216, 198, 198], edge: [150, 204, 240],
      groove: [168, 152, 168], drift: [236, 220, 210],
      star: 0, moon: 0.12, aurora: 0, lamp: 0.45, mist: 0.22, sun: 1, sunX: 0.18 },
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
    return out;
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

  function makeForest(seed, tile, count, hMin, hMax, decoratedEvery) {
    var r = rng(seed), arr = [];
    for (var i = 0; i < count; i++) {
      var h = hMin + r() * (hMax - hMin);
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
  var FOREST_FAR = makeForest(3401, FOREST_FAR_TILE, 30, 44, 78, 0);
  var FOREST_NEAR = makeForest(9021, FOREST_NEAR_TILE, 24, 72, 118, 5);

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
    for (var i = 0; i < 9; i++) {
      arr.push({ x: (i + r() * 0.7) * DRIFT_TILE / 9, w: 120 + r() * 130, h: 13 + r() * 17 });
    }
    return arr;
  })();

  var LAMP_SPACING = 460, LAMP_OFFSET = 210, FENCE_SPACING = 48;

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
    for (var i = 0; i < STARS.length; i++) {
      var s = STARS[i];
      var tw = 0.55 + 0.45 * Math.sin(t * s.speed + s.phase);
      var a = pal.star * tw;
      if (a <= 0.03) continue;
      var x = s.x * W, y = s.y * H;
      if (s.cross && tw > 0.82) {
        sparkle(ctx, x, y, s.rad * 4.2, "rgba(255,255,255," + (a * 0.85).toFixed(3) + ")");
      } else {
        // 小星用方点代替圆弧路径（1 次调用 vs 3 次，视觉无差）
        ctx.fillStyle = "rgba(255,255,255," + a.toFixed(3) + ")";
        var sz = s.rad * 1.7;
        ctx.fillRect(x - sz / 2, y - sz / 2, sz, sz);
      }
    }
    // 流星：每 11 秒一颗，轨迹由周期序号哈希决定（确定性，不随机跳）
    if (pal.star > 0.6) {
      var cycle = Math.floor(t / 11), ph = t - cycle * 11;
      if (ph < 0.85) {
        var hsh = Math.sin(cycle * 127.1) * 43758.5453;
        var frac = hsh - Math.floor(hsh);
        var sx = W * (0.15 + frac * 0.65), sy = 26 + frac * 60;
        var k = ph / 0.85, hx = sx + k * 150, hy = sy + k * 62;
        var grad = ctx.createLinearGradient(hx, hy, hx - 74, hy - 31);
        grad.addColorStop(0, "rgba(255,255,255," + (0.9 * (1 - k)).toFixed(3) + ")");
        grad.addColorStop(1, "rgba(255,255,255,0)");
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
    var bands = [
      { color: "80,255,170", baseY: 52, amp: 24, speed: 0.32, width: 66, alpha: 0.34 },
      { color: "60,220,255", baseY: 84, amp: 18, speed: 0.47, width: 46, alpha: 0.26 },
      { color: "190,120,255", baseY: 34, amp: 14, speed: 0.23, width: 38, alpha: 0.22 },
    ];
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (var bi = 0; bi < bands.length; bi++) {
      var band = bands[bi];
      var grad = ctx.createLinearGradient(0, band.baseY - band.width, 0, band.baseY + band.width * 1.7);
      grad.addColorStop(0, "rgba(" + band.color + ",0)");
      grad.addColorStop(0.45, "rgba(" + band.color + "," + (band.alpha * pal.aurora).toFixed(3) + ")");
      grad.addColorStop(1, "rgba(" + band.color + ",0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      var step = 24, x, y;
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
      // 主带垂帘光线：沿带体竖直细线，亮度随位置起伏
      if (bi === 0) {
        ctx.lineWidth = 5;
        for (x = 0; x <= W; x += 30) {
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
    // 黄昏/黎明低空日光：地平线暖色光晕 + 半沉日轮
    if (pal.sun > 0.02) {
      var sunX = pal.sunX * W, sunY = GROUND - 26;
      var sg = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, 190);
      sg.addColorStop(0, "rgba(255,196,120," + (0.55 * pal.sun).toFixed(3) + ")");
      sg.addColorStop(0.35, "rgba(255,150,90," + (0.28 * pal.sun).toFixed(3) + ")");
      sg.addColorStop(1, "rgba(255,140,80,0)");
      ctx.fillStyle = sg;
      ctx.fillRect(sunX - 190, sunY - 190, 380, 380);
      ctx.fillStyle = "rgba(255,224,170," + (0.95 * pal.sun).toFixed(3) + ")";
      ctx.beginPath();
      ctx.arc(sunX, sunY, 21, 0, Math.PI * 2);
      ctx.fill();
    }
    // 月亮：光晕 + 月面 + 环形山斑点，位置随距离极缓慢漂移（视差约 0.01）
    if (pal.moon > 0.02) {
      var mx = W * 0.84 - mod(world * 0.01, 70), my = 56;
      var mg = ctx.createRadialGradient(mx, my, 8, mx, my, 74);
      mg.addColorStop(0, "rgba(240,246,255," + (0.5 * pal.moon).toFixed(3) + ")");
      mg.addColorStop(0.4, "rgba(200,220,255," + (0.18 * pal.moon).toFixed(3) + ")");
      mg.addColorStop(1, "rgba(200,220,255,0)");
      ctx.fillStyle = mg;
      ctx.fillRect(mx - 74, my - 74, 148, 148);
      ctx.fillStyle = "rgba(246,249,255," + (0.96 * pal.moon).toFixed(3) + ")";
      ctx.beginPath();
      ctx.arc(mx, my, 19, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(196,210,232," + (0.55 * pal.moon).toFixed(3) + ")";
      var craters = [[-6, -4, 4.2], [6, 3, 3.2], [-2, 8, 2.6], [9, -7, 2.2]];
      for (var i = 0; i < craters.length; i++) {
        ctx.beginPath();
        ctx.arc(mx + craters[i][0], my + craters[i][1], craters[i][2], 0, Math.PI * 2);
        ctx.fill();
      }
      // 月面边缘柔光
      ctx.strokeStyle = "rgba(255,255,255," + (0.35 * pal.moon).toFixed(3) + ")";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(mx, my, 19.5, 0, Math.PI * 2);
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
    for (var x = -20; x <= W + 20; x += 40) {
      var y = GROUND - 30
        + Math.sin((x + world * 0.18) / 210) * 11
        + Math.sin((x + world * 0.18) / 83 + 1.7) * 4;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W + 20, GROUND + 2);
    ctx.closePath();
    ctx.fill();
  }

  // 松树：分层枝盘 + 树干；near 层带积雪描边，decorated 带彩灯/树顶星/礼物盒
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
    if (!decorated) return;
    // 彩灯：沿枝盘螺旋排布，逐颗错相闪烁
    var rows = 4, idx = 0;
    for (var r2 = 0; r2 < rows; r2++) {
      var ly = baseY - h * (0.86 - r2 * 0.2);
      var spread = w * (0.16 + r2 * 0.11);
      var count = 3 + r2;
      for (var j = 0; j < count; j++, idx++) {
        var lx = x + (count === 1 ? 0 : -spread + 2 * spread * j / (count - 1))
          + Math.sin(phase + idx * 2.1) * 2;
        var tw = 0.55 + 0.45 * Math.sin(t * 3.2 + phase + idx * 1.7);
        ctx.fillStyle = LIGHT_COLORS[idx % LIGHT_COLORS.length];
        ctx.globalAlpha = 0.35 + 0.65 * tw;
        ctx.beginPath();
        ctx.arc(lx, ly + Math.sin(j * 1.9 + phase) * 2.5, 2.3, 0, Math.PI * 2);
        ctx.fill();
        if (tw > 0.72) { // 光晕只在亮相时画，省一半灯光调用
          ctx.globalAlpha = 0.14 * tw;
          ctx.beginPath();
          ctx.arc(lx, ly, 5.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
    }
    // 树顶星
    var starTw = 0.8 + 0.2 * Math.sin(t * 2.4 + phase);
    sparkle(ctx, x, baseY - h - 4, 7 * starTw, "rgba(255,217,77,0.95)");
    // 树下礼物盒
    drawGift(ctx, x - w * 0.3, baseY, 13, "#c93b4a", "#ffd94d");
    drawGift(ctx, x + w * 0.22, baseY, 10, "#2a9d8f", "#ffffff");
  }
  function drawGift(ctx, x, baseY, size, boxColor, ribbonColor) {
    ctx.fillStyle = boxColor;
    ctx.fillRect(x, baseY - size, size, size);
    ctx.fillStyle = ribbonColor;
    ctx.fillRect(x + size / 2 - 1.2, baseY - size, 2.4, size);
    ctx.fillRect(x, baseY - size, size, 2.4);
  }

  function drawForest(ctx, W, GROUND, world, factor, tile, trees, pal, t, detailed) {
    var color = detailed ? pal.forestNear : pal.forestFar;
    eachTile(world, factor, tile, W, 90, function (tileX) {
      for (var i = 0; i < trees.length; i++) {
        var tr = trees[i], x = tileX + tr.x;
        if (x < -70 || x > W + 70) continue;
        drawPine(ctx, x, GROUND + 2, tr.h, tr.w, color, pal, t, tr.phase, detailed, tr.decorated);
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
    for (var ly = -wallH + 8; ly < -4; ly += 8) {
      ctx.beginPath();
      ctx.moveTo(-wallW / 2, ly);
      ctx.lineTo(wallW / 2, ly);
      ctx.stroke();
    }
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
    var wins = [-24, 14];
    for (var wi = 0; wi < wins.length; wi++) {
      var wx = wins[wi], wy = -wallH + 12, ww = 15, wh = 16;
      fillEllipse(ctx, wx + ww / 2, wy + wh / 2, 20, 16,
        "rgba(255,190,110," + (0.16 * flicker * pal.lamp).toFixed(3) + ")");
      ctx.fillStyle = "rgba(255,214,138," + (0.95 * flicker).toFixed(3) + ")";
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
        drawCabin(ctx, x, GROUND + 2, c.s, c.flip, pal, t, c.phase);
      }
    });
  }

  function drawMist(ctx, W, GROUND, pal, topOffset, alphaScale) {
    var a = pal.mist * alphaScale;
    if (a <= 0.01) return;
    var g = ctx.createLinearGradient(0, GROUND - topOffset, 0, GROUND + 2);
    g.addColorStop(0, "rgba(240,246,255,0)");
    g.addColorStop(0.75, "rgba(240,246,255," + a.toFixed(3) + ")");
    g.addColorStop(1, "rgba(240,246,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, GROUND - topOffset, W, topOffset + 2);
  }

  function lampXs(world, W) {
    // 返回视口内路灯 x 列表（背景灯体与地面光池共用同一公式，保证对齐）
    var first = LAMP_OFFSET - mod(world * 0.8, LAMP_SPACING) - LAMP_SPACING;
    var arr = [];
    for (var x = first; x < W + LAMP_SPACING; x += LAMP_SPACING) arr.push(x);
    return arr;
  }

  function drawLamp(ctx, x, GROUND, pal, t) {
    var h = 88, topY = GROUND - h;
    var flicker = (0.92 + 0.08 * Math.sin(t * 7 + x * 0.05)) * pal.lamp;
    // 光晕（先画，压在雾与林上、灯体之下）
    if (flicker > 0.03) {
      var g = ctx.createRadialGradient(x, topY + 12, 3, x, topY + 12, 52);
      g.addColorStop(0, "rgba(255,205,130," + (0.5 * flicker).toFixed(3) + ")");
      g.addColorStop(0.45, "rgba(255,180,100," + (0.18 * flicker).toFixed(3) + ")");
      g.addColorStop(1, "rgba(255,180,100,0)");
      ctx.fillStyle = g;
      ctx.fillRect(x - 52, topY - 40, 104, 104);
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
    // 栅栏：双横梁 + 立柱（柱顶积雪），低矮不挡实体判定视线
    var fenceColor = rgb(pal.fence);
    ctx.fillStyle = fenceColor;
    ctx.fillRect(-10, GROUND - 23, W + 20, 4);
    ctx.fillRect(-10, GROUND - 12, W + 20, 4);
    ctx.fillStyle = "rgba(255,255,255,0.5)";
    ctx.fillRect(-10, GROUND - 24.5, W + 20, 1.8);
    var firstPost = -mod(world * 0.8, FENCE_SPACING) - FENCE_SPACING;
    // 立柱与柱顶积雪各合并一条路径一次填充
    ctx.fillStyle = fenceColor;
    ctx.beginPath();
    for (var x = firstPost; x < W + FENCE_SPACING; x += FENCE_SPACING) {
      ctx.moveTo(x - 3.2, GROUND);
      ctx.lineTo(x - 3.2, GROUND - 27);
      ctx.lineTo(x, GROUND - 31);
      ctx.lineTo(x + 3.2, GROUND - 27);
      ctx.lineTo(x + 3.2, GROUND);
      ctx.closePath();
    }
    ctx.fill();
    ctx.fillStyle = rgba(pal.snowCap, 0.95);
    ctx.beginPath();
    for (var x2 = firstPost; x2 < W + FENCE_SPACING; x2 += FENCE_SPACING) {
      ctx.moveTo(x2 - 4, GROUND - 26.5);
      ctx.lineTo(x2, GROUND - 31.5);
      ctx.lineTo(x2 + 4, GROUND - 26.5);
      ctx.quadraticCurveTo(x2, GROUND - 24.5, x2 - 4, GROUND - 26.5);
      ctx.closePath();
    }
    ctx.fill();
    // 路灯（最前层）
    var xs = lampXs(world, W);
    for (var li = 0; li < xs.length; li++) {
      if (xs[li] > -70 && xs[li] < W + 70) drawLamp(ctx, xs[li], GROUND, pal, t);
    }
  }

  // ---------- 公开接口 ----------
  function drawBackground(ctx, W, H, GROUND, dist, t, stage) {
    var w = finiteOr(W, 0), h = finiteOr(H, 0), ground = finiteOr(GROUND, 0);
    if (!ctx || w <= 0 || h <= 0 || ground <= 0) return;
    var d = Math.max(0, finiteOr(dist, 0));
    var time = mod(finiteOr(t, 0), 3600);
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
    // 天空
    var sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, rgb(pal.skyTop));
    sky.addColorStop(0.55, rgb(pal.skyMid));
    sky.addColorStop(1, rgb(pal.skyBot));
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
    drawMist(ctx, w, ground, pal, 78, 0.65);
    drawForest(ctx, w, ground, world, 0.5, FOREST_NEAR_TILE, FOREST_NEAR, pal, time, true);
    drawMist(ctx, w, ground, pal, 44, 1);
    // 近景（0.8）：雪堆 / 栅栏 / 路灯
    drawNearLayer(ctx, w, ground, world, pal, time);
    ctx.restore();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }

  function drawGround(ctx, W, H, GROUND, dist, t) {
    var w = finiteOr(W, 0), h = finiteOr(H, 0), ground = finiteOr(GROUND, 0);
    if (!ctx || w <= 0 || h <= 0 || ground <= 0 || ground >= h) return;
    var d = Math.max(0, finiteOr(dist, 0));
    var time = mod(finiteOr(t, 0), 3600);
    var world = d * PX_PER_M;
    var depth = h - ground;
    var pal = forcedStage
      ? samplePalette(palGround, STAGE_SAMPLE_DIST[forcedStage])
      : samplePalette(palGround, d);

    ctx.save();
    // 雪地基底渐变
    var g = ctx.createLinearGradient(0, ground, 0, h);
    g.addColorStop(0, rgb(pal.gTop));
    g.addColorStop(0.45, rgb(pal.gMid));
    g.addColorStop(1, rgb(pal.gBot));
    ctx.fillStyle = g;
    ctx.fillRect(-20, ground, w + 40, depth + 20);

    // 路灯光池（与背景路灯同公式对齐，0.8）
    if (pal.lamp > 0.03) {
      var xs = lampXs(world, w);
      for (var li = 0; li < xs.length; li++) {
        var lx = xs[li];
        if (lx < -80 || lx > w + 80) continue;
        var flicker = (0.92 + 0.08 * Math.sin(time * 7 + lx * 0.05)) * pal.lamp;
        fillEllipse(ctx, lx, ground + depth * 0.1, 58, Math.max(7, depth * 0.11),
          "rgba(255,196,120," + (0.2 * flicker).toFixed(3) + ")");
        fillEllipse(ctx, lx, ground + depth * 0.09, 32, Math.max(4.5, depth * 0.07),
          "rgba(255,214,150," + (0.2 * flicker).toFixed(3) + ")");
      }
    }

    // 冰面斑块 / 雪团质感（1.0）
    eachTile(world, 1, CLUMP_TILE, w, 60, function (tileX) {
      for (var i = 0; i < CLUMPS.length; i++) {
        var c = CLUMPS[i], x = tileX + c.x;
        if (x < -50 || x > w + 50) continue;
        var y = ground + 6 + c.fy * (depth - 12);
        var rx = c.rx * (0.6 + c.fy * 0.7);
        fillEllipse(ctx, x, y, rx, rx * 0.16,
          c.ice ? rgba(pal.edge, 0.16) : "rgba(255,255,255,0.28)");
      }
    });

    // 跑道压痕：双槽线 + 移动虚线段 + 交替脚印（1.0，与实体同速）
    var laneY = ground + depth * 0.42;
    ctx.strokeStyle = rgba(pal.groove, 0.32);
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    var grooveYs = [ground + depth * 0.3, ground + depth * 0.54];
    for (var gi = 0; gi < grooveYs.length; gi++) {
      ctx.beginPath();
      ctx.moveTo(-10, grooveYs[gi]);
      ctx.lineTo(w + 10, grooveYs[gi]);
      ctx.stroke();
    }
    ctx.strokeStyle = rgba(pal.groove, 0.4);
    ctx.lineWidth = 4;
    var dashFirst = -mod(world, 76) - 76;
    for (var dx = dashFirst; dx < w + 76; dx += 76) {
      ctx.beginPath();
      ctx.moveTo(dx, laneY + depth * 0.16);
      ctx.lineTo(dx + 36, laneY + depth * 0.16);
      ctx.stroke();
    }
    var stepFirst = -mod(world, 58) - 58;
    var stepIndex = Math.floor(world / 58);
    for (var sx = stepFirst, si = 0; sx < w + 58; sx += 58, si++) {
      var leftFoot = (stepIndex + si) % 2 === 0;
      var fy = laneY + (leftFoot ? -depth * 0.07 : depth * 0.07);
      ctx.save();
      ctx.translate(sx, fy);
      ctx.rotate(leftFoot ? -0.14 : 0.14);
      fillEllipse(ctx, 0, 1.6, 9.5, 3.6, "rgba(255,255,255,0.4)"); // 压痕下缘反光
      fillEllipse(ctx, 0, 0, 9.5, 3.6, rgba(pal.groove, 0.45));
      ctx.restore();
    }

    // 雪面高光带（地面上沿向下渐隐）
    var hl = ctx.createLinearGradient(0, ground, 0, ground + depth * 0.26);
    hl.addColorStop(0, "rgba(255,255,255,0.55)");
    hl.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = hl;
    ctx.fillRect(-20, ground, w + 40, depth * 0.26);

    // 闪光雪粒（1.0，近大远小，闪烁错相）
    eachTile(world, 1, SPARKLE_TILE, w, 20, function (tileX) {
      for (var i = 0; i < SPARKLES.length; i++) {
        var s = SPARKLES[i], x = tileX + s.x;
        if (x < -8 || x > w + 8) continue;
        var tw = Math.sin(time * 3.1 + s.phase);
        if (tw < 0.25) continue;
        var a = tw * tw * tw * 0.9;
        var y = ground + 5 + s.fy * (depth - 10);
        var r = 0.8 + s.fy * 1.5;
        if (s.cross && tw > 0.88) {
          sparkle(ctx, x, y, r * 3.4, "rgba(255,255,255," + a.toFixed(3) + ")");
        } else {
          ctx.fillStyle = "rgba(255,255,255," + a.toFixed(3) + ")";
          ctx.fillRect(x - r / 2, y - r / 2, r, r);
        }
      }
    });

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

  var api = { drawBackground: drawBackground, drawGround: drawGround };
  global.ArisuScenery = api;

  // node 测试用（浏览器里无 module，自动跳过）
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
