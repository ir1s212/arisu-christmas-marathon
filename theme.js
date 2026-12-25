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
// 接口：
//   skyGradient(ctx, dist, W, H)  按距离插值填充整幅天空（含星星），返回当前阶段名
//   aurora(ctx, t, W, alpha?)     画三条流动极光带，t 为秒数，alpha 默认 1
//   auroraAlpha(dist)             极光阶段的淡入淡出系数 0..1，方便集成时传给 aurora
//   themeStage(dist)              返回阶段名："黄昏" | "夜晚" | "极光" | "黎明"

// ---- 关键帧：[距离, 天顶色, 中段色, 地平线色, 星星亮度] ----
const SKY_KEYS = [
  [0,    [43, 45, 92],   [122, 74, 110], [240, 150, 90],  0.25], // 黄昏：紫橙
  [800,  [10, 22, 38],   [18, 38, 63],   [26, 51, 80],    1.0],  // 夜晚：深蓝
  [1800, [6, 18, 34],    [10, 34, 52],   [16, 58, 64],    1.0],  // 极光夜：墨绿
  [3000, [24, 34, 72],   [72, 70, 110],  [150, 110, 120], 0.45], // 黎明前：灰紫
  [4219, [70, 110, 170], [240, 170, 130],[255, 214, 150], 0.0],  // 完赛黎明：金蓝
];

function lerp(a, b, t) { return a + (b - a) * t; }
function lerpColor(c1, c2, t) {
  return "rgb(" + Math.round(lerp(c1[0], c2[0], t)) + "," +
    Math.round(lerp(c1[1], c2[1], t)) + "," + Math.round(lerp(c1[2], c2[2], t)) + ")";
}
function smooth(t) { return t * t * (3 - 2 * t); } // 平滑插值，阶段过渡不生硬

function skyAt(dist) {
  const d = Math.max(0, dist || 0);
  let i = 0;
  while (i < SKY_KEYS.length - 2 && d > SKY_KEYS[i + 1][0]) i++;
  const a = SKY_KEYS[i], b = SKY_KEYS[i + 1];
  const t = smooth(Math.min(1, Math.max(0, (d - a[0]) / (b[0] - a[0]))));
  return {
    top: lerpColor(a[1], b[1], t),
    mid: lerpColor(a[2], b[2], t),
    bottom: lerpColor(a[3], b[3], t),
    stars: lerp(a[4], b[4], t),
  };
}

function themeStage(dist) {
  if (dist < 800) return "黄昏";
  if (dist < 1400) return "夜晚";
  if (dist < 3300) return "极光";
  return "黎明";
}

function auroraAlpha(dist) {
  // 1400 米淡入、1800 米最盛、3000 米开始淡出、3300 米消失
  if (dist < 1400 || dist > 3300) return 0;
  if (dist < 1800) return (dist - 1400) / 400;
  if (dist > 3000) return 1 - (dist - 3000) / 300;
  return 1;
}

// 确定性伪随机星星位置（每帧位置一致，不闪跳）
const STARS = Array.from({ length: 90 }, (_, i) => ({
  x: ((i * 137.5) % 100) / 100,
  y: ((i * 89.3) % 55) / 100,
  r: 0.8 + (i % 3) * 0.6,
  phase: i * 1.7,
}));

function skyGradient(ctx, dist, W, H) {
  const sky = skyAt(dist);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, sky.top);
  g.addColorStop(0.55, sky.mid);
  g.addColorStop(1, sky.bottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  if (sky.stars > 0.02) {
    const t = (typeof performance !== "undefined" ? performance.now() : 0) / 1000;
    ctx.fillStyle = "#ffffff";
    STARS.forEach((s) => {
      const twinkle = 0.65 + 0.35 * Math.sin(t * 2 + s.phase);
      ctx.globalAlpha = sky.stars * twinkle;
      ctx.beginPath();
      ctx.arc(s.x * W, s.y * H, s.r, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
  }
  return themeStage(dist);
}

function aurora(ctx, t, W, alpha) {
  const a = alpha === undefined ? 1 : Math.max(0, Math.min(1, alpha));
  if (a <= 0) return;
  const bands = [
    { color: "80,255,170", baseY: 46, amp: 26, speed: 0.35, width: 64 },  // 绿
    { color: "60,220,255", baseY: 78, amp: 20, speed: 0.5, width: 48 },   // 青
    { color: "190,120,255", baseY: 30, amp: 16, speed: 0.25, width: 40 }, // 紫
  ];
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  bands.forEach((band, bi) => {
    const grad = ctx.createLinearGradient(0, band.baseY - band.width, 0, band.baseY + band.width * 1.6);
    grad.addColorStop(0, "rgba(" + band.color + ",0)");
    grad.addColorStop(0.45, "rgba(" + band.color + "," + 0.32 * a + ")");
    grad.addColorStop(1, "rgba(" + band.color + ",0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    const step = 18;
    for (let x = -step; x <= W + step; x += step) {
      const y = band.baseY
        + Math.sin(x / 190 + t * band.speed + bi * 2.1) * band.amp
        + Math.sin(x / 67 - t * band.speed * 1.7) * band.amp * 0.35;
      if (x === -step) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    for (let x = W + step; x >= -step; x -= step) {
      const y = band.baseY + band.width
        + Math.sin(x / 190 + t * band.speed + bi * 2.1) * band.amp
        + Math.sin(x / 67 - t * band.speed * 1.7) * band.amp * 0.35;
      ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
  });
  ctx.restore();
}

// node 测试用（浏览器里无 module，自动跳过）
if (typeof module !== "undefined" && module.exports) {
  module.exports = { skyGradient, aurora, auroraAlpha, themeStage, skyAt };
}
