"use strict";
/*
 * sprites.js — 圣诞马拉松矢量精灵（纯 Canvas 2D，无素材、无 emoji 主体）
 *
 * 集成方法（主爱丽丝集成时）：
 *   1. index.html 在 app.js 之前加：<script src="sprites.js"></script>
 *   2. app.js drawInner 里把旧 emoji 绘制换成（tSec = performance.now() / 1000）：
 *        coinList.forEach((c) => ArisuSprites.drawCoin(ctx, c, tSec));
 *        items.forEach((it) => ArisuSprites.drawItem(ctx, it, tSec));
 *        obstacles.forEach((o) => { if (!o.smashed) ArisuSprites.drawObstacle(ctx, o, GROUND, tSec); });
 *        ArisuSprites.drawPlayer(ctx, player, {
 *          t: tSec, shield: shield, burst: burstT > 0, skate: skateT > 0,
 *          hat: hatT > 0, invuln: invulnT, combo: combo,
 *        });
 *      旧的玩家光环/emoji/轮滑/圣诞帽/护盾圈、无敌帧 globalAlpha、障碍投影与
 *      雪球手绘都可删掉——本模块内部已全部包含（无敌闪烁、投影都在里面）。
 *   3. reducedMotion（可选，默认关）：ArisuSprites.setReducedMotion(REDUCED_MOTION)
 *      一次设定全局生效；也可逐调用覆盖——drawPlayer 的 opts.reducedMotion，
 *      drawObstacle/drawItem/drawCoin 的末位可选参（布尔或 { reducedMotion }）。
 *      开启后停 bob/浮动/虚线与星芒旋转/翅膀扇动/闪烁类装饰动画（无敌改为常亮
 *      半透明），跑动四肢、雪球滚动等与判定绑定的动作保留。
 *
 * 坐标约定（与 app.js 现有判定对齐，R6-5 视觉不越判定线）：
 *   - drawPlayer：p.x 为身体中心，p.y 为脚底；站立头顶约 p.y-52（判定顶 p.y-62，
 *     光环外缘顶 ≥p.y-62 不探鸟区），下蹲头顶约 p.y-34（与下蹲判定顶一致，
 *     光环顶约 p.y-45、整圈在鸟底 p.y-52 之下）；护盾圈贴身 rx22/ry27
 *     （顶 p.y-53、底 p.y+1、右缘 p.x+23）。注意它只是贴身标识、不是判定
 *     边界：触发 |dx|<34/36/40 时障碍视觉边缘已在 p.x+12..+14、深入圈内
 *     约 9-11px（判定半宽与视觉半宽之差，圈再小就切身体，消不掉）。
 *     opts.groundY 可传地面线
 *     给空中落点影（缺省 259.2=app 的 GROUND）。
 *   - drawObstacle：o.x 为判定中心；地面障碍 o.y=GROUND、视觉高约 52~58（判定 h=58，
 *     树顶星顶 -57.5 不超 -58 线），视觉宽 ≤44（判定半宽 34，不画宽误导）；
 *     飞鸟 o.y=GROUND-52 为判定底边，身体占 o.y-36..o.y（判定 h=36、半宽 36，
 *     翼尖 ±22：触发瞬间翼尖恰抵玩家裙摆边 36-22=14，不提前扫身）；雪球半径 28（判定半宽 40）。
 *   - drawItem / drawCoin：it.x/it.y、c.x/c.y 为中心点。
 *   - opts 的 shield/burst/skate/hat 传布尔或剩余秒数均可（真值即生效）；
 *     invuln 传剩余秒数（>0 时闪烁）或布尔；combo 传连击数；t 为秒。
 *   - 实体对象会被盖一个不可枚举的 _ph 相位戳（道具浮动/金币旋转相位稳定，
 *     不随实体移动速度漂移）；对象不可扩展时自动退回坐标相位，不抛错。
 *   - 所有函数 save/restore 配对，不泄漏 globalAlpha/描边/虚线状态；
 *     入参缺失或 NaN 时按安全默认值处理，不抛错。
 */
(function (global) {
  var TAU = Math.PI * 2;
  var VS16 = /\uFE0F/g;

  // ---------- reducedMotion：模块级开关 + 逐调用 opts 覆盖 ----------
  var reducedMotion = false;
  function setReducedMotion(v) { reducedMotion = !!v; return reducedMotion; }
  function resolveReduced(opts) {
    if (typeof opts === "boolean") return opts;
    if (opts && typeof opts === "object" && opts.reducedMotion !== undefined) return !!opts.reducedMotion;
    return reducedMotion;
  }
  function stripVS(str) { return str.indexOf("\uFE0F") < 0 ? str : str.replace(VS16, ""); }

  // ---------- 渐变缓存：按 ctx 分桶（WeakMap），同形渐变只建一次 ----------
  // 渐变坐标是填充时的用户空间坐标，局部坐标相同即可跨帧/跨实体复用
  // （金币柔光/币身、道具光晕、护盾底光、雪球球体都走这里）。
  var gradCaches = (typeof WeakMap === "function" && typeof Map === "function") ? new WeakMap() : null;
  function cachedGradient(ctx, key, make) {
    if (!gradCaches) return make();
    var m = gradCaches.get(ctx);
    if (!m) { m = new Map(); gradCaches.set(ctx, m); }
    var g = m.get(key);
    if (!g) {
      if (m.size >= 96) m.clear(); // 上限兜底：颜色/半径组合异常多时整桶重建，不无限涨
      g = make();
      m.set(key, g);
    }
    return g;
  }

  // ---------- 通用小工具 ----------
  function num(v, d) { var n = Number(v); return isFinite(n) ? n : d; }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function lerp(a, b, k) { return a + (b - a) * k; }

  // 给实体盖相位戳：同一实体每帧相位一致，动画不随移动速度快慢漂移
  function phaseOf(obj, x) {
    if (obj && typeof obj === "object") {
      if (typeof obj._ph === "number") return obj._ph;
      var ph = ((num(x, 0) * 0.618) % TAU + TAU) % TAU;
      try {
        Object.defineProperty(obj, "_ph", { value: ph, enumerable: false, writable: true, configurable: true });
        return ph;
      } catch (e) { return ph; }
    }
    return 0;
  }

  function ellPath(ctx, x, y, rx, ry, rot, a0, a1) {
    ctx.beginPath();
    if (typeof ctx.ellipse === "function") {
      ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), rot || 0,
        a0 === undefined ? 0 : a0, a1 === undefined ? TAU : a1);
    } else { // 老浏览器无 ellipse：缩放圆回退（路径不受 restore 影响）
      ctx.save(); ctx.translate(x, y); ctx.rotate(rot || 0);
      ctx.scale(1, Math.max(0.1, ry) / Math.max(0.1, rx));
      ctx.arc(0, 0, Math.max(0.1, rx), a0 === undefined ? 0 : a0, a1 === undefined ? TAU : a1);
      ctx.restore();
    }
  }
  // 守卫式赋值：同值不重复 set（属性读不算 ctx 调用，重复赋值才是状态切换成本）
  function setFill(ctx, c) { if (ctx.fillStyle !== c) ctx.fillStyle = c; }
  function setStroke(ctx, c) { if (ctx.strokeStyle !== c) ctx.strokeStyle = c; }
  function setLW(ctx, w) { if (ctx.lineWidth !== w) ctx.lineWidth = w; }
  function setRound(ctx) { // lineCap/lineJoin 都要 round 时
    if (ctx.lineCap !== "round") ctx.lineCap = "round";
    if (ctx.lineJoin !== "round") ctx.lineJoin = "round";
  }
  function fillEll(ctx, x, y, rx, ry, color, rot) {
    ellPath(ctx, x, y, rx, ry, rot); setFill(ctx, color); ctx.fill();
  }
  function circ(ctx, x, y, r, color) {
    ctx.beginPath(); ctx.arc(x, y, Math.max(0.1, r), 0, TAU);
    setFill(ctx, color); ctx.fill();
  }
  // 圆/椭圆填充+描边共用一条路径（省一次 beginPath+arc/ellipse 重建）
  function circStroke(ctx, x, y, r, color, stroke, lw) {
    ctx.beginPath(); ctx.arc(x, y, Math.max(0.1, r), 0, TAU);
    setFill(ctx, color); ctx.fill();
    setStroke(ctx, stroke); setLW(ctx, lw); ctx.stroke();
  }
  function ellStroke(ctx, x, y, rx, ry, color, stroke, lw, rot) {
    ellPath(ctx, x, y, rx, ry, rot);
    setFill(ctx, color); ctx.fill();
    setStroke(ctx, stroke); setLW(ctx, lw); ctx.stroke();
  }
  function rrPath(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }
  function poly(ctx, pts, color, stroke, lw) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    if (color) { setFill(ctx, color); ctx.fill(); }
    if (stroke) {
      setStroke(ctx, stroke); setLW(ctx, lw || 1.2);
      if (ctx.lineJoin !== "round") ctx.lineJoin = "round";
      ctx.stroke();
    }
  }
  function seg(ctx, x1, y1, x2, y2, w, color) {
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
    setStroke(ctx, color); setLW(ctx, w); setRound(ctx); ctx.stroke();
  }
  function curve(ctx, pts, w, color) { // 过点平滑曲线（二次贝塞尔串）
    if (pts.length < 2) return;
    ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length - 1; i++) {
      var mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
    }
    ctx.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
    setStroke(ctx, color); setLW(ctx, w); setRound(ctx); ctx.stroke();
  }
  var STAR_UNIT = []; // 默认朝向（尖朝上）五角星单位方向表，免每帧 20 次三角函数
  for (var sti = 0; sti < 10; sti++) {
    var sta = -Math.PI / 2 + sti * Math.PI / 5;
    STAR_UNIT.push([Math.cos(sta), Math.sin(sta)]);
  }
  function starPath(ctx, cx, cy, rO, rI, rot) {
    ctx.beginPath();
    if (!rot || rot === -Math.PI / 2) { // rot=0/undefined 沿旧语义=尖朝上
      for (var i = 0; i < 10; i++) {
        var r = i % 2 === 0 ? rO : rI;
        var x = cx + STAR_UNIT[i][0] * r, y = cy + STAR_UNIT[i][1] * r;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
    } else {
      for (var j = 0; j < 10; j++) {
        var rj = j % 2 === 0 ? rO : rI, a = rot + j * Math.PI / 5;
        var xj = cx + Math.cos(a) * rj, yj = cy + Math.sin(a) * rj;
        if (j === 0) ctx.moveTo(xj, yj); else ctx.lineTo(xj, yj);
      }
    }
    ctx.closePath();
  }
  function alphaOf(ctx) {
    var a = ctx.globalAlpha;
    return (typeof a === "number" && isFinite(a)) ? a : 1;
  }
  function sparkle(ctx, x, y, r, color, alpha) { // 四角星芒（alpha 直写+恢复，不走 save/restore 栈）
    if (r <= 0.4 || alpha <= 0.02) return;
    var prev = alphaOf(ctx);
    ctx.globalAlpha = prev * clamp(alpha, 0, 1);
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.quadraticCurveTo(x, y, x, y + r);
    ctx.quadraticCurveTo(x, y, x - r, y);
    ctx.quadraticCurveTo(x, y, x, y - r);
    ctx.closePath(); setFill(ctx, color); ctx.fill();
    ctx.globalAlpha = prev;
  }
  function groundShadow(ctx, x, y, rx, alpha) {
    // 深色描边圈（R6-6）+ 雪面白 rim（R7-6）：投影压在光池/冰斑/脚印上
    // 也不被切碎；白 rim 让暗影在暗槽线与亮光池两种底上都有一条可读边界。
    var prev = alphaOf(ctx);
    ctx.globalAlpha = prev * alpha;
    ellPath(ctx, x, y, rx + 2.2, rx * 0.22 + 1.6);
    setStroke(ctx, "rgba(255,255,255,.55)"); setLW(ctx, 1.4); ctx.stroke();
    ellStroke(ctx, x, y, rx, rx * 0.22, "#1d3557", "rgba(10,22,40,.9)", 1.7);
    ctx.globalAlpha = prev;
  }
  // 障碍分离底衬（R7-4）：七种障碍同一规格的深色偏移投影（右下 +2.5，
  // 与左上日光一致），只做分离、不做发光。亮色径向光晕是拾取语言
  // （道具白盘+彩环+光晕、金币柔光、护盾蓝光），障碍自带暖/冷光晕会
  // 跟道具抢语言、余光里「发光=可拾取」被污染——旧版四种颜色/alpha
  // 的底衬（冰冷暗 .30/岩暖 .20/蝠暖 .22/雪球冷暗 .32，树/礼物/雪人/
  // 猫头鹰还没有）全部统一为这一团暗影，冰的青色径向光晕一并删除。
  var BACKING = "rgba(10,20,38,.42)";
  function backing(ctx, x, y, rx, ry) {
    // 群友反馈障碍不明显：暗影加深 + 一圈白边，暗松林前靠白边、亮雪地前靠暗影，
    // 两种底上轮廓都先于细节被看见（仍是暗影语言，不与道具发光混淆）
    fillEll(ctx, x + 2.5, y + 2.5, rx + 2, ry + 2, BACKING);
    ellPath(ctx, x + 2.5, y + 2.5, rx + 2, ry + 2);
    setStroke(ctx, "rgba(255,255,255,.38)"); setLW(ctx, 2.2); ctx.stroke();
  }
  // 警示底盘（地面障碍/雪球）：红白斜纹椭圆盘，半径=判定半宽（地面 34/雪球 40），
  // 把「判定范围」直接画在雪面上——撞没撞上看盘子边缘，不再觉得判定怪。
  // 脉冲只动 alpha（reducedMotion 静止），斜纹一条路径批填充省调用。
  function hazardBase(ctx, x, y, rx, t, reduced) {
    var ry = rx * 0.22 + 2;
    var prev = alphaOf(ctx);
    ctx.globalAlpha = prev * (reduced ? 0.92 : 0.86 + Math.sin(t * 6) * 0.14);
    ellPath(ctx, x, y, rx + 2.5, ry + 2);
    setStroke(ctx, "rgba(255,255,255,.75)"); setLW(ctx, 2.4); ctx.stroke(); // 白外圈：暗地面上先跳出来
    ctx.save();
    ellPath(ctx, x, y, rx, ry); ctx.clip();
    setFill(ctx, "#ffd94d"); ctx.fillRect(x - rx, y - ry, rx * 2, ry * 2);
    ctx.beginPath();
    for (var i = -3; i <= 3; i++) {
      var bx = x + i * 15;
      ctx.moveTo(bx, y + ry); ctx.lineTo(bx + 8, y + ry);
      ctx.lineTo(bx + 8 + ry * 1.6, y - ry); ctx.lineTo(bx + ry * 1.6, y - ry);
      ctx.closePath();
    }
    setFill(ctx, "#e03a4a"); ctx.fill();
    ctx.restore();
    ellPath(ctx, x, y, rx, ry);
    setStroke(ctx, "rgba(70,16,24,.92)"); setLW(ctx, 2.4); ctx.stroke();
    ctx.globalAlpha = prev;
  }
  // 飞鸟下蹲提示：鸟身下方两道琥珀色下箭头（深描边打底），余光里先认出「要蹲」
  function duckChevrons(ctx, x, y, t, reduced) {
    var bob = reduced ? 0 : Math.sin(t * 7) * 2.2;
    for (var i = 0; i < 2; i++) {
      var cy = y + 9 + i * 10 + bob, w = 13 - i * 3;
      ctx.beginPath();
      ctx.moveTo(x - w, cy); ctx.lineTo(x, cy + 7); ctx.lineTo(x + w, cy);
      setStroke(ctx, "rgba(60,32,4,.9)"); setLW(ctx, 5.2); setRound(ctx); ctx.stroke();
      setStroke(ctx, "#ffb52e"); setLW(ctx, 3); ctx.stroke();
    }
  }
  function radialGlow(ctx, x, y, r, inner, outer) {
    if (typeof ctx.createRadialGradient === "function") {
      // 半径量化到整数入缓存键：呼吸光晕的半径微变不新建渐变（肉眼无差）
      var rq = Math.round(r);
      setFill(ctx, cachedGradient(ctx, "r|" + x + "|" + y + "|" + rq + "|" + inner + "|" + outer,
        function () {
          var g = ctx.createRadialGradient(x, y, 1, x, y, rq);
          g.addColorStop(0, inner); g.addColorStop(1, outer);
          return g;
        }));
    } else setFill(ctx, inner);
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
  }

  // ---------- 配色 ----------
  var C = {
    hairD: "#2a3850", hair: "#3d4f6e", hairL: "#5d7499", hairHi: "#93a9c6",
    skin: "#ffe3d0", skinSh: "#f2c4a4", blush: "rgba(255,138,150,.55)",
    armorW: "#f4f8ff", armorSh: "#c9dcf2", blue: "#3a7bd5", blueD: "#26569e",
    blueDD: "#1b4076", cyan: "#7fe3ff", gold: "#ffd94d", goldD: "#e0a92e",
    scarf: "#d64550", scarfD: "#a92f3c", cream: "#fff3e0",
    halo: "#b9f0c0", haloEdge: "rgba(14,56,34,.55)",
    outline: "rgba(24,36,56,.8)", pink: "#ff8fb2",
  };

  // ---------- 静态表（模块级预计算，每帧零重建）----------
  var WING_BLADES = [
    { dx: -0.82, dy: -0.58, len: 21, w: 6.4 },
    { dx: -1.0, dy: -0.06, len: 26, w: 7.2 },
    { dx: -0.84, dy: 0.5, len: 19, w: 5.8 },
  ];
  var PLATE_COLS = [C.armorSh, C.armorW, C.armorSh];
  var ITEM_DASH = [7, 6], SHIELD_DASH = [9, 8], EMPTY_DASH = []; // 虚线表复用，免每帧建数组
  var TREE_TIERS = [
    { base: -6, w: 43, h: 15, col: "#14703f" },
    { base: -17, w: 37, h: 14, col: "#1a8a4c" },
    { base: -28, w: 30, h: 13, col: "#22a35a" },
    { base: -38, w: 22, h: 12, col: "#2cba6a" },
  ];
  var TREE_BAUBLES = [
    [-13, -11, "#ff5a6e"], [9, -13, "#ffd94d"], [15, -8, "#5ac8fa"],
    [-9, -21, "#ffd94d"], [12, -23, "#ff8fb2"], [-14, -19, "#7fe3ff"],
    [-6, -31, "#ff5a6e"], [8, -33, "#ffd94d"], [0, -26, "#b18cff"],
    [-4, -41, "#5ac8fa"], [5, -42, "#ff5a6e"],
  ];
  var GARLAND_Y = [], GARLAND_W = [], GARLAND_PTS = [];
  for (var gi0 = 0; gi0 <= 16; gi0++) {
    var gy0 = -44 + gi0 * 2.3;
    GARLAND_Y.push(gy0); GARLAND_W.push(7 + (gy0 + 44) * 0.34);
    GARLAND_PTS.push([0, gy0]); // scratch 点，逐帧只改 x
  }
  var SNOWBALL_SPOTS = [
    [-15, -9, 5.5], [11, -17, 4.6], [17, 11, 6], [-11, 16, 5], [2, 2, 4],
    [-20, 6, 3.6], [20, -6, 3.8], [-3, -21, 3.4], [6, 20, 3.6],
  ];
  // 围巾波浪 scratch 点（top/bot 各 5 + 合并轮廓 10，免 concat/slice/reverse）
  var SCARF_TOP = [], SCARF_BOT = [], SCARF_ALL = [];
  for (var si0 = 0; si0 < 5; si0++) { SCARF_TOP.push([0, 0]); SCARF_BOT.push([0, 0]); }
  for (var si1 = 0; si1 < 10; si1++) SCARF_ALL.push([0, 0]);
  // 玩家骨架 scratch（单线程绘制、无重入，逐帧复用同一组点对象）
  function mkPt() { return { x: 0, y: 0 }; }
  function setPt(o, x, y) { o.x = x; o.y = y; return o; }
  var SK = {
    hip: mkPt(), shoulder: mkPt(), head: mkPt(), shNear: mkPt(), shFar: mkPt(),
    neck: mkPt(), wingRoot: mkPt(), shC: { x: 0, y: 0, rx: 0, ry: 0 },
    legNear: { knee: mkPt(), foot: mkPt() }, legFar: { knee: mkPt(), foot: mkPt() },
    armNear: { el: mkPt(), hand: mkPt() }, armFar: { el: mkPt(), hand: mkPt() },
  };

  // =====================================================================
  // 玩家：Q 版爱丽丝（深蓝灰长发 / 浅绿矩形光环 / 蓝白装甲裙 / 机械翼）
  // 局部坐标：原点=脚底中心，朝右（+x 为前进方向），站立头顶约 -52。
  // =====================================================================
  function drawWing(ctx, rx, ry, flap, scale, dark) {
    // 三片机械翼刃扇形展开：上扬 / 平伸 / 下垂，刃面分段 + 青色刃尖灯
    var cosF = Math.cos(flap), sinF = Math.sin(flap);
    for (var i = 0; i < WING_BLADES.length; i++) {
      var b = WING_BLADES[i];
      var dx = (b.dx * cosF - b.dy * sinF) * scale;
      var dy = (b.dx * sinF + b.dy * cosF) * scale;
      var tx = rx + dx * b.len, ty = ry + dy * b.len;
      var px = -dy, py = dx; // 法线（已含 scale 量级，归一化近似即可）
      var pl = Math.hypot(px, py) || 1; px = px / pl * b.w * scale / 2; py = py / pl * b.w * scale / 2;
      var mx = rx + dx * b.len * 0.55, my = ry + dy * b.len * 0.55;
      poly(ctx, [
        [rx + px, ry + py], [mx + px * 0.72, my + py * 0.72], [tx, ty],
        [mx - px * 0.72, my - py * 0.72], [rx - px, ry - py],
      ], dark ? C.armorSh : C.armorW, C.outline, 1.1);
      // 内层蓝刃 + 分段线，机械感
      poly(ctx, [
        [rx + px * 0.45, ry + py * 0.45], [mx + px * 0.3, my + py * 0.3],
        [rx + dx * b.len * 0.82, ry + dy * b.len * 0.82],
        [mx - px * 0.3, my - py * 0.3], [rx - px * 0.45, ry - py * 0.45],
      ], dark ? C.blueD : C.blue);
      seg(ctx, mx + px * 0.72, my + py * 0.72, mx - px * 0.72, my - py * 0.72, 1.1, "rgba(27,64,118,.55)");
      circ(ctx, tx, ty, 1.7 * scale, C.cyan);
      circ(ctx, tx, ty, 0.8 * scale, "#eaffff");
    }
    // 翼根铰链
    circ(ctx, rx, ry, 3.6 * scale, dark ? C.blueD : C.blue);
    circ(ctx, rx, ry, 1.7 * scale, C.gold);
  }

  function drawShoe(ctx, fx, fy, far, skate, t, phase) {
    // fx/fy = 鞋底中心（fy 为落点高度）；鞋尖朝右
    if (skate) {
      // 轮滑鞋：粉色高帮靴 + 轮架 + 三轮（轮辐随时间转）
      poly(ctx, [
        [fx - 4.2, fy - 9.5], [fx + 0.5, fy - 9.5], [fx + 1.6, fy - 5.6],
        [fx + 6.4, fy - 4.6], [fx + 6.8, fy - 3.4], [fx - 4.2, fy - 3.4],
      ], far ? "#e56f96" : C.pink, C.outline, 1.1);
      seg(ctx, fx - 3.6, fy - 7.6, fx + 0.8, fy - 7.6, 1.6, C.cream); // 鞋带
      seg(ctx, fx - 3.6, fy - 5.9, fx + 1.2, fy - 5.9, 1.6, C.cream);
      seg(ctx, fx - 4.4, fy - 3.1, fx + 6.6, fy - 3.1, 1.7, "#8fa8c4"); // 轮架
      // 三轮批处理：轮面一条路径填充、轮廓一条路径描边、轮辐一条路径、轮毂一条路径
      var wy = fy - 1.7;
      ctx.beginPath();
      for (var i = 0; i < 3; i++) { ctx.moveTo(fx - 3 + i * 4.1 + 1.95, wy); ctx.arc(fx - 3 + i * 4.1, wy, 1.95, 0, TAU); }
      setFill(ctx, far ? "#cfe0f2" : "#ffffff"); ctx.fill();
      setStroke(ctx, C.blueD); setLW(ctx, 1); ctx.stroke(); // 同一条路径再描边
      ctx.beginPath();
      for (var j = 0; j < 3; j++) {
        var wx = fx - 3 + j * 4.1, a = t * 16 + phase + j;
        ctx.moveTo(wx - Math.cos(a) * 1.5, wy - Math.sin(a) * 1.5);
        ctx.lineTo(wx + Math.cos(a) * 1.5, wy + Math.sin(a) * 1.5);
      }
      setStroke(ctx, C.blue); setLW(ctx, 0.9); setRound(ctx); ctx.stroke();
      ctx.beginPath();
      for (var k = 0; k < 3; k++) { ctx.moveTo(fx - 3 + k * 4.1 + 0.6, wy); ctx.arc(fx - 3 + k * 4.1, wy, 0.6, 0, TAU); }
      setFill(ctx, C.goldD); ctx.fill();
    } else {
      // 蓝白装甲靴：靴筒 + 白鞋头 + 金扣
      poly(ctx, [
        [fx - 4, fy - 8.6], [fx + 0.8, fy - 8.6], [fx + 1.8, fy - 4.8],
        [fx + 6.6, fy - 3.4], [fx + 6.9, fy - 0.9], [fx + 5.6, fy],
        [fx - 4.4, fy], [fx - 4.6, fy - 2.2],
      ], far ? C.blueD : C.blue, C.outline, 1.1);
      poly(ctx, [ // 白鞋头
        [fx + 3.4, fy - 4.1], [fx + 6.6, fy - 3.4], [fx + 6.9, fy - 0.9],
        [fx + 5.6, fy], [fx + 3.2, fy],
      ], far ? C.armorSh : C.armorW);
      seg(ctx, fx - 4.4, fy - 0.7, fx + 6.4, fy - 0.7, 1.5, C.blueDD); // 鞋底
      circ(ctx, fx - 1.4, fy - 6.4, 1.25, C.gold);
    }
  }

  function drawLeg(ctx, hip, knee, foot, far, skate, t, phase) {
    var skin = far ? C.skinSh : C.skin, sock = far ? C.armorSh : "#ffffff";
    seg(ctx, hip.x, hip.y, knee.x, knee.y, 5.4, skin);            // 大腿
    seg(ctx, knee.x, knee.y, foot.x - 0.6, foot.y - 6.4, 4.6, sock); // 长袜
    // 袜口蓝边
    var bx = lerp(knee.x, foot.x - 0.6, 0.16), by = lerp(knee.y, foot.y - 6.4, 0.16);
    seg(ctx, knee.x, knee.y, bx, by, 4.9, far ? C.blueD : C.blue);
    drawShoe(ctx, foot.x, foot.y, far, skate, t, phase);
  }

  function drawArm(ctx, sh, el, hand, far) {
    seg(ctx, sh.x, sh.y, el.x, el.y, 6, far ? C.blueD : C.blue);       // 装甲袖
    seg(ctx, el.x, el.y, hand.x, hand.y, 4.4, far ? C.skinSh : C.skin); // 前臂
    circStroke(ctx, sh.x, sh.y, 4.1, far ? C.armorSh : C.armorW, C.outline, 1.1); // 肩甲
    circ(ctx, sh.x + 1, sh.y - 1.2, 1.3, C.cyan);
    circStroke(ctx, hand.x, hand.y, 2.8, far ? C.armorSh : "#ffffff", "rgba(24,36,56,.45)", 0.9); // 白手套
  }

  function runLegInto(out, hip, skate, a) { // 跑步腿目标点写入 scratch，免闭包+对象分配
    var swing = Math.sin(a), lift = Math.max(0, Math.cos(a));
    var amp = skate ? 13 : 11.5;
    setPt(out.foot, hip.x + amp * swing, -(skate ? 2.2 : 6.8) * lift * lift);
    setPt(out.knee, (hip.x + out.foot.x) / 2 + 3.6 + 3 * lift, (hip.y + out.foot.y) / 2 - 0.6);
    return out;
  }
  function drawEye(ctx, ex, ey, s) {
    fillEll(ctx, ex, ey, 2.7 * s, 3.5 * s, "#ffffff");
    circ(ctx, ex + 0.7 * s, ey + 0.3 * s, 2.15 * s, "#2f7fd0");
    circ(ctx, ex + 0.7 * s, ey + 0.4 * s, 1.1 * s, "#173a5e");
    circ(ctx, ex + 1.5 * s, ey - 0.7 * s, 0.75 * s, "#ffffff");
    circ(ctx, ex - 0.1 * s, ey + 1.5 * s, 0.42 * s, "rgba(255,255,255,.9)");
    ellPath(ctx, ex, ey - 0.4 * s, 2.9 * s, 3.6 * s, 0, Math.PI * 1.08, Math.PI * 1.94);
    setStroke(ctx, C.hairD); setLW(ctx, 1.5 * s);
    if (ctx.lineCap !== "round") ctx.lineCap = "round";
    ctx.stroke();
  }

  function drawPlayer(ctx, p, opts) {
    if (!ctx || !p || typeof p !== "object") return;
    opts = opts || {};
    var reduced = resolveReduced(opts);
    // reducedMotion：装饰动画时钟冻结在 0（虚线/星芒/光环/围巾波浪/轮辐全静止），
    // runPhase 驱动的四肢保留——那是与判定绑定的跑动本体，不是装饰。
    var t = reduced ? 0 : num(opts.t, 0);
    var phase = num(p.runPhase, 0);
    var vy = num(p.vy, 0), jumps = num(p.jumps, 0);
    var duck = !!p.ducking;
    var air = !duck && (jumps > 0 || Math.abs(vy) > 60);
    var shield = !!opts.shield, burst = !!opts.burst;
    var skate = !!opts.skate, hat = !!opts.hat;
    var combo = Math.max(0, Math.floor(num(opts.combo, 0)));
    var invuln = opts.invuln;
    var invulnAlpha = 1;
    if ((typeof invuln === "number" && invuln > 0) || invuln === true) {
      if (reduced) invulnAlpha = 0.55; // 减动效：常亮半透明，不闪烁
      else {
        var blinkSrc = typeof invuln === "number" ? invuln : num(opts.t, 0);
        if (Math.floor(blinkSrc * 12) % 2 === 0) invulnAlpha = 0.35;
      }
    }

    // ---- 姿态骨架（landmarks，scratch 复用）----
    var bob = reduced ? 0 : duck ? -Math.abs(Math.sin(phase)) * 0.9
      : air ? 0 : -Math.abs(Math.cos(phase)) * 2.1;
    var hip = SK.hip, shoulder = SK.shoulder, head = SK.head, headRx, headRy;
    if (duck) {
      setPt(hip, -2, -11 + bob); setPt(shoulder, 4, -20 + bob);
      setPt(head, 8.5, -25 + bob); headRx = 9.6; headRy = 9;
    } else {
      var lean = burst ? 2.2 : skate ? 1.6 : air ? clamp(vy / 900, -1.2, 1.8) : 0.8;
      setPt(hip, 0, (air ? -21 : -20) + bob);
      setPt(shoulder, 2 + lean * 0.5, -33 + bob);
      setPt(head, 3 + lean, -41.6 + bob); headRx = 10.6; headRy = 10.1;
    }
    var stream = burst ? 9 : air ? 6 : duck ? 7 : skate ? 5 : 2.5; // 头发/围巾后飘量

    // ---- 四肢目标点（scratch）----
    var legNear = SK.legNear, legFar = SK.legFar, armNear = SK.armNear, armFar = SK.armFar;
    if (duck) {
      var shuf = Math.sin(phase) * 2.2;
      setPt(legNear.knee, 7.5, -9.5); setPt(legNear.foot, 6 + shuf, 0);
      setPt(legFar.knee, -4.5, -6); setPt(legFar.foot, -11 - shuf, 0);
      setPt(armNear.el, 9, -15); setPt(armNear.hand, 14.5, -13.5);
      setPt(armFar.el, -3, -14); setPt(armFar.hand, -9.5, -12);
    } else if (air) {
      var fall = clamp((vy + 260) / 1000, 0, 1); // 上升收腿 → 下落伸腿准备落地
      var spread = jumps >= 2 ? 3 : 0;
      setPt(legNear.knee, 7.5 + spread, lerp(-15, -11, fall));
      setPt(legNear.foot, lerp(2.5, 6.5, fall), lerp(-5.5, -1.6, fall));
      setPt(legFar.knee, -6.5 - spread, lerp(-14, -11.5, fall));
      setPt(legFar.foot, lerp(-11.5, -4.5, fall), lerp(-8, -3.4, fall));
      setPt(armNear.el, shoulder.x + 7, shoulder.y - 3);
      setPt(armNear.hand, shoulder.x + 12, shoulder.y - 8.5);
      setPt(armFar.el, shoulder.x - 7.5, shoulder.y - 2);
      setPt(armFar.hand, shoulder.x - 12.5, shoulder.y - 7);
    } else {
      runLegInto(legNear, hip, skate, phase);
      runLegInto(legFar, hip, skate, phase + Math.PI);
      var aSwing = Math.sin(phase + Math.PI) * (skate ? 6.5 : 8.5);
      setPt(armNear.el, shoulder.x + aSwing * 0.45 - 1, shoulder.y + 6.5);
      setPt(armNear.hand, shoulder.x + aSwing, shoulder.y + 10.5 - Math.abs(Math.cos(phase)) * 1.6);
      setPt(armFar.el, shoulder.x - aSwing * 0.45 - 2.5, shoulder.y + 6.5);
      setPt(armFar.hand, shoulder.x - aSwing - 1.5, shoulder.y + 10.5);
    }
    var shNear = setPt(SK.shNear, shoulder.x + 1.6, shoulder.y + 1);
    var shFar = setPt(SK.shFar, shoulder.x - 2.6, shoulder.y + 1.4);

    ctx.save();
    ctx.translate(num(p.x, 0), num(p.y, 0));
    // ---- 落点影（R6-6/R7-6）：空中也画、留在地面标落点，随高度缩小变淡；
    // 在无敌闪烁 alpha 之前画，影子不跟着闪。groundY 缺省 app 的 GROUND=259.2。
    // R7-6：地面带减负（scenery 删虚线/槽线降 alpha）的同时影子本身加码——
    // rx 下限 9→12、alpha 下限 0.12→0.20（贴地 17/0.34），不再是带内最淡最小。
    var groundY = num(opts.groundY, num(opts.GROUND, 259.2));
    var airH = clamp(groundY - num(p.y, groundY), 0, 180);
    var shK = clamp(airH / 140, 0, 1); // 0=贴地 1=二段跳高点量级
    groundShadow(ctx, 0, airH + 2.5,
      duck ? 19 : lerp(17, 12, shK), lerp(0.34, 0.2, shK));
    if (invulnAlpha < 1) ctx.globalAlpha = alphaOf(ctx) * invulnAlpha;

    // ---- 爆发拖尾：残影 + 速度线（最底层）----
    if (burst) {
      for (var gi = 3; gi >= 1; gi--) {
        ctx.save();
        ctx.globalAlpha *= 0.30 - gi * 0.075;
        ctx.translate(-gi * 15, gi * 0.8);
        var gc = gi === 1 ? "#9fe8ff" : "#5fb8e8";
        fillEll(ctx, head.x - 3, head.y + 3, headRx + 2.5, headRy + 5, gc); // 发团
        circ(ctx, head.x, head.y, headRx - 1, gc);
        poly(ctx, [
          [shoulder.x - 8, shoulder.y], [shoulder.x + 8, shoulder.y],
          [hip.x + 13, hip.y + 5], [hip.x - 13, hip.y + 5],
        ], gc);
        seg(ctx, hip.x, hip.y, legNear.foot.x, legNear.foot.y - 3, 4.6, gc);
        seg(ctx, hip.x, hip.y, legFar.foot.x, legFar.foot.y - 3, 4.6, gc);
        ctx.restore();
      }
      if (!reduced) { // 速度线是纯装饰动效，减动效时整组停掉（残影保留作爆发反馈）
        var prevA = alphaOf(ctx);
        ctx.globalAlpha = prevA * 0.5;
        for (var si = 0; si < 6; si++) {
          var sy = -46 + si * 7.5 + Math.sin(t * 22 + si * 2.4) * 1.6;
          var sl = 20 + 14 * (0.5 + 0.5 * Math.sin(t * 17 + si * 1.9));
          seg(ctx, -16 - sl, sy, -16, sy, 2, si % 2 ? "#ffffff" : C.cyan);
        }
        ctx.globalAlpha = prevA;
      }
    }

    // ---- 护盾底光 ----
    // R6-5/R7 护盾圈几何账（旧注释「假领地收到 ~5px」算错，纠正）：圈
    // rx22/ry27、圆心 x+1 => 右缘 +23、顶 -53≈头顶、底 +1≈脚底。触发
    // |dx|<hitW（地面 34/飞鸟 36/雪球 40）时障碍中心还在 +34..+40，
    // 但视觉半宽约 21/22/28，视觉边缘已到 +13/+14/+12——即触发瞬间
    // 障碍边缘已深入圈内约 9-11px。这是判定半宽 > 视觉半宽的固有差：
    // 要让触发恰在圈缘，rx 得收到约 12、比裙摆(±13.5)还小，不可能。
    // 圈的职责只是贴身标识、不额外夸大领地（旧 rx30 右缘 +31 更夸张）；
    // 下蹲 rx21/ry18 顶 -34=下蹲判定顶。
    var shC = SK.shC;
    shC.x = 1; shC.y = duck ? -16 : -26; shC.rx = duck ? 21 : 22; shC.ry = duck ? 18 : 27;
    if (shield) {
      var prevS = alphaOf(ctx);
      ctx.globalAlpha = prevS * (0.85 + 0.15 * Math.sin(t * 4));
      radialGlow(ctx, shC.x, shC.y, shC.ry + 4, "rgba(120,200,255,.20)", "rgba(120,200,255,0)");
      ctx.globalAlpha = prevS;
    }
    if (combo >= 3) { // 连击金色气场（克制，只做氛围）
      var prevC = alphaOf(ctx);
      ctx.globalAlpha = prevC * (0.35 + Math.min(0.3, combo * 0.02));
      radialGlow(ctx, 0, -26, 34, "rgba(255,217,77,.35)", "rgba(255,217,77,0)");
      ctx.globalAlpha = prevC;
    }

    // ---- 机械翼（远翼先画）----
    var flap = air ? -0.14 + Math.sin(t * 12) * 0.17
      : duck ? 0.38 : burst ? 0.22 : reduced ? 0 : Math.sin(phase * 1.0) * 0.06;
    var wingRoot = setPt(SK.wingRoot, shoulder.x - 5.5, shoulder.y + 2.5);
    drawWing(ctx, wingRoot.x - 1.5, wingRoot.y - 2, flap + 0.13, duck ? 0.62 : 0.76, true);
    drawWing(ctx, wingRoot.x, wingRoot.y, flap, duck ? 0.8 : 1, false);

    // ---- 后发：深蓝灰长发，尾端随速度后飘 ----
    var flut = reduced ? 0 : Math.sin(t * 7 + phase * 0.7) * 1.6;
    ctx.beginPath();
    ctx.moveTo(head.x + headRx - 1.5, head.y - 5);
    ctx.bezierCurveTo(head.x + 4, head.y - headRy - 3, head.x - 8, head.y - headRy - 2.5,
      head.x - headRx - 1.5, head.y - 2);
    ctx.bezierCurveTo(head.x - headRx - 3 - stream * 0.4, head.y + 7,
      head.x - headRx - 4 - stream, head.y + 15 + flut,
      head.x - headRx + 1 - stream * 0.8, head.y + 23 + flut);      // 左发尾尖
    ctx.quadraticCurveTo(head.x - 6 - stream * 0.5, head.y + 18,
      head.x - 6.5 - stream * 0.55, head.y + 25 + flut * 0.6);      // 中发尾尖
    ctx.quadraticCurveTo(head.x - 1, head.y + 19.5, head.x + 2.5, head.y + 24);
    ctx.quadraticCurveTo(head.x + 6.5, head.y + 17, head.x + headRx - 0.5, head.y + 9);
    ctx.bezierCurveTo(head.x + headRx + 1, head.y + 2, head.x + headRx, head.y - 2,
      head.x + headRx - 1.5, head.y - 5);
    ctx.closePath();
    ctx.fillStyle = C.hair; ctx.fill();
    ctx.strokeStyle = C.outline; ctx.lineWidth = 1.3; ctx.lineJoin = "round"; ctx.stroke();
    // 发丝高光
    curve(ctx, [
      [head.x - 7, head.y - 7], [head.x - 10 - stream * 0.3, head.y + 3],
      [head.x - 9 - stream * 0.7, head.y + 14 + flut],
    ], 2.1, "rgba(147,169,198,.75)");
    curve(ctx, [
      [head.x - 2, head.y - 9.5], [head.x - 5, head.y + 2],
      [head.x - 4 - stream * 0.4, head.y + 15],
    ], 1.7, "rgba(93,116,153,.8)");

    // ---- 围巾尾（红，波浪后飘 + 奶油条纹 + 流苏）----
    var neck = setPt(SK.neck, shoulder.x + 0.5, shoulder.y - 1.5);
    var scarfLen = 19 + stream * 1.15;
    var topPts = SCARF_TOP, botPts = SCARF_BOT;
    for (var wi = 0; wi <= 4; wi++) {
      var wk = wi / 4;
      var wx = neck.x - 3 - scarfLen * wk;
      var wy = neck.y + 2 + Math.sin(t * 9 - wk * 4.2 + (reduced ? 0 : phase * 0.5)) * (1 + wk * 2.6) + wk * (duck ? 1 : 3.5);
      topPts[wi][0] = wx; topPts[wi][1] = wy;
      botPts[wi][0] = wx; botPts[wi][1] = wy + 5.2 - wk * 1.2;
    }
    for (var ai = 0; ai < 5; ai++) {
      SCARF_ALL[ai][0] = topPts[ai][0]; SCARF_ALL[ai][1] = topPts[ai][1];
      SCARF_ALL[9 - ai][0] = botPts[ai][0]; SCARF_ALL[9 - ai][1] = botPts[ai][1];
    }
    poly(ctx, SCARF_ALL, C.scarf, C.scarfD, 1.1);
    for (var stri = 1; stri <= 2; stri++) { // 条纹
      var sk = stri / 3, sIdx = sk * 4, s0 = Math.floor(sIdx), sFrac = sIdx - s0;
      var stx = lerp(topPts[s0][0], topPts[Math.min(4, s0 + 1)][0], sFrac);
      var sty = lerp(topPts[s0][1], topPts[Math.min(4, s0 + 1)][1], sFrac);
      seg(ctx, stx, sty + 0.4, stx - 1.2, sty + 4.4, 2.2, C.cream);
    }
    var tailEnd = topPts[4];
    for (var fi = 0; fi < 3; fi++) { // 流苏
      seg(ctx, tailEnd[0], tailEnd[1] + fi * 1.9,
        tailEnd[0] - 3.4, tailEnd[1] + fi * 1.9 + Math.sin(t * 11 + fi) * 1.2, 1.3, C.scarf);
    }

    // ---- 远侧手脚（压暗一档拉开层次）----
    drawArm(ctx, shFar, armFar.el, armFar.hand, true);
    drawLeg(ctx, hip, legFar.knee, legFar.foot, true, skate, t, phase + Math.PI);
    drawLeg(ctx, hip, legNear.knee, legNear.foot, false, skate, t, phase);

    // ---- 躯干装甲 ----
    var waistY = hip.y - 3.5;
    poly(ctx, [
      [shoulder.x - 7.5, shoulder.y + 0.5], [shoulder.x + 8.5, shoulder.y + 0.5],
      [hip.x + 6.8, waistY + 1.5], [hip.x - 6, waistY + 1.5],
    ], C.armorW, C.outline, 1.3);
    poly(ctx, [ // 右侧蓝甲片
      [shoulder.x + 3.5, shoulder.y + 0.5], [shoulder.x + 8.5, shoulder.y + 0.5],
      [hip.x + 6.8, waistY + 1.5], [hip.x + 2.6, waistY + 1.5],
    ], C.blue);
    poly(ctx, [ // 领口 V
      [shoulder.x - 4.6, shoulder.y - 0.5], [shoulder.x + 5.6, shoulder.y - 0.5],
      [shoulder.x + 0.5, shoulder.y + 4.6],
    ], C.blueD);
    // 胸口青色宝石
    poly(ctx, [
      [shoulder.x + 0.5, shoulder.y + 5.2], [shoulder.x + 3.1, shoulder.y + 8],
      [shoulder.x + 0.5, shoulder.y + 11], [shoulder.x - 2.1, shoulder.y + 8],
    ], C.cyan, C.blueDD, 0.9);
    circ(ctx, shoulder.x - 0.4, shoulder.y + 7.2, 0.8, "#ffffff");
    seg(ctx, hip.x - 6.2, waistY + 0.6, hip.x + 6.8, waistY + 0.6, 3, C.blueDD); // 腰带
    rrPath(ctx, hip.x - 2, waistY - 1.1, 4.6, 3.6, 1);
    ctx.fillStyle = C.gold; ctx.fill();
    ctx.strokeStyle = C.goldD; ctx.lineWidth = 0.9; ctx.stroke();

    // ---- 装甲裙：后层蓝裙摆 + 三片前甲 ----
    var hemY = hip.y + (air ? 3.4 : 5.2), hemW = air ? 15 : duck ? 14.5 : 13.5;
    ctx.beginPath();
    ctx.moveTo(hip.x - 7.5, waistY + 0.5);
    ctx.lineTo(hip.x + 7.5, waistY + 0.5);
    ctx.lineTo(hip.x + hemW, hemY);
    for (var sc = 0; sc < 4; sc++) { // 裙摆扇贝边
      var x0 = hip.x + hemW - (sc + 0.5) * (hemW * 2 / 4);
      var x1 = hip.x + hemW - (sc + 1) * (hemW * 2 / 4);
      ctx.quadraticCurveTo(x0, hemY + 3.2, x1, hemY);
    }
    ctx.closePath();
    ctx.fillStyle = C.blueD; ctx.fill();
    ctx.strokeStyle = C.outline; ctx.lineWidth = 1.2; ctx.lineJoin = "round"; ctx.stroke();
    for (var pi = 0; pi < 3; pi++) {
      var pk = pi - 1; // -1/0/1
      poly(ctx, [
        [hip.x + pk * 4.6 - 2.6, waistY + 1], [hip.x + pk * 4.6 + 2.6, waistY + 1],
        [hip.x + pk * (hemW * 0.62) + 4.4, hemY + 0.6],
        [hip.x + pk * (hemW * 0.62), hemY + 2.6],
        [hip.x + pk * (hemW * 0.62) - 4.4, hemY + 0.6],
      ], PLATE_COLS[pi], "rgba(24,36,56,.55)", 1);
      circ(ctx, hip.x + pk * (hemW * 0.62), hemY - 0.6, 1.15, C.gold);
    }

    // ---- 近侧手臂（压在躯干前）----
    drawArm(ctx, shNear, armNear.el, armNear.hand, false);

    // ---- 围巾圈（脖子一圈 + 结 + 前垂片）----
    fillEll(ctx, neck.x, neck.y + 1.2, 8.2, 4.4, C.scarf);
    ellPath(ctx, neck.x, neck.y + 1.2, 8.2, 4.4, 0, Math.PI * 0.08, Math.PI * 0.92);
    ctx.strokeStyle = C.cream; ctx.lineWidth = 1.8; ctx.stroke();
    ellPath(ctx, neck.x, neck.y + 1.2, 8.2, 4.4);
    ctx.strokeStyle = C.scarfD; ctx.lineWidth = 1.1; ctx.stroke();
    poly(ctx, [
      [neck.x + 3.4, neck.y + 3.4], [neck.x + 7.6, neck.y + 4.2],
      [neck.x + 6.4, neck.y + 10.5], [neck.x + 3.8, neck.y + 9],
    ], C.scarf, C.scarfD, 1);
    circ(ctx, neck.x + 5.2, neck.y + 3.6, 2.5, C.scarfD);

    // ---- 头：脸 / 五官 / 前发 ----
    ellStroke(ctx, head.x, head.y, headRx, headRy, C.skin, "rgba(160,105,80,.5)", 1.1);
    fillEll(ctx, head.x + 7.6, head.y + 4.6, 2.7, 1.6, C.blush);  // 腮红
    fillEll(ctx, head.x - 6.4, head.y + 4.6, 2.3, 1.4, C.blush);
    drawEye(ctx, head.x - 3.6, head.y + 1.9, 0.82); // 远眼略小（3/4 脸）
    drawEye(ctx, head.x + 4.4, head.y + 1.9, 1);
    seg(ctx, head.x + 8.6, head.y + 4.1, head.x + 8.1, head.y + 5, 1, "rgba(200,140,105,.8)"); // 鼻尖
    if (air || burst) { // 张嘴小 o
      fillEll(ctx, head.x + 3.4, head.y + 6.6, 1.7, 2.1, "#a84a52");
      fillEll(ctx, head.x + 3.4, head.y + 7.4, 1.1, 1, "#e88a92");
    } else if (duck) { // 抿嘴用力
      curve(ctx, [[head.x + 1.4, head.y + 6.8], [head.x + 3.4, head.y + 6.2], [head.x + 5.2, head.y + 6.8]],
        1.4, "#b45a5e");
    } else { // 微笑
      ellPath(ctx, head.x + 3.2, head.y + 5.4, 2.5, 2, 0, Math.PI * 0.15, Math.PI * 0.85);
      ctx.strokeStyle = "#b45a5e"; ctx.lineWidth = 1.4; ctx.lineCap = "round"; ctx.stroke();
    }
    // 刘海（锯齿下缘）+ 两侧鬓发
    ctx.beginPath();
    ctx.moveTo(head.x - headRx - 0.4, head.y + 1.5);
    ctx.bezierCurveTo(head.x - headRx - 0.6, head.y - headRy - 1.6,
      head.x + headRx * 0.4, head.y - headRy - 3.4, head.x + headRx + 0.6, head.y - 4.5);
    ctx.bezierCurveTo(head.x + headRx + 1, head.y - 1, head.x + headRx - 0.6, head.y + 0.5,
      head.x + 7.4, head.y - 1.8);
    ctx.lineTo(head.x + 5.2, head.y + 0.9); ctx.lineTo(head.x + 3, head.y - 2.2);
    ctx.lineTo(head.x + 0.6, head.y + 0.7); ctx.lineTo(head.x - 1.8, head.y - 2.4);
    ctx.lineTo(head.x - 4.4, head.y + 0.5); ctx.lineTo(head.x - 6.6, head.y - 2);
    ctx.quadraticCurveTo(head.x - headRx + 0.6, head.y - 0.6, head.x - headRx - 0.4, head.y + 1.5);
    ctx.closePath();
    ctx.fillStyle = C.hair; ctx.fill();
    ctx.strokeStyle = C.outline; ctx.lineWidth = 1.2; ctx.lineJoin = "round"; ctx.stroke();
    curve(ctx, [ // 刘海高光带
      [head.x - 7.5, head.y - 6.5], [head.x - 1, head.y - 9.3], [head.x + 6, head.y - 7.6],
    ], 2.4, "rgba(147,169,198,.8)");
    poly(ctx, [ // 右鬓发（脸侧长束）
      [head.x + headRx - 2.6, head.y - 4], [head.x + headRx + 0.8, head.y - 1],
      [head.x + headRx - 0.6, head.y + 11.5], [head.x + headRx - 3.6, head.y + 6],
    ], C.hair, C.outline, 1.1);
    poly(ctx, [ // 左鬓发
      [head.x - headRx + 2.2, head.y - 3.4], [head.x - headRx - 0.8, head.y + 0.5],
      [head.x - headRx + 0.8, head.y + 10.5], [head.x - headRx + 3.4, head.y + 5],
    ], C.hairD, C.outline, 1.1);
    circ(ctx, head.x + headRx - 2.2, head.y - 3.4, 1.8, C.gold); // 发饰
    sparkle(ctx, head.x + headRx - 2.2, head.y - 3.4, 3.4, "#fff2b8", 0.55 + 0.45 * Math.sin(t * 5));

    // ---- 圣诞帽（斜戴，帽尖垂向后方）----
    if (hat) {
      var hy = head.y - headRy + 2.2;
      ctx.beginPath();
      ctx.moveTo(head.x - 8.6, hy + 1.6);
      ctx.bezierCurveTo(head.x - 7, hy - 8.5, head.x + 1, hy - 12.5, head.x + 7.5, hy - 10.5);
      ctx.bezierCurveTo(head.x + 3, hy - 8, head.x - 3.5, hy - 6.5, head.x - 11.5, hy - 3.5);
      ctx.bezierCurveTo(head.x - 13.5, hy - 1, head.x - 11, hy + 1.2, head.x - 8.6, hy + 1.6);
      ctx.closePath();
      ctx.fillStyle = "#d63a44"; ctx.fill();
      ctx.strokeStyle = "rgba(120,20,30,.7)"; ctx.lineWidth = 1.2; ctx.lineJoin = "round"; ctx.stroke();
      circ(ctx, head.x - 12.3, hy - 2.6 + Math.sin(t * 8) * 0.9, 3.4, "#ffffff"); // 绒球
      ctx.beginPath(); ctx.arc(head.x - 12.3, hy - 2.6 + Math.sin(t * 8) * 0.9, 3.4, 0, TAU);
      ctx.strokeStyle = "rgba(150,170,200,.6)"; ctx.lineWidth = 1; ctx.stroke();
      ctx.save();
      ctx.translate(head.x - 0.6, hy + 1.8); ctx.rotate(-0.1);
      rrPath(ctx, -10.6, -2.9, 21.2, 5.8, 2.9);
      ctx.fillStyle = "#ffffff"; ctx.fill();
      ctx.strokeStyle = "rgba(150,170,200,.65)"; ctx.lineWidth = 1.1; ctx.stroke();
      ctx.restore();
    }

    // ---- 浅绿矩形光环（标志！圆角矩形环，微微倾斜悬浮）----
    // R6-5 光环不探鸟区：上抬量收到 2.3（戴帽时光环压在垂帽前方同高），
    // 站立最坏相位（bob=0+浮动上抬+倾角）外辉光顶 ≈-61.8 ≥ 判定顶 -62；
    // 下蹲顶 ≈-44.9，整圈在鸟底 -52 之下 7px，蹲过鸟光环不沾鸟身
    var haloY = head.y - headRy - (duck ? 3.4 : 2.3) + Math.sin(t * 2.6) * 0.6;
    ctx.save();
    ctx.translate(head.x - 0.8, haloY); ctx.rotate(-0.03);
    rrPath(ctx, -13.5, -3.5, 27, 7, 3.5); // 同一条路径四层描边（路径描边后不消失）
    setStroke(ctx, "rgba(168,230,176,.38)"); setLW(ctx, 6.5); ctx.stroke(); // 外辉光
    setStroke(ctx, C.haloEdge); setLW(ctx, 5.2); ctx.stroke();             // 深衬边（亮底可读）
    setStroke(ctx, C.halo); setLW(ctx, 3.1); ctx.stroke();
    setStroke(ctx, "rgba(255,255,255,.75)"); setLW(ctx, 1.1); ctx.stroke(); // 高光芯
    ctx.restore();

    // ---- 护盾前框：旋转虚线环 + 高光弧 + 菱面刻线 ----
    if (shield) {
      ctx.save();
      ctx.globalAlpha *= 0.9;
      ellPath(ctx, shC.x, shC.y, shC.rx, shC.ry); // 同路径双描边
      setStroke(ctx, "rgba(8,24,40,.45)"); setLW(ctx, 5); ctx.stroke();
      setStroke(ctx, "rgba(110,195,255,.9)"); setLW(ctx, 2.6); ctx.stroke();
      if (typeof ctx.setLineDash === "function") {
        ctx.setLineDash(SHIELD_DASH);
        ctx.lineDashOffset = -t * 26;
        ellPath(ctx, shC.x, shC.y, shC.rx - 4.5, shC.ry - 4.5);
        ctx.strokeStyle = "rgba(190,235,255,.75)"; ctx.lineWidth = 1.8; ctx.stroke();
        ctx.setLineDash(EMPTY_DASH);
      }
      ellPath(ctx, shC.x, shC.y, shC.rx - 1.5, shC.ry - 1.5, 0, Math.PI * 1.02, Math.PI * 1.52);
      ctx.strokeStyle = "rgba(255,255,255,.95)"; ctx.lineWidth = 3; ctx.lineCap = "round"; ctx.stroke();
      for (var hi = 0; hi < 3; hi++) {
        var ha = t * 1.7 + hi * TAU / 3;
        sparkle(ctx, shC.x + Math.cos(ha) * shC.rx, shC.y + Math.sin(ha) * shC.ry,
          3.6, "#dff4ff", 0.75);
      }
      ctx.restore();
    }

    // ---- 连击星芒环绕 ----
    if (combo >= 3) {
      var n = Math.min(6, combo);
      for (var ci = 0; ci < n; ci++) {
        var ca = t * 3.4 + ci * TAU / n;
        sparkle(ctx, Math.cos(ca) * 23, -26 + Math.sin(ca) * 25,
          3 + (ci % 2), "#ffe98a", 0.85);
      }
    }
    // 二段跳脚下光环一闪
    if (air && jumps >= 2) {
      var prevJ = alphaOf(ctx);
      ctx.globalAlpha = prevJ * (0.55 + 0.3 * Math.sin(t * 14));
      ellPath(ctx, 0, -1.5, 15, 4);
      setStroke(ctx, C.cyan); setLW(ctx, 2.2); ctx.stroke();
      ctx.globalAlpha = prevJ;
    }
    ctx.restore();
  }

  // =====================================================================
  // 障碍：地面（树/雪人/礼物/冰晶/岩石）/ 飞鸟（猫头鹰/蝙蝠）/ 雪球
  // 地面障碍局部坐标原点=底边中心（o.y），向上为负；视觉宽 ≤44、高 50~58。
  // =====================================================================
  function drawTree(ctx, t, seed, reduced) {
    backing(ctx, 0, -27, 21, 28); // R7-4 统一深色投影底衬（七种障碍同规格）
    // 树干 + 雪堆底座
    poly(ctx, [[-3.6, 0], [3.6, 0], [2.6, -9], [-2.6, -9]], "#7a4a2b", "rgba(60,32,16,.7)", 1);
    fillEll(ctx, 0, -0.8, 15, 3.4, "rgba(240,248,255,.95)");
    // 四层枝叶：每层扇贝下缘 + 积雪 + 由深到浅的绿
    for (var i = 0; i < TREE_TIERS.length; i++) {
      var tr = TREE_TIERS[i], hw = tr.w / 2, top = tr.base - tr.h;
      ctx.beginPath();
      ctx.moveTo(0, top);
      ctx.quadraticCurveTo(hw * 0.55, top + tr.h * 0.42, hw, tr.base - 1.5);
      var scallops = 4;
      for (var s = 0; s < scallops; s++) {
        var x0 = hw - (s + 0.5) * (tr.w / scallops);
        var x1 = hw - (s + 1) * (tr.w / scallops);
        ctx.quadraticCurveTo(x0, tr.base + 3.4, x1, tr.base - 1.5);
      }
      ctx.quadraticCurveTo(-hw * 0.55, top + tr.h * 0.42, 0, top);
      ctx.closePath();
      setFill(ctx, tr.col); ctx.fill();
      setStroke(ctx, "rgba(4,34,20,.95)"); setLW(ctx, 2.6); // 描边加粗：手机小屏轮廓不糊
      if (ctx.lineJoin !== "round") ctx.lineJoin = "round";
      ctx.stroke();
      // 枝叶积雪：下缘一排扁雪包（同色一条路径批填充）+ 顶部雪尘
      if (typeof ctx.ellipse === "function") {
        ctx.beginPath();
        for (var sn = 0; sn < 3; sn++) {
          var sx = -hw * 0.62 + sn * hw * 0.62;
          ctx.moveTo(sx + hw * 0.3, tr.base - 2.6);
          ctx.ellipse(sx, tr.base - 2.6, hw * 0.3, 2.1, 0, 0, TAU);
        }
        setFill(ctx, "rgba(245,250,255,.92)"); ctx.fill();
      } else {
        for (var sn2 = 0; sn2 < 3; sn2++) {
          fillEll(ctx, -hw * 0.62 + sn2 * hw * 0.62, tr.base - 2.6, hw * 0.3, 2.1, "rgba(245,250,255,.92)");
        }
      }
      fillEll(ctx, 0, top + 2.4, hw * 0.34, 1.9, "rgba(245,250,255,.85)");
    }
    // 金色花环串（正弦垂线，scratch 点）+ 彩球
    for (var g = 0; g <= 16; g++) GARLAND_PTS[g][0] = Math.sin(g * 1.15 + seed) * GARLAND_W[g];
    curve(ctx, GARLAND_PTS, 2.4, "rgba(255,224,102,.95)");
    // 彩球批处理：球身逐色填充，描边/高光各一条路径（moveTo 防子路径连线）
    for (var b = 0; b < TREE_BAUBLES.length; b++) {
      circ(ctx, TREE_BAUBLES[b][0], TREE_BAUBLES[b][1], 3.2, TREE_BAUBLES[b][2]);
    }
    ctx.beginPath();
    for (var b2 = 0; b2 < TREE_BAUBLES.length; b2++) {
      ctx.moveTo(TREE_BAUBLES[b2][0] + 3.2, TREE_BAUBLES[b2][1]);
      ctx.arc(TREE_BAUBLES[b2][0], TREE_BAUBLES[b2][1], 3.2, 0, TAU);
    }
    setStroke(ctx, "rgba(20,40,30,.45)"); setLW(ctx, 0.8); ctx.stroke();
    ctx.beginPath();
    for (var b3 = 0; b3 < TREE_BAUBLES.length; b3++) {
      ctx.moveTo(TREE_BAUBLES[b3][0] - 0.8 + 0.8, TREE_BAUBLES[b3][1] - 0.9);
      ctx.arc(TREE_BAUBLES[b3][0] - 0.8, TREE_BAUBLES[b3][1] - 0.9, 0.8, 0, TAU);
    }
    setFill(ctx, "rgba(255,255,255,.95)"); ctx.fill();
    if (!reduced) for (var b4 = 0; b4 < TREE_BAUBLES.length; b4++) {
      var tw = Math.sin(t * 3.6 + seed + b4 * 1.7);
      if (tw > 0.72) sparkle(ctx, TREE_BAUBLES[b4][0], TREE_BAUBLES[b4][1], 4.6, "#fff6c8", (tw - 0.72) * 3);
    }
    // 星顶（R6-5：星尖 -56、星芒 -57.5，都收进判定顶 -58 以内，
    // 脚擦过树顶时不再视觉压星 8-11px 却判定已过）
    sparkle(ctx, 0, -51, 6.5, "rgba(255,233,138,.55)", 0.8);
    starPath(ctx, 0, -51, 5, 2.2, -Math.PI / 2);
    ctx.fillStyle = C.gold; ctx.fill();
    ctx.strokeStyle = "rgba(140,95,10,.9)"; ctx.lineWidth = 1.6; ctx.lineJoin = "round"; ctx.stroke();
    circ(ctx, 0, -51, 1.4, "#fff3b8");
  }

  function drawSnowmanBall(ctx, cx, cy, r) { // 三段雪球身（蓝灰阴影面 + 高光）
    circStroke(ctx, cx, cy, r, "#f6fbff", "#7d9cbd", 1.8); // R6-13 雪人描边加深加粗
    ellPath(ctx, cx + r * 0.34, cy + r * 0.3, r * 0.72, r * 0.78, 0, -0.4, Math.PI * 0.72);
    setStroke(ctx, "rgba(150,185,220,.65)"); setLW(ctx, r * 0.34); ctx.stroke();
    fillEll(ctx, cx - r * 0.38, cy - r * 0.42, r * 0.34, r * 0.2, "rgba(255,255,255,.95)", -0.6);
  }
  function drawSnowman(ctx, t, seed, reduced) {
    backing(ctx, 0, -27, 21, 28);
    // 树枝手臂（先画，压在身体后）
    var wave = reduced ? 0 : Math.sin(t * 2.6 + seed) * 2.2;
    seg(ctx, -8, -31, -19, -38 + wave, 2.6, "#6e4525");
    seg(ctx, -16.5, -36.4 + wave, -20.5, -40.5 + wave, 1.8, "#6e4525");
    seg(ctx, -16.5, -36.4 + wave, -21.5, -34.5 + wave, 1.8, "#6e4525");
    seg(ctx, 8, -31, 18.5, -26.5, 2.6, "#6e4525");
    seg(ctx, 15.8, -27.8, 19.5, -31.5, 1.8, "#6e4525");
    seg(ctx, 15.8, -27.8, 20.5, -25.2, 1.8, "#6e4525");
    drawSnowmanBall(ctx, 0, -13.5, 13.5);
    drawSnowmanBall(ctx, 0, -30.5, 10.2);
    drawSnowmanBall(ctx, 0, -43.5, 8.2);
    fillEll(ctx, 0, -0.8, 16, 3.2, "rgba(240,248,255,.95)");
    // 煤炭纽扣 / 眼睛 / 微笑（同色批填充：煤黑一条路径、眼高光一条路径）
    ctx.beginPath();
    ctx.moveTo(1.5, -33.5); ctx.arc(0, -33.5, 1.5, 0, TAU);
    ctx.moveTo(1.5, -28); ctx.arc(0, -28, 1.5, 0, TAU);
    ctx.moveTo(-2.9 + 1.25, -45.2); ctx.arc(-2.9, -45.2, 1.25, 0, TAU);
    ctx.moveTo(2.9 + 1.25, -45.2); ctx.arc(2.9, -45.2, 1.25, 0, TAU);
    for (var m = 0; m < 4; m++) {
      var ma = Math.PI * (0.22 + m * 0.19);
      var mx = Math.cos(ma) * 4.4 - 1.2, my = -43.5 + Math.sin(ma) * 3.6;
      ctx.moveTo(mx + 0.72, my); ctx.arc(mx, my, 0.72, 0, TAU);
    }
    setFill(ctx, "#2c3440"); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-2.5 + 0.45, -45.6); ctx.arc(-2.5, -45.6, 0.45, 0, TAU);
    ctx.moveTo(3.3 + 0.45, -45.6); ctx.arc(3.3, -45.6, 0.45, 0, TAU);
    setFill(ctx, "#ffffff"); ctx.fill();
    // 胡萝卜鼻（指向玩家一侧）+ 腮红
    poly(ctx, [[-3.4, -44.6], [-16.5, -42.2], [-3.2, -41.6]], "#f28c28", "#c96a12", 1);
    seg(ctx, -9, -43.9, -9.6, -42.6, 1.1, "#c96a12");
    fillEll(ctx, 5.6, -41.6, 2.2, 1.4, C.blush);
    // 红围巾
    ellStroke(ctx, 0, -36.8, 8.6, 3.6, C.scarf, C.scarfD, 1.1);
    poly(ctx, [[4.6, -35], [9.4, -34.2], [8.6, -26.5], [5.2, -27.6]], C.scarf, C.scarfD, 1);
    seg(ctx, 5.4, -28.6, 8.9, -28, 1.8, C.cream);
    // 礼帽
    poly(ctx, [[-6.4, -49.6], [6.4, -49.6], [5.4, -58.5], [-5.4, -58.5]], "#33404f", "#1d2733", 1.1);
    fillEll(ctx, 0, -49.4, 10.5, 2.6, "#26313f");
    seg(ctx, -5.9, -52.4, 5.9, -52.4, 3, C.scarf); // 帽带
    fillEll(ctx, 0, -58.6, 5.4, 1.7, "#42536a");
    fillEll(ctx, -1.5, -59.4, 3.6, 1.2, "rgba(245,250,255,.9)"); // 帽顶积雪
  }

  function drawGift(ctx, t, seed, reduced) {
    backing(ctx, 0, -27, 21, 28);
    fillEll(ctx, 0, -0.8, 17, 3.2, "rgba(240,248,255,.9)");
    // 盒身（正面红 + 右侧暗面，立体感；描边 R6-13 与冰/岩同档 1.9）
    poly(ctx, [[-18, 0], [12, 0], [12, -38], [-18, -38]], "#d63a44", "rgba(105,16,26,.88)", 1.9);
    poly(ctx, [[12, 0], [19, -4.5], [19, -42.5], [12, -38]], "#a92f3c", "rgba(105,16,26,.88)", 1.9);
    poly(ctx, [[-18, -38], [12, -38], [19, -42.5], [-11, -42.5]], "#e85560", "rgba(105,16,26,.75)", 1.5);
    // 盒盖
    poly(ctx, [[-19.5, -37], [13.5, -37], [13.5, -45], [-19.5, -45]], "#c23340", "rgba(105,16,26,.88)", 1.9);
    poly(ctx, [[13.5, -37], [20.5, -41.5], [20.5, -49.5], [13.5, -45]], "#93262f", "rgba(105,16,26,.88)", 1.9);
    poly(ctx, [[-19.5, -45], [13.5, -45], [20.5, -49.5], [-12.5, -49.5]], "#e04a55", "rgba(105,16,26,.75)", 1.5);
    // 金丝带（竖 + 横 + 顶面延续）
    ctx.fillStyle = C.gold;
    ctx.fillRect(-6.5, -45, 7, 45);
    ctx.fillRect(-18, -22.5, 30, 6);
    poly(ctx, [[-6.5, -45], [0.5, -45], [7.5, -49.5], [0.5, -49.5]], "#f5c542");
    ctx.strokeStyle = "rgba(160,110,20,.55)"; ctx.lineWidth = 1;
    ctx.strokeRect(-6.5, -45, 7, 45);
    // 蝴蝶结
    var bowY = -51.5 + (reduced ? 0 : Math.sin(t * 3 + seed) * 0.5);
    fillEll(ctx, -8.5, bowY, 7.5, 4.2, C.gold, -0.5);
    fillEll(ctx, 8.5, bowY, 7.5, 4.2, C.gold, 0.5);
    ellPath(ctx, -8.5, bowY, 7.5, 4.2, -0.5);
    ctx.strokeStyle = C.goldD; ctx.lineWidth = 1.2; ctx.stroke();
    ellPath(ctx, 8.5, bowY, 7.5, 4.2, 0.5); ctx.stroke();
    fillEll(ctx, -8.5, bowY, 3.6, 1.9, "#f5c542", -0.5);
    fillEll(ctx, 8.5, bowY, 3.6, 1.9, "#f5c542", 0.5);
    circStroke(ctx, 0, bowY, 3.4, "#f5c542", C.goldD, 1.1);
    // 吊牌 + 雪尘 + 闪光
    ctx.save(); ctx.translate(9.5, -30); ctx.rotate(0.22);
    rrPath(ctx, -4.5, -3.2, 9, 6.4, 1.6);
    ctx.fillStyle = C.cream; ctx.fill();
    ctx.strokeStyle = "rgba(160,120,70,.7)"; ctx.lineWidth = 1; ctx.stroke();
    circ(ctx, -2.8, 0, 1.1, C.goldD);
    poly(ctx, [[1.6, 1.9], [3.4, -0.4], [1.6, -1.9], [-0.2, -0.4]], "#d63a44");
    ctx.restore();
    fillEll(ctx, -13, -45.8, 5.5, 1.7, "rgba(245,250,255,.92)");
    fillEll(ctx, 15.5, -49.8, 4.4, 1.5, "rgba(245,250,255,.9)");
    if (!reduced) {
      var tw = Math.sin(t * 4 + seed);
      if (tw > 0.55) sparkle(ctx, -13, -30, 5, "#ffe9a8", (tw - 0.55) * 2.2);
    }
  }

  var ICE_SHARD_L = [[-19, 0], [-15, -22], [-9, -30], [-6, 0]];
  var ICE_SHARD_R = [[7, 0], [10, -26], [16, -34], [19, 0]];
  var ICE_HI_L = [-11.5, -24], ICE_HI_R = [13.5, -27];
  function drawIceShard(ctx, pts, col, hi) {
    // R6-13 深描边 2.2 逻辑px（390 下 1.5 实际）：冰晶不再靠亚像素蓝边撑轮廓
    poly(ctx, pts, col, "rgba(8,40,74,.96)", 2.9);
    seg(ctx, pts[0][0] + 2.5, pts[0][1] - 3, hi[0], hi[1], 2.2, "rgba(255,255,255,.85)");
  }
  function drawIce(ctx, t, seed, reduced) {
    backing(ctx, 0, -27, 21, 28); // R7-4 统一深色投影（原冷暗 .30 与他种不一致）
    fillEll(ctx, 0, -0.6, 20, 4.2, "rgba(24,58,92,.5)"); // 底座深色压边
    fillEll(ctx, 0, -0.8, 17, 3.2, "rgba(240,248,255,.95)");
    drawIceShard(ctx, ICE_SHARD_L, "#63b8ec", ICE_HI_L);
    drawIceShard(ctx, ICE_SHARD_R, "#3f9cdd", ICE_HI_R);
    // 主晶柱：三面切面
    poly(ctx, [[-8, 0], [-7, -38], [-1, -55], [3, -38], [4, 0]], "#8fd0f6", "rgba(8,40,74,.96)", 2.9);
    poly(ctx, [[3, -38], [10, -30], [11, 0], [4, 0]], "#2f8ad2", "rgba(8,40,74,.96)", 2.9);
    poly(ctx, [[-1, -55], [3, -38], [-7, -38]], "#eaf7ff");
    seg(ctx, -4.6, -6, -3.4, -34, 2.6, "rgba(255,255,255,.9)");
    seg(ctx, 6.8, -8, 6.2, -26, 1.8, "rgba(255,255,255,.55)");
    seg(ctx, -6, -20, 2, -14, 1.2, "rgba(90,160,210,.7)");  // 内裂纹
    seg(ctx, 2, -14, 8, -19, 1.2, "rgba(90,160,210,.7)");
    seg(ctx, -3, -32, 4, -27, 1.1, "rgba(90,160,210,.6)");
    // R7-4 删除冰的青色径向光晕：发光=可拾取，障碍只留暗影+深描边+闪光点
    if (!reduced) {
      var tw = Math.sin(t * 4.4 + seed);
      if (tw > 0.4) sparkle(ctx, -1, -50, 5.5, "#eaf9ff", (tw - 0.4) * 1.7);
      if (tw < -0.55) sparkle(ctx, 13, -30, 4.2, "#eaf9ff", (-tw - 0.55) * 2.2);
    }
  }

  function drawRock(ctx, t, seed, reduced) {
    backing(ctx, 0, -27, 21, 28); // R7-4 统一深色投影（原暖色光晕像拾取提示，已删）
    fillEll(ctx, 0, -0.6, 21, 4.2, "rgba(20,30,46,.5)"); // 底座深色压边
    fillEll(ctx, 0, -0.8, 18, 3.2, "rgba(240,248,255,.9)");
    // 主岩体（多边形切面，深描边 2.2 逻辑px，R6-13）
    poly(ctx, [
      [-20, 0], [-19.5, -20], [-12, -39], [-2, -51], [9, -48], [18, -32], [20, -12], [19, 0],
    ], "#8fa2ba", "rgba(14,24,40,.97)", 2.9);
    poly(ctx, [[-12, -39], [-2, -51], [4, -36], [-3, -19], [-14, -21]], "#b3c3d8");
    poly(ctx, [[9, -48], [18, -32], [20, -12], [10, -17], [4, -36]], "#6d81a0");
    poly(ctx, [[-14, -21], [-3, -19], [2, 0], [-16, 0]], "#6b7d96");
    seg(ctx, -8, -33, -4, -22, 1.3, "rgba(40,52,72,.65)"); // 裂纹
    seg(ctx, -4, -22, 1, -26, 1.3, "rgba(40,52,72,.65)");
    seg(ctx, 12, -28, 9, -18, 1.2, "rgba(40,52,72,.55)");
    // 积雪帽 + 雪檐
    ctx.beginPath();
    ctx.moveTo(-13.5, -37.5);
    ctx.quadraticCurveTo(-6, -52.5, 2, -52.8);
    ctx.quadraticCurveTo(10, -52.5, 14.5, -41);
    ctx.quadraticCurveTo(8, -45.6, 2, -44.4);
    ctx.quadraticCurveTo(-5, -45.8, -13.5, -37.5);
    ctx.closePath();
    ctx.fillStyle = "#f6fbff"; ctx.fill();
    ctx.strokeStyle = "rgba(96,138,182,.92)"; ctx.lineWidth = 1.8; ctx.stroke(); // 雪帽深边，黎明雪地前不融
    fillEll(ctx, -15, -19.5, 5.5, 2, "rgba(246,251,255,.92)");
    // 侧边小石 + 冬青点缀
    poly(ctx, [[13, 0], [15, -8], [21, -9], [22.5, 0]], "#8b9bb3", "rgba(20,30,46,.9)", 1.8);
    fillEll(ctx, 18, -9.4, 4.2, 1.6, "rgba(246,251,255,.95)");
    fillEll(ctx, -16.5, -27, 3.4, 1.9, "#2b8a5e", -0.7);
    fillEll(ctx, -13.8, -29.5, 3.4, 1.9, "#34a06c", 0.5);
    circ(ctx, -15.2, -26.4, 1.7, "#e03a4a");
    circ(ctx, -13.4, -25.2, 1.5, "#e03a4a");
    circ(ctx, -15.7, -27, 0.55, "rgba(255,255,255,.9)");
    if (!reduced) {
      var tw = Math.sin(t * 3.8 + seed + 2);
      if (tw > 0.65) sparkle(ctx, 2, -51, 4.6, "#ffffff", (tw - 0.65) * 2.8);
    }
  }

  var FEATHER_COS = Math.cos(Math.PI * 0.12), FEATHER_SIN = Math.sin(Math.PI * 0.12);
  function drawOwl(ctx, t, seed, reduced) {
    // 局部原点=身体中心；判定占 o.y-36..o.y，中心取 o.y-18
    // R6-5 翼尖 ±22（原 ±27）：判定半宽 36，触发瞬间翼尖距玩家中心 14，
    // 恰抵裙摆边（13.5），不再提前 6px 扫过身体却不判
    var flap = reduced ? 0 : Math.sin(t * 13 + seed);
    var bobY = reduced ? 0 : Math.sin(t * 6.5 + seed) * 1.6;
    ctx.translate(0, bobY);
    backing(ctx, 0, 0, 21, 17); // R7-4 统一深色投影（飞鸟同规格、随 bob）
    // 双翼（扇动：翼尖上下摆，羽缘扇贝）
    for (var side = -1; side <= 1; side += 2) {
      var tipX = side * 22, tipY = -7 - flap * 9;
      ctx.beginPath();
      ctx.moveTo(side * 8, -8);
      ctx.quadraticCurveTo(side * 16, -14 - flap * 7, tipX, tipY);
      ctx.quadraticCurveTo(side * 19, tipY + 6.5, side * 16, tipY + 6);
      ctx.quadraticCurveTo(side * 17, tipY + 11, side * 13, tipY + 10);
      ctx.quadraticCurveTo(side * 13.5, tipY + 14.5, side * 10, 6);
      ctx.quadraticCurveTo(side * 7, 0, side * 8, -8);
      ctx.closePath();
      ctx.fillStyle = side < 0 ? "#9a6c3e" : "#b07f4a"; ctx.fill();
      ctx.strokeStyle = "rgba(44,26,10,.96)"; ctx.lineWidth = 2.6; ctx.lineJoin = "round"; ctx.stroke();
      curve(ctx, [
        [side * 10, -5], [side * 15, -8 - flap * 6], [side * 20.5, tipY + 1.5],
      ], 1.6, "rgba(240,220,190,.55)"); // 羽纹
      curve(ctx, [
        [side * 10.5, 0], [side * 14, -2 - flap * 5], [side * 17, tipY + 7.5],
      ], 1.4, "rgba(240,220,190,.4)");
    }
    // 尾羽
    poly(ctx, [[-5, 12], [5, 12], [7, 19], [2.4, 17.4], [0, 19.6], [-2.4, 17.4], [-7, 19]],
      "#6e5136", "rgba(66,44,24,.7)", 1.1);
    // 身体 + 肚皮羽纹
    ellStroke(ctx, 0, 1, 12.6, 15.6, "#b8895a", "rgba(44,26,10,.96)", 2.6); // R6-13 猫头鹰描边同档
    fillEll(ctx, 0, 6.5, 8.4, 9.6, "#f2e3c8");
    if (typeof ctx.ellipse === "function") { // 肚皮羽纹 9 弧同描边，一条路径批描
      ctx.beginPath();
      for (var fr = 0; fr < 3; fr++) {
        for (var fc = -1; fc <= 1; fc++) {
          var fcx = fc * 4.6, fcy = 2.5 + fr * 4.6;
          ctx.moveTo(fcx + 2.6 * FEATHER_COS, fcy + 1.9 * FEATHER_SIN);
          ctx.ellipse(fcx, fcy, 2.6, 1.9, 0, Math.PI * 0.12, Math.PI * 0.88);
        }
      }
      setStroke(ctx, "rgba(150,117,79,.75)"); setLW(ctx, 1.3); ctx.stroke();
    } else {
      for (var fr2 = 0; fr2 < 3; fr2++) {
        for (var fc2 = -1; fc2 <= 1; fc2++) {
          ellPath(ctx, fc2 * 4.6, 2.5 + fr2 * 4.6, 2.6, 1.9, 0, Math.PI * 0.12, Math.PI * 0.88);
          setStroke(ctx, "rgba(150,117,79,.75)"); setLW(ctx, 1.3); ctx.stroke();
        }
      }
    }
    // 耳羽簇
    poly(ctx, [[-10.5, -10], [-13, -19.5], [-5.5, -14.5]], "#7a5a3d", "rgba(66,44,24,.7)", 1.2);
    poly(ctx, [[10.5, -10], [13, -19.5], [5.5, -14.5]], "#7a5a3d", "rgba(66,44,24,.7)", 1.2);
    // 面盘（心形奶油脸）+ 眉羽
    ctx.beginPath();
    ctx.moveTo(0, -1.5);
    ctx.bezierCurveTo(-11, -4, -11.5, -15.5, -5.5, -16.8);
    ctx.bezierCurveTo(-2, -17.6, 0, -15.4, 0, -13.8);
    ctx.bezierCurveTo(0, -15.4, 2, -17.6, 5.5, -16.8);
    ctx.bezierCurveTo(11.5, -15.5, 11, -4, 0, -1.5);
    ctx.closePath();
    ctx.fillStyle = "#f7ecd4"; ctx.fill();
    ctx.strokeStyle = "rgba(122,90,61,.65)"; ctx.lineWidth = 1.2; ctx.stroke();
    // 大眼（盯向玩家：瞳孔偏左下）
    for (var e = -1; e <= 1; e += 2) {
      circStroke(ctx, e * 5.2, -9.6, 4.5, "#ffffff", "rgba(66,44,24,.7)", 1.2);
      circ(ctx, e * 5.2 - 1.1, -8.9, 3.1, "#e8a13a");
      circ(ctx, e * 5.2 - 1.3, -8.8, 1.85, "#2c1c10");
      circ(ctx, e * 5.2 - 2.2, -10.1, 0.95, "#ffffff");
      ellPath(ctx, e * 5.2, -10.4, 4.7, 4.4, 0, Math.PI * 1.12, Math.PI * 1.88);
      ctx.strokeStyle = "#5e4326"; ctx.lineWidth = 2; ctx.lineCap = "round"; ctx.stroke();
    }
    // 喙 + 爪
    poly(ctx, [[-2.4, -4.6], [2.4, -4.6], [0, -0.6]], "#f28c28", "#c96a12", 1.1);
    for (var cl = -1; cl <= 1; cl += 2) {
      seg(ctx, cl * 4.6, 15.6, cl * 4.6 - 1.8, 18.6, 1.9, "#f2a13a");
      seg(ctx, cl * 4.6, 15.6, cl * 4.6 + 0.4, 19, 1.9, "#f2a13a");
      seg(ctx, cl * 4.6, 15.6, cl * 4.6 + 2.4, 18.4, 1.9, "#f2a13a");
    }
    // 圣诞小围巾（和雪人/爱丽丝呼应，一眼认出是圣诞款飞鸟）
    ellStroke(ctx, 0, 2.1, 9.6, 3.2, C.scarf, C.scarfD, 1.1);
    poly(ctx, [[6.8, 3.4], [11, 4.6], [10, 11.4], [7, 9.6]], C.scarf, C.scarfD, 1);
    seg(ctx, 7.4, 8.4, 10.3, 9.4, 1.7, C.cream);
  }

  function drawBat(ctx, t, seed, reduced) {
    // R6-5 翼尖 ±22（原 ±28）同猫头鹰：触发时翼尖恰抵裙摆边，不提前扫身
    // R7-4 统一深色投影+提亮翼面+深描边 2.1：原暖色光晕先于身体被看见、
    // 形似路灯/道具光晕，已删；夜空下靠翼面提亮与描边先看见身体
    var flap = reduced ? 0 : Math.sin(t * 17 + seed);
    if (!reduced) ctx.translate(0, Math.sin(t * 8.5 + seed) * 1.8);
    backing(ctx, 0, 0, 21, 17);
    for (var side = -1; side <= 1; side += 2) {
      var tipX = side * 22, tipY = -6 - flap * 10;
      ctx.beginPath();
      ctx.moveTo(side * 6, -6);
      ctx.quadraticCurveTo(side * 15, -13 - flap * 8, tipX, tipY);
      ctx.quadraticCurveTo(side * 18.5, tipY + 5, side * 16, tipY + 9.5);
      ctx.quadraticCurveTo(side * 13.5, tipY + 5.5, side * 11.5, tipY + 11);
      ctx.quadraticCurveTo(side * 8.5, tipY + 7, side * 7, 7);
      ctx.quadraticCurveTo(side * 5, 0, side * 6, -6);
      ctx.closePath();
      ctx.fillStyle = side < 0 ? "#705c9c" : "#836fb2"; ctx.fill();
      ctx.strokeStyle = "rgba(18,10,36,.97)"; ctx.lineWidth = 2.7; ctx.lineJoin = "round"; ctx.stroke();
      seg(ctx, side * 7, -5, side * 16, -9 - flap * 7, 1.5, "rgba(205,188,240,.65)"); // 翼骨
      seg(ctx, side * 7, -3, side * 12.5, tipY + 9, 1.3, "rgba(205,188,240,.5)");
    }
    ellStroke(ctx, 0, 2, 9.6, 12, "#8a76b4", "rgba(18,10,36,.97)", 2.7);
    fillEll(ctx, 0, 6.5, 5.8, 7.4, "#c4b4e0");
    // 大耳 + 内耳粉
    poly(ctx, [[-7.5, -7], [-10.5, -18.5], [-2.5, -11.5]], "#65548a", "rgba(24,16,42,.95)", 1.9);
    poly(ctx, [[7.5, -7], [10.5, -18.5], [2.5, -11.5]], "#65548a", "rgba(24,16,42,.95)", 1.9);
    poly(ctx, [[-7, -9.5], [-8.8, -15.8], [-4.2, -11.4]], C.pink);
    poly(ctx, [[7, -9.5], [8.8, -15.8], [4.2, -11.4]], C.pink);
    // 眼睛（瞳孔偏左）+ 小獠牙 + 腮红
    for (var e = -1; e <= 1; e += 2) {
      circ(ctx, e * 4, -4.6, 2.9, "#ffffff");
      circ(ctx, e * 4 - 0.8, -4.3, 1.75, "#3a2c55");
      circ(ctx, e * 4 - 1.4, -5.2, 0.65, "#ffffff");
    }
    poly(ctx, [[-3.4, 1.2], [-1.2, 1.2], [-2.3, 4.6]], "#ffffff");
    poly(ctx, [[1.2, 1.2], [3.4, 1.2], [2.3, 4.6]], "#ffffff");
    ellPath(ctx, 0, 0.2, 3.6, 2.6, 0, Math.PI * 0.15, Math.PI * 0.85);
    ctx.strokeStyle = "#2c2145"; ctx.lineWidth = 1.4; ctx.lineCap = "round"; ctx.stroke();
    fillEll(ctx, -6.8, 0.4, 2.2, 1.4, C.blush);
    fillEll(ctx, 6.8, 0.4, 2.2, 1.4, C.blush);
    seg(ctx, -3.6, 13.4, -4.6, 16.6, 1.8, "#3a2c55");
    seg(ctx, 3.6, 13.4, 4.6, 16.6, 1.8, "#3a2c55");
  }

  function drawSnowball(ctx, o, baseY, t, seed, reduced) {
    var cx = num(o.x, 0), cy = baseY - 28, r = 28;
    if (!reduced) {
      // 雪雾+触地雪沫：alpha 直写逐个恢复，不走 save/restore 栈（原 10 对/个）
      var prevA = alphaOf(ctx);
      for (var i = 0; i < 6; i++) {
        var k = (t * 1.9 + i / 6 + seed * 0.13) % 1;
        ctx.globalAlpha = prevA * 0.34 * (1 - k);
        circ(ctx, cx + 15 + k * 23, baseY - 5 - k * 15, 4.5 + k * 7.5, "#ffffff");
      }
      for (var j = 0; j < 4; j++) {
        var jk = (t * 2.6 + j / 4 + seed * 0.07) % 1;
        ctx.globalAlpha = prevA * 0.5 * (1 - jk);
        circ(ctx, cx - 14 - jk * 16, baseY - 2 - jk * 9, 2.4 + jk * 3.4, "#ffffff");
      }
      ctx.globalAlpha = prevA;
    }
    // 球体+滚动纹理同在一个 translate 里：球体渐变用局部坐标建一次缓存复用
    ctx.save();
    ctx.translate(cx, cy);
    circ(ctx, 2.5, 2.5, r + 2.6, BACKING); // R7-4 统一深色偏移投影（原冷暗圈 .32）
    if (typeof ctx.createRadialGradient === "function") {
      setFill(ctx, cachedGradient(ctx, "snowball", function () {
        var g = ctx.createRadialGradient(-10, -12, 4, 0, 0, r + 2);
        g.addColorStop(0, "#ffffff"); g.addColorStop(0.62, "#eef6fd"); g.addColorStop(1, "#c3d9ee");
        return g;
      }));
    } else setFill(ctx, "#f2f8fe");
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
    setStroke(ctx, "rgba(20,58,98,.97)"); setLW(ctx, 3.2); ctx.stroke(); // 深描边加粗：白球压白雪也跳得出
    ctx.beginPath(); ctx.arc(0, 0, r - 1.5, 0, TAU); ctx.clip();
    ctx.rotate(num(o.spin, 0)); // 滚动纹理随 o.spin 转（与判定绑定的滚动，reduced 也保留）
    // 红缎带绕球一周随滚动转：白球在白雪地上靠这条红带先被看见（危险色，非拾取光晕）
    setFill(ctx, "#e03a4a"); ctx.fillRect(-r, -6.5, r * 2, 13);
    setFill(ctx, "#ffd94d"); ctx.fillRect(-r, -6.5, r * 2, 2.4); ctx.fillRect(-r, 4.1, r * 2, 2.4);
    for (var s = 0; s < SNOWBALL_SPOTS.length; s++) {
      var sp = SNOWBALL_SPOTS[s];
      fillEll(ctx, sp[0], sp[1], sp[2], sp[2] * 0.72,
        s % 2 ? "rgba(170,203,232,.75)" : "rgba(196,222,244,.85)", s * 0.7);
    }
    ellPath(ctx, 0, 0, 19, 19, 0, 0.4, 2.2);
    setStroke(ctx, "rgba(140,180,218,.8)"); setLW(ctx, 2.6);
    if (ctx.lineCap !== "round") ctx.lineCap = "round";
    ctx.stroke();
    ellPath(ctx, 0, 0, 11.5, 11.5, 0, 3.4, 5.4);
    setStroke(ctx, "rgba(140,180,218,.65)"); setLW(ctx, 2.2); ctx.stroke();
    circ(ctx, -7, 9, 2.1, "#9db9d4"); circ(ctx, 14, -2, 1.7, "#9db9d4");
    ctx.restore();
    // 固定光源高光（不随滚动转）+ 底部压暗
    fillEll(ctx, cx - 11, cy - 14, 9, 5.4, "rgba(255,255,255,.95)", -0.6);
    ellPath(ctx, cx, cy + 2, r - 3, r - 3, 0, Math.PI * 0.18, Math.PI * 0.82);
    setStroke(ctx, "rgba(70,120,170,.75)"); setLW(ctx, 5.5); // 底部压暗加深：触地边不融雪堆
    if (ctx.lineCap !== "round") ctx.lineCap = "round";
    ctx.stroke();
    if (!reduced) {
      var tw = Math.sin(t * 5 + seed);
      if (tw > 0.6) sparkle(ctx, cx - 16, cy - 18, 5, "#ffffff", (tw - 0.6) * 2.4);
    }
  }

  function drawObstacle(ctx, o, GROUND, t, opts) {
    if (!ctx || !o || typeof o !== "object" || o.smashed) return;
    var reduced = resolveReduced(opts);
    t = num(t, 0);
    var x = num(o.x, 0);
    var groundY = isFinite(Number(GROUND)) ? Number(GROUND) : num(o.y, 0);
    var baseY = isFinite(Number(o.y)) ? Number(o.y) : groundY;
    var emoji = stripVS(String(o.emoji || ""));
    var seed = phaseOf(o, x);
    ctx.save();
    if (o.snowball || emoji === "⚪" || emoji === "❄") {
      hazardBase(ctx, x, groundY + 3.5, 40, t, reduced); // 盘半径=雪球判定半宽 40
      drawSnowball(ctx, o, baseY, t, seed, reduced);
    } else if (o.flying || emoji === "🦉" || emoji === "🦇") {
      groundShadow(ctx, x, groundY + 3.5, 24, 0.3);
      duckChevrons(ctx, x, baseY, t, reduced);
      ctx.translate(x, baseY - 18);
      if (emoji === "🦇") drawBat(ctx, t, seed, reduced); else drawOwl(ctx, t, seed, reduced);
    } else {
      hazardBase(ctx, x, groundY + 3.5, 34, t, reduced); // 盘半径=地面判定半宽 34
      ctx.translate(x, baseY);
      if (emoji === "🎄") drawTree(ctx, t, seed, reduced);
      else if (emoji === "⛄" || emoji === "☃") drawSnowman(ctx, t, seed, reduced);
      else if (emoji === "🎁") drawGift(ctx, t, seed, reduced);
      else if (emoji === "🧊") drawIce(ctx, t, seed, reduced);
      else if (emoji === "🪨") drawRock(ctx, t, seed, reduced);
      else drawGift(ctx, t, seed, reduced); // 未知地面障碍兜底：礼物盒（不裸奔 emoji）
    }
    ctx.restore();
  }

  // =====================================================================
  // 道具：彩色光晕底 + 旋转虚线环 + 矢量小图标 + 浮动闪光
  // （已知道具全矢量绘制，不再一排 emoji；未知道具才退回 emoji 字形）
  // =====================================================================
  // 道具配色 + 派生 rgba 串在加载时一次算好（hexA 函数声明提升，此处可调用），
  // 每帧不再拼字符串；光晕渐变再经 radialGlow 的渐变缓存复用。
  var ITEM_COLORS = {
    "🥤": "#ff7a59", "🧲": "#ff5a6e", "🛡": "#5aa9e6", "⚡": "#ffb52e",
    "🛼": "#ff8fb2", "🎅": "#e03a4a", "🎁": "#e85560", "🪙": "#f5c542",
    "❤": "#ff5a6e", "⭐": "#ffd94d", "🍬": "#ff8fb2",
  };
  function itemStyle(col) {
    return {
      col: col, glow: hexA(col, 0.42), glow0: hexA(col, 0),
      ring: hexA(col, 0.9), ring2: hexA(col, 0.95),
    };
  }
  var ITEM_STYLE = {}, ITEM_STYLE_DEFAULT = itemStyle("#ffd94d");
  for (var ik in ITEM_COLORS) ITEM_STYLE[ik] = itemStyle(ITEM_COLORS[ik]);

  function drawItemIcon(ctx, emoji, t, seed) {
    // 图标局部坐标原点=中心，约 24x24
    if (emoji === "🥤") { // 能量饮料杯
      seg(ctx, 3.5, -6, 7.5, -13, 3.2, "#e03a4a");            // 吸管
      seg(ctx, 7.5, -13, 10.5, -13.6, 3.2, "#e03a4a");
      poly(ctx, [[-7.5, -6.5], [7.5, -6.5], [5.6, 11], [-5.6, 11]],
        "#ff8a5c", "rgba(150,60,25,.7)", 1.3);
      poly(ctx, [[-7.5, -6.5], [0, -6.5], [-1.2, 11], [-5.6, 11]], "#ffb08a");
      rrPath(ctx, -8.6, -9.6, 17.2, 3.8, 1.8);                // 杯盖
      ctx.fillStyle = "#ffffff"; ctx.fill();
      ctx.strokeStyle = "rgba(150,60,25,.55)"; ctx.lineWidth = 1.1; ctx.stroke();
      seg(ctx, -6.6, 0.5, 6.6, 0.5, 4.6, "#ffffff");          // 杯身白带
      starPath(ctx, 0, 0.5, 3.4, 1.5, -Math.PI / 2);
      ctx.fillStyle = "#e03a4a"; ctx.fill();
      circ(ctx, -3.4, 6.8, 1.15, "rgba(255,255,255,.85)");    // 气泡
      circ(ctx, 2.8, 8.6, 0.9, "rgba(255,255,255,.8)");
      circ(ctx, 3.9, -3.4, 0.85, "rgba(255,255,255,.85)");
    } else if (emoji === "🧲") { // U 形磁铁
      ctx.beginPath();
      ctx.arc(0, -1, 7.6, Math.PI, 0);
      ctx.strokeStyle = "#e03a4a"; ctx.lineWidth = 6.4; ctx.lineCap = "butt"; ctx.stroke();
      ctx.fillStyle = "#e03a4a";
      ctx.fillRect(-10.8, -1, 6.4, 9.5); ctx.fillRect(4.4, -1, 6.4, 9.5);
      ctx.fillStyle = "#e8eef6";                              // 银色磁极
      ctx.fillRect(-10.8, 4.6, 6.4, 4.4); ctx.fillRect(4.4, 4.6, 6.4, 4.4);
      ctx.strokeStyle = "rgba(110,25,35,.65)"; ctx.lineWidth = 1.2;
      ctx.strokeRect(-10.8, -1, 6.4, 10); ctx.strokeRect(4.4, -1, 6.4, 10);
      ellPath(ctx, 0, -1, 10.8, 10.8, 0, Math.PI * 1.08, Math.PI * 1.55);
      ctx.strokeStyle = "rgba(255,255,255,.75)"; ctx.lineWidth = 2; ctx.lineCap = "round"; ctx.stroke();
      // 磁力线小弧
      for (var i = -1; i <= 1; i++) {
        ellPath(ctx, i * 7.6, 11.6, 3.4, 2.2, 0, Math.PI * 1.1, Math.PI * 1.9);
        ctx.strokeStyle = "rgba(90,169,230,.85)"; ctx.lineWidth = 1.6; ctx.stroke();
      }
    } else if (emoji === "🛡") { // 护盾
      ctx.beginPath();
      ctx.moveTo(0, -12);
      ctx.quadraticCurveTo(7.5, -9.5, 10.5, -9.8);
      ctx.quadraticCurveTo(10.8, 2, 0, 12.5);
      ctx.quadraticCurveTo(-10.8, 2, -10.5, -9.8);
      ctx.quadraticCurveTo(-7.5, -9.5, 0, -12);
      ctx.closePath();
      ctx.fillStyle = "#5aa9e6"; ctx.fill();
      ctx.strokeStyle = "#26569e"; ctx.lineWidth = 1.6; ctx.lineJoin = "round"; ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -8.8);
      ctx.quadraticCurveTo(5.6, -6.8, 7.8, -7);
      ctx.quadraticCurveTo(8, 1.6, 0, 9.2);
      ctx.quadraticCurveTo(-8, 1.6, -7.8, -7);
      ctx.quadraticCurveTo(-5.6, -6.8, 0, -8.8);
      ctx.closePath();
      ctx.fillStyle = "#eaf4ff"; ctx.fill();
      poly(ctx, [[0, -6.4], [3.6, -1], [0, 6.8], [-3.6, -1]], C.cyan, "#26569e", 1.1);
      circ(ctx, -1.1, -2.6, 1, "#ffffff");
      sparkle(ctx, 7.5, -8, 3.6, "#dff4ff", 0.6 + 0.4 * Math.sin(t * 5 + seed));
    } else if (emoji === "⚡") { // 闪电
      poly(ctx, [
        [3.5, -13], [-6.5, 1.5], [-0.8, 1.5], [-3.8, 13],
        [7.5, -2.5], [1.4, -2.5],
      ], "#ffd94d", "#c98a12", 1.6);
      poly(ctx, [[3.5, -13], [-6.5, 1.5], [-0.8, 1.5], [1.8, -6]], "#ffe98a");
      sparkle(ctx, -8.5, -8, 3.8, "#ffe98a", 0.55 + 0.45 * Math.sin(t * 7 + seed));
      sparkle(ctx, 9, 7, 3.2, "#ffe98a", 0.55 + 0.45 * Math.cos(t * 6.3 + seed));
    } else if (emoji === "🛼") { // 轮滑鞋
      poly(ctx, [
        [-9, -10.5], [-1.5, -10.5], [-0.2, -3.5], [6.5, -1.8],
        [10.5, 0.4], [10.8, 3.4], [-9, 3.4],
      ], C.pink, "rgba(150,45,80,.7)", 1.4);
      poly(ctx, [[3.8, -2.6], [10.5, 0.4], [10.8, 3.4], [3.8, 3.4]], "#ffffff");
      seg(ctx, -7.6, -7.4, -1.8, -7.4, 2, "#ffffff");
      seg(ctx, -7.6, -4.2, -1.2, -4.2, 2, "#ffffff");
      seg(ctx, -9.5, 5.2, 11, 5.2, 2.2, "#8fa8c4");
      // 三轮批处理（同玩家轮滑鞋）：轮面/轮廓同路径、轮辐一条、轮毂一条
      ctx.beginPath();
      for (var w = 0; w < 3; w++) { ctx.moveTo(-6.4 + w * 7 + 3.1, 8.6); ctx.arc(-6.4 + w * 7, 8.6, 3.1, 0, TAU); }
      setFill(ctx, "#ffffff"); ctx.fill();
      setStroke(ctx, C.blueD); setLW(ctx, 1.3); ctx.stroke();
      ctx.beginPath();
      for (var w2 = 0; w2 < 3; w2++) {
        var wx = -6.4 + w2 * 7, a = t * 14 + seed + w2 * 1.3;
        ctx.moveTo(wx - Math.cos(a) * 2.3, 8.6 - Math.sin(a) * 2.3);
        ctx.lineTo(wx + Math.cos(a) * 2.3, 8.6 + Math.sin(a) * 2.3);
      }
      setStroke(ctx, C.blue); setLW(ctx, 1.2); setRound(ctx); ctx.stroke();
      ctx.beginPath();
      for (var w3 = 0; w3 < 3; w3++) { ctx.moveTo(-6.4 + w3 * 7 + 0.9, 8.6); ctx.arc(-6.4 + w3 * 7, 8.6, 0.9, 0, TAU); }
      setFill(ctx, C.goldD); ctx.fill();
    } else if (emoji === "🎅") { // 圣诞帽
      ctx.beginPath();
      ctx.moveTo(-9.5, 5.5);
      ctx.bezierCurveTo(-8, -6, 0, -12.5, 7, -11);
      ctx.bezierCurveTo(3, -8, -3, -6.4, -10.5, -1.5);
      ctx.bezierCurveTo(-12.5, 1.5, -11.5, 5, -9.5, 5.5);
      ctx.closePath();
      ctx.fillStyle = "#d63a44"; ctx.fill();
      ctx.strokeStyle = "rgba(120,20,30,.7)"; ctx.lineWidth = 1.3; ctx.lineJoin = "round"; ctx.stroke();
      circ(ctx, -11.8, 0.8 + Math.sin(t * 6 + seed) * 0.8, 3.9, "#ffffff");
      ctx.beginPath(); ctx.arc(-11.8, 0.8 + Math.sin(t * 6 + seed) * 0.8, 3.9, 0, TAU);
      ctx.strokeStyle = "rgba(150,170,200,.65)"; ctx.lineWidth = 1.1; ctx.stroke();
      ctx.save(); ctx.translate(-0.4, 7.2); ctx.rotate(-0.07);
      rrPath(ctx, -11.5, -3.4, 23, 6.8, 3.4);
      ctx.fillStyle = "#ffffff"; ctx.fill();
      ctx.strokeStyle = "rgba(150,170,200,.7)"; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.restore();
      sparkle(ctx, 6, -8.5, 3.6, "#ffe9a8", 0.5 + 0.5 * Math.sin(t * 5.4 + seed));
    } else if (emoji === "🎁") {
      poly(ctx, [[-9.5, 11], [9.5, 11], [9.5, -4], [-9.5, -4]], "#d63a44", "rgba(120,20,30,.7)", 1.3);
      rrPath(ctx, -11, -9.5, 22, 6, 1.6);
      ctx.fillStyle = "#c23340"; ctx.fill();
      ctx.strokeStyle = "rgba(120,20,30,.7)"; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.fillStyle = C.gold; ctx.fillRect(-2.4, -9.5, 4.8, 20.5);
      fillEll(ctx, -5.6, -12, 4.8, 2.8, C.gold, -0.5);
      fillEll(ctx, 5.6, -12, 4.8, 2.8, C.gold, 0.5);
      circ(ctx, 0, -11.4, 2.4, "#f5c542");
    } else if (emoji === "❤") {
      ctx.beginPath();
      ctx.moveTo(0, 10.5);
      ctx.bezierCurveTo(-13, 1, -10.5, -10.5, -4.8, -10.5);
      ctx.bezierCurveTo(-1.6, -10.5, 0, -7.8, 0, -5.8);
      ctx.bezierCurveTo(0, -7.8, 1.6, -10.5, 4.8, -10.5);
      ctx.bezierCurveTo(10.5, -10.5, 13, 1, 0, 10.5);
      ctx.closePath();
      ctx.fillStyle = "#ff5a6e"; ctx.fill();
      ctx.strokeStyle = "rgba(150,30,50,.7)"; ctx.lineWidth = 1.4; ctx.lineJoin = "round"; ctx.stroke();
      fillEll(ctx, -4.6, -5.6, 2.8, 1.7, "rgba(255,255,255,.8)", -0.6);
    } else if (emoji === "⭐" || emoji === "🌟") {
      starPath(ctx, 0, 0.5, 12, 5.2, -Math.PI / 2);
      ctx.fillStyle = C.gold; ctx.fill();
      ctx.strokeStyle = C.goldD; ctx.lineWidth = 1.6; ctx.lineJoin = "round"; ctx.stroke();
      circ(ctx, -3.4, -1.6, 1.15, "#8a5d10"); circ(ctx, 3.4, -1.6, 1.15, "#8a5d10");
      ellPath(ctx, 0, 1.2, 2.8, 2.2, 0, Math.PI * 0.15, Math.PI * 0.85);
      ctx.strokeStyle = "#8a5d10"; ctx.lineWidth = 1.4; ctx.lineCap = "round"; ctx.stroke();
      fillEll(ctx, -6.4, 1.6, 2.1, 1.3, C.blush);
      fillEll(ctx, 6.4, 1.6, 2.1, 1.3, C.blush);
    } else if (emoji === "🍬") {
      poly(ctx, [[-7, -3], [-13, -8], [-12, 0], [-13, 8], [-7, 3]], "#ff8fb2", "rgba(150,45,80,.6)", 1.2);
      poly(ctx, [[7, -3], [13, -8], [12, 0], [13, 8], [7, 3]], "#ff8fb2", "rgba(150,45,80,.6)", 1.2);
      circStroke(ctx, 0, 0, 8.6, "#ff6b9d", "rgba(150,45,80,.65)", 1.3);
      ellPath(ctx, 0, 0, 5.6, 5.6, 0, 0.4, 3.6);
      ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 2.6; ctx.lineCap = "round"; ctx.stroke();
      ellPath(ctx, 0, 0, 2.8, 2.8, 0, 3.8, 6.8);
      ctx.stroke();
    } else { // 未知道具：emoji 小图标兜底（光晕环仍在外层）
      ctx.font = "24px \"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(emoji || "🎁", 0, 1);
    }
  }

  function drawItem(ctx, it, t, opts) {
    if (!ctx || !it || typeof it !== "object" || it.got) return;
    var reduced = resolveReduced(opts);
    t = num(t, 0);
    var x = num(it.x, 0), y = num(it.y, 0);
    var emoji = stripVS(String(it.emoji || ""));
    var seed = phaseOf(it, x);
    var style = ITEM_STYLE[emoji] || ITEM_STYLE_DEFAULT;
    // reducedMotion：不浮动、不呼吸、虚线环不转、图标不摇摆、环绕星芒静止
    var floatY = reduced ? 0 : Math.sin(t * 3.1 + seed) * 3.2;
    var pulse = reduced ? 0.5 : 0.5 + 0.5 * Math.sin(t * 4.2 + seed);
    var tAnim = reduced ? 0 : t;
    ctx.save();
    ctx.translate(x, y + floatY);
    // 外层彩色光晕（呼吸）
    radialGlow(ctx, 0, 0, 27 + pulse * 4, style.glow, style.glow0);
    // 旋转虚线环
    if (typeof ctx.setLineDash === "function") {
      ctx.setLineDash(ITEM_DASH);
      ctx.lineDashOffset = -tAnim * 22 - seed * 8;
      ctx.beginPath(); ctx.arc(0, 0, 19.5, 0, TAU);
      setStroke(ctx, style.ring); setLW(ctx, 2.2); ctx.stroke();
      ctx.setLineDash(EMPTY_DASH);
    } else {
      ctx.beginPath(); ctx.arc(0, 0, 19.5, 0, TAU);
      setStroke(ctx, style.ring); setLW(ctx, 2.2); ctx.stroke();
    }
    // 内盘：半透明白底衬图标，夜/黎明底色都读得清（填充+描边同路径）
    circStroke(ctx, 0, 0, 16.2, "rgba(255,252,246,.88)", style.ring2, 2.4);
    ellPath(ctx, 0, -1, 14.6, 14.6, 0, Math.PI * 1.12, Math.PI * 1.62);
    ctx.strokeStyle = "rgba(255,255,255,.95)"; ctx.lineWidth = 2.6; ctx.lineCap = "round"; ctx.stroke();
    // 图标（轻微摇摆）
    ctx.save();
    if (!reduced) ctx.rotate(Math.sin(t * 2.6 + seed) * 0.07);
    var iconScale = emoji === "🧲" || emoji === "🎅" ? 0.92 : 1;
    if (iconScale !== 1) ctx.scale(iconScale, iconScale);
    drawItemIcon(ctx, emoji, tAnim, seed);
    ctx.restore();
    // 环绕闪光（reduced 时位置/亮度冻结）
    for (var i = 0; i < 3; i++) {
      var a = tAnim * 2.2 + seed + i * TAU / 3;
      var tw = 0.5 + 0.5 * Math.sin(tAnim * 5.6 + seed + i * 2.1);
      sparkle(ctx, Math.cos(a) * 21.5, Math.sin(a) * 21.5, 2.4 + tw * 2.4,
        "#fff6c8", 0.35 + tw * 0.6);
    }
    ctx.restore();
  }

  function hexA(hex, alpha) { // #rrggbb + alpha → rgba()
    var n = parseInt(String(hex).slice(1), 16);
    if (!isFinite(n)) return "rgba(255,217,77," + alpha + ")";
    return "rgba(" + ((n >> 16) & 255) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + alpha + ")";
  }

  // =====================================================================
  // 金币：旋转椭圆（翻面）+ 内圈 + 星面 + 高光 + 周期星芒
  // =====================================================================
  function drawCoin(ctx, c, t, opts) {
    if (!ctx || !c || typeof c !== "object" || c.got) return;
    var reduced = resolveReduced(opts);
    t = num(t, 0);
    var x = num(c.x, 0), y = num(c.y, 0);
    var seed = phaseOf(c, x);
    // reducedMotion：金币正对玩家静止（不翻面、不浮动、无周期星芒），判定中心不变
    var spin = reduced ? 1 : Math.cos(t * 5.2 + seed); // -1..1 翻面
    var face = Math.abs(spin);                      // 1=正对玩家
    // R7-12 翻面幅度收窄：rx 只在 7..12 间摆（原 4.5..12，侧面 9x24 是
    // 「胖鸡蛋」、星面消失只剩两圈压纹）。侧面宽 14 逻辑=9.5 实际px，
    // 星面按 rx/12 等比压扁但永不消失，一串金币每枚都读得出是金币。
    var rx = 7 + 5 * face, ry = 12;
    var bobY = reduced ? 0 : Math.sin(t * 3.4 + seed) * 1.6;
    ctx.save();
    ctx.translate(x, y + bobY);
    // 柔光底（固定局部坐标，渐变缓存复用：7 枚金币同帧只建一次）
    radialGlow(ctx, 0, 0, 15, "rgba(255,217,77,.26)", "rgba(255,217,77,0)"); // R7-12 柔光收小降档，与道具光晕拉开层级
    // 币身渐变：rx 量化到整数入缓存（翻面全程至多 6 个渐变（rxq 7..12），之后零新建）
    if (typeof ctx.createLinearGradient === "function") {
      var rxq = Math.round(rx);
      setFill(ctx, cachedGradient(ctx, "coin|" + rxq, function () {
        var g = ctx.createLinearGradient(-rxq, -ry, rxq, ry);
        g.addColorStop(0, "#ffe98a"); g.addColorStop(0.45, "#ffd94d");
        g.addColorStop(0.78, "#f5b82e"); g.addColorStop(1, "#e09a1e");
        return g;
      }));
    } else setFill(ctx, "#ffd94d");
    ellPath(ctx, 0, 0, rx, ry);
    ctx.fill();
    ctx.strokeStyle = "#b87a10"; ctx.lineWidth = 1.7; ctx.stroke();
    // 内圈压纹
    ellPath(ctx, 0, 0, Math.max(1.4, rx - 2.7), ry - 2.7);
    ctx.strokeStyle = "rgba(184,122,16,.8)"; ctx.lineWidth = 1.4; ctx.stroke();
    if (face > 0.35) { // 内压纹第二圈只在较正对时画，侧面不与星面挤成蛋纹
      ellPath(ctx, 0, 0, Math.max(1.1, rx - 3.6), ry - 3.6);
      ctx.strokeStyle = "rgba(255,243,184,.85)"; ctx.lineWidth = 1; ctx.stroke();
    }
    // 星面常驻：按 rx/12（0.58..1）等比压扁，侧面也保留星形轮廓（R7-12）
    ctx.save();
    ctx.scale(rx / 12, 1);
    starPath(ctx, 0, 0.4, 6.4, 2.8, -Math.PI / 2);
    ctx.fillStyle = "#e8a91c"; ctx.fill();
    ctx.strokeStyle = "rgba(150,95,10,.75)"; ctx.lineWidth = 1; ctx.lineJoin = "round"; ctx.stroke();
    circ(ctx, 0, 0.4, 1.5, "#fff3b8");
    ctx.restore();
    // 左上高光弧
    ellPath(ctx, 0, 0, Math.max(1.6, rx - 1.3), ry - 1.3, 0, Math.PI * 1.08, Math.PI * 1.58);
    ctx.strokeStyle = "rgba(255,255,255,.95)"; ctx.lineWidth = 2.2; ctx.lineCap = "round"; ctx.stroke();
    // 周期星芒（每枚金币相位错开；reduced 时停）
    if (!reduced) {
      var tw = Math.sin(t * 3.1 + seed * 2.7);
      if (tw > 0.62) {
        sparkle(ctx, rx * 0.72, -ry * 0.78, 3 + (tw - 0.62) * 9, "#fff6c8", (tw - 0.62) * 2.6);
      }
    }
    ctx.restore();
  }

  global.ArisuSprites = {
    drawPlayer: drawPlayer,
    drawObstacle: drawObstacle,
    drawItem: drawItem,
    drawCoin: drawCoin,
    setReducedMotion: setReducedMotion,
    getReducedMotion: function () { return reducedMotion; },
  };
  if (typeof module !== "undefined" && module.exports) module.exports = global.ArisuSprites;
})(typeof window !== "undefined" ? window : globalThis);
