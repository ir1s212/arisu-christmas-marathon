"use strict";
// theme.js — 场景主题模块：天空随距离变化（黄昏 → 夜晚 → 极光 → 黎明），纯 Canvas，无素材。
//
// 集成方法（主爱丽丝集成时改两处）：
// 1. index.html 在 app.js 之前加一行：<script src="theme.js"></script>
// 2. app.js 的 draw() 开头，把 ctx.clearRect(0, 0, W, H) 换成：
//      skyGradient(ctx, dist, W, H);
//      if (dist > 1400 && dist < 3300) aurora(ctx, performance.now() / 1000, W, auroraAlpha(dist));
//    （canvas 的 CSS 背景渐变会被天空覆盖，不用删；地面/跑道照常在后面画。）
//
// 接口（全局函数 + ArisuTheme 命名空间，内部变量全部收进 IIFE 不污染全局）：
//   skyGradient(ctx, dist, W, H)  按距离插值填充整幅天空（含星星），返回当前阶段名
//   aurora(ctx, t, W, alpha?)     画三条流动极光带，t 为秒数，alpha 默认 1
//   auroraAlpha(dist)             极光阶段的淡入淡出系数 0..1，方便集成时传给 aurora
//   themeStage(dist)              返回阶段名："黄昏" | "夜晚" | "极光" | "黎明"
//   skyAt(dist)                   返回插值后的 {top, mid, bottom, stars}
// NaN/非数字入参一律按 0 处理（dist→黄昏、auroraAlpha→0），不产生 NaN 颜色/透明度。
(function (global) {
  // ---- 关键帧：[距离, 天顶色, 中段色, 地平线色, 星星亮度] ----
  var SKY_KEYS = [
    [0,    [43, 45, 92],   [116, 68, 106], [226, 132, 80],  0.25], // 黄昏：紫橙（地平线压深，金币/白雪对比度↑）
    [800,  [10, 22, 38],   [18, 38, 63],   [26, 51, 80],    1.0],  // 夜晚：深蓝
    [1800, [6, 18, 34],    [10, 34, 52],   [16, 58, 64],    1.0],  // 极光夜：墨绿
    [3000, [24, 34, 72],   [64, 62, 102],  [128, 94, 108],  0.45], // 黎明前：灰紫（压暗）
    // 完赛黎明：金蓝但整体压暗——旧版底色 #ffd696/中段 #f0aa82 太亮，
    // 金币/雪花/道具 emoji 在 3000m 后全糊在背景里（视觉评审 10）
    [4219, [52, 84, 140],  [158, 98, 98],  [204, 142, 104], 0.0], // 再压一档：地平线金币对比 2.25→2.80
  ];

  function finiteOr(v, fallback) {
    var n = Number(v);
    return isFinite(n) ? n : fallback;
  }
  function clampDist(dist) { return Math.max(0, finiteOr(dist, 0)); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function lerpColor(c1, c2, t) {
    return "rgb(" + Math.round(lerp(c1[0], c2[0], t)) + "," +
      Math.round(lerp(c1[1], c2[1], t)) + "," + Math.round(lerp(c1[2], c2[2], t)) + ")";
  }
  function smooth(t) { return t * t * (3 - 2 * t); } // 平滑插值，阶段过渡不生硬

  function skyAt(dist) {
    var d = clampDist(dist);
    var i = 0;
    while (i < SKY_KEYS.length - 2 && d > SKY_KEYS[i + 1][0]) i++;
    var a = SKY_KEYS[i], b = SKY_KEYS[i + 1];
    var t = smooth(Math.min(1, Math.max(0, (d - a[0]) / (b[0] - a[0]))));
    return {
      top: lerpColor(a[1], b[1], t),
      mid: lerpColor(a[2], b[2], t),
      bottom: lerpColor(a[3], b[3], t),
      stars: lerp(a[4], b[4], t),
    };
  }

  function themeStage(dist) {
    var d = clampDist(dist);
    if (d < 800) return "黄昏";
    if (d < 1400) return "夜晚";
    if (d < 3300) return "极光";
    return "黎明";
  }

  function auroraAlpha(dist) {
    // 1400 米淡入、1800 米最盛、3000 米开始淡出、3300 米消失；NaN → 0
    var d = Number(dist);
    if (!isFinite(d) || d < 1400 || d > 3300) return 0;
    if (d < 1800) return (d - 1400) / 400;
    if (d > 3000) return 1 - (d - 3000) / 300;
    return 1;
  }

  // 确定性伪随机星星位置（每帧位置一致，不闪跳）
  var STARS = Array.from({ length: 90 }, function (_, i) {
    return {
      x: ((i * 137.5) % 100) / 100,
      y: ((i * 89.3) % 55) / 100,
      r: 1.6 + (i % 3) * 0.7,
      phase: i * 1.7,
    };
  });

  function skyGradient(ctx, dist, W, H) {
    var stage = themeStage(dist);
    var w = finiteOr(W, 0), h = finiteOr(H, 0);
    if (!ctx || w <= 0 || h <= 0) return stage;
    var sky = skyAt(dist);
    var g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, sky.top);
    g.addColorStop(0.55, sky.mid);
    g.addColorStop(1, sky.bottom);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    if (sky.stars > 0.02) {
      var t = (typeof performance !== "undefined" ? performance.now() : 0) / 1000;
      // 星星半径按实际缩放反压并封顶：W 是逻辑宽（900），桌面放大来自 ctx
      // transform（cssW/900×DPR），旧版 r=3.0 逻辑px 在桌面直径达 9.4px 满天大圆点。
      // k 随 transform scale 增大而缩小，半径再硬封顶 2.4 逻辑px；
      // 手机 scale≈0.87 时 k≈0.98，竖屏星星基本不变。
      var scale = 1;
      try {
        var m = ctx.getTransform && ctx.getTransform();
        if (m && isFinite(m.a) && m.a > 0) scale = m.a;
      } catch (e) {}
      var k = Math.min(1, 0.85 / scale) * Math.min(1.6, Math.max(0.6, w / 900));
      ctx.fillStyle = "#ffffff";
      STARS.forEach(function (s) {
        var twinkle = 0.65 + 0.35 * Math.sin(t * 2 + s.phase);
        ctx.globalAlpha = sky.stars * twinkle;
        ctx.beginPath();
        ctx.arc(s.x * w, s.y * h, Math.min(2.4, s.r * k), 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.globalAlpha = 1;
    }
    return stage;
  }

  function aurora(ctx, t, W, alpha) {
    var a = alpha === undefined ? 1 : Math.max(0, Math.min(1, finiteOr(alpha, 0)));
    var w = finiteOr(W, 0);
    var time = finiteOr(t, 0);
    if (!ctx || a <= 0 || w <= 0) return;
    var bands = [
      { color: "80,255,170", baseY: 46, amp: 26, speed: 0.35, width: 64 },  // 绿
      { color: "60,220,255", baseY: 78, amp: 20, speed: 0.5, width: 48 },   // 青
      { color: "190,120,255", baseY: 30, amp: 16, speed: 0.25, width: 40 }, // 紫
    ];
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    bands.forEach(function (band, bi) {
      var grad = ctx.createLinearGradient(0, band.baseY - band.width, 0, band.baseY + band.width * 1.6);
      grad.addColorStop(0, "rgba(" + band.color + ",0)");
      grad.addColorStop(0.45, "rgba(" + band.color + "," + 0.32 * a + ")");
      grad.addColorStop(1, "rgba(" + band.color + ",0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      var step = 18;
      for (var x = -step; x <= w + step; x += step) {
        var y = band.baseY
          + Math.sin(x / 190 + time * band.speed + bi * 2.1) * band.amp
          + Math.sin(x / 67 - time * band.speed * 1.7) * band.amp * 0.35;
        if (x === -step) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      for (var x2 = w + step; x2 >= -step; x2 -= step) {
        var y2 = band.baseY + band.width
          + Math.sin(x2 / 190 + time * band.speed + bi * 2.1) * band.amp
          + Math.sin(x2 / 67 - time * band.speed * 1.7) * band.amp * 0.35;
        ctx.lineTo(x2, y2);
      }
      ctx.closePath();
      ctx.fill();
    });
    ctx.restore();
  }

  var api = {
    skyGradient: skyGradient,
    aurora: aurora,
    auroraAlpha: auroraAlpha,
    themeStage: themeStage,
    skyAt: skyAt,
  };
  // 保持原全局接口（app.js 用裸标识符 skyGradient/aurora/auroraAlpha），内部变量不再外泄
  global.ArisuTheme = api;
  global.skyGradient = skyGradient;
  global.aurora = aurora;
  global.auroraAlpha = auroraAlpha;
  global.themeStage = themeStage;
  global.skyAt = skyAt;

  // node 测试用（浏览器里无 module，自动跳过）
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
