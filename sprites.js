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
 *
 * 坐标约定（与 app.js 现有判定对齐）：
 *   - drawPlayer：p.x 为身体中心，p.y 为脚底；站立头顶约 p.y-52（判定顶 p.y-62，
 *     光环在头顶上方约 p.y-58），下蹲头顶约 p.y-34（与下蹲判定顶一致）。
 *   - drawObstacle：o.x 为判定中心；地面障碍 o.y=GROUND、视觉高约 52~58（判定 h=58），
 *     视觉宽 ≤44（判定半宽 34，不画宽误导）；飞鸟 o.y=GROUND-52 为判定底边，
 *     身体占 o.y-36..o.y（判定 h=36、半宽 36，翼展 ≤56）；雪球半径 28（判定半宽 40）。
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
  function fillEll(ctx, x, y, rx, ry, color, rot) {
    ellPath(ctx, x, y, rx, ry, rot); ctx.fillStyle = color; ctx.fill();
  }
  function circ(ctx, x, y, r, color) {
    ctx.beginPath(); ctx.arc(x, y, Math.max(0.1, r), 0, TAU);
    ctx.fillStyle = color; ctx.fill();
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
    if (color) { ctx.fillStyle = color; ctx.fill(); }
    if (stroke) {
      ctx.strokeStyle = stroke; ctx.lineWidth = lw || 1.2;
      ctx.lineJoin = "round"; ctx.stroke();
    }
  }
  function seg(ctx, x1, y1, x2, y2, w, color) {
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
    ctx.strokeStyle = color; ctx.lineWidth = w;
    ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.stroke();
  }
  function curve(ctx, pts, w, color) { // 过点平滑曲线（二次贝塞尔串）
    if (pts.length < 2) return;
    ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length - 1; i++) {
      var mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
    }
    ctx.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
    ctx.strokeStyle = color; ctx.lineWidth = w;
    ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.stroke();
  }
  function starPath(ctx, cx, cy, rO, rI, rot) {
    ctx.beginPath();
    for (var i = 0; i < 10; i++) {
      var r = i % 2 === 0 ? rO : rI, a = (rot || -Math.PI / 2) + i * Math.PI / 5;
      var x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }
  function sparkle(ctx, x, y, r, color, alpha) { // 四角星芒
    if (r <= 0.4 || alpha <= 0.02) return;
    ctx.save(); ctx.globalAlpha *= clamp(alpha, 0, 1);
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.quadraticCurveTo(x, y, x, y + r);
    ctx.quadraticCurveTo(x, y, x - r, y);
    ctx.quadraticCurveTo(x, y, x, y - r);
    ctx.closePath(); ctx.fillStyle = color; ctx.fill();
    ctx.restore();
  }
  function groundShadow(ctx, x, y, rx, alpha) {
    ctx.save(); ctx.globalAlpha *= alpha;
    fillEll(ctx, x, y, rx, rx * 0.22, "#28466e");
    ctx.restore();
  }
  function radialGlow(ctx, x, y, r, inner, outer) {
    if (typeof ctx.createRadialGradient === "function") {
      var g = ctx.createRadialGradient(x, y, 1, x, y, r);
      g.addColorStop(0, inner); g.addColorStop(1, outer);
      ctx.fillStyle = g;
    } else ctx.fillStyle = inner;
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

  // =====================================================================
  // 玩家：Q 版爱丽丝（深蓝灰长发 / 浅绿矩形光环 / 蓝白装甲裙 / 机械翼）
  // 局部坐标：原点=脚底中心，朝右（+x 为前进方向），站立头顶约 -52。
  // =====================================================================
  function drawWing(ctx, rx, ry, flap, scale, dark) {
    // 三片机械翼刃扇形展开：上扬 / 平伸 / 下垂，刃面分段 + 青色刃尖灯
    var blades = [
      { dx: -0.82, dy: -0.58, len: 21, w: 6.4 },
      { dx: -1.0, dy: -0.06, len: 26, w: 7.2 },
      { dx: -0.84, dy: 0.5, len: 19, w: 5.8 },
    ];
    var cosF = Math.cos(flap), sinF = Math.sin(flap);
    for (var i = 0; i < blades.length; i++) {
      var b = blades[i];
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
      for (var i = 0; i < 3; i++) {
        var wx = fx - 3 + i * 4.1, wy = fy - 1.7;
        circ(ctx, wx, wy, 1.95, far ? "#cfe0f2" : "#ffffff");
        ctx.beginPath(); ctx.arc(wx, wy, 1.95, 0, TAU);
        ctx.strokeStyle = C.blueD; ctx.lineWidth = 1; ctx.stroke();
        var a = t * 16 + phase + i;
        seg(ctx, wx - Math.cos(a) * 1.5, wy - Math.sin(a) * 1.5,
          wx + Math.cos(a) * 1.5, wy + Math.sin(a) * 1.5, 0.9, C.blue);
        circ(ctx, wx, wy, 0.6, C.goldD);
      }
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
    circ(ctx, sh.x, sh.y, 4.1, far ? C.armorSh : C.armorW);             // 肩甲
    ctx.beginPath(); ctx.arc(sh.x, sh.y, 4.1, 0, TAU);
    ctx.strokeStyle = C.outline; ctx.lineWidth = 1.1; ctx.stroke();
    circ(ctx, sh.x + 1, sh.y - 1.2, 1.3, C.cyan);
    circ(ctx, hand.x, hand.y, 2.8, far ? C.armorSh : "#ffffff");        // 白手套
    ctx.beginPath(); ctx.arc(hand.x, hand.y, 2.8, 0, TAU);
    ctx.strokeStyle = "rgba(24,36,56,.45)"; ctx.lineWidth = 0.9; ctx.stroke();
  }

  function drawPlayer(ctx, p, opts) {
    if (!ctx || !p) return;
    opts = opts || {};
    var t = num(opts.t, 0);
    var phase = num(p.runPhase, 0);
    var vy = num(p.vy, 0), jumps = num(p.jumps, 0);
    var duck = !!p.ducking;
    var air = !duck && (jumps > 0 || Math.abs(vy) > 60);
    var shield = !!opts.shield, burst = !!opts.burst;
    var skate = !!opts.skate, hat = !!opts.hat;
    var combo = Math.max(0, Math.floor(num(opts.combo, 0)));
    var invuln = opts.invuln;
    var blink = false;
    if (typeof invuln === "number" && invuln > 0) blink = Math.floor(invuln * 12) % 2 === 0;
    else if (invuln === true) blink = Math.floor(t * 12) % 2 === 0;

    // ---- 姿态骨架（landmarks）----
    var bob = duck ? -Math.abs(Math.sin(phase)) * 0.9
      : air ? 0 : -Math.abs(Math.cos(phase)) * 2.1;
    var hip, shoulder, head, headRx, headRy;
    if (duck) {
      hip = { x: -2, y: -11 + bob }; shoulder = { x: 4, y: -20 + bob };
      head = { x: 8.5, y: -25 + bob }; headRx = 9.6; headRy = 9;
    } else {
      var lean = burst ? 2.2 : skate ? 1.6 : air ? clamp(vy / 900, -1.2, 1.8) : 0.8;
      hip = { x: 0, y: (air ? -21 : -20) + bob };
      shoulder = { x: 2 + lean * 0.5, y: -33 + bob };
      head = { x: 3 + lean, y: -41.6 + bob }; headRx = 10.6; headRy = 10.1;
    }
    var stream = burst ? 9 : air ? 6 : duck ? 7 : skate ? 5 : 2.5; // 头发/围巾后飘量

    // ---- 四肢目标点 ----
    var legNear, legFar, armNear, armFar;
    function runLeg(a) {
      var swing = Math.sin(a), lift = Math.max(0, Math.cos(a));
      var amp = skate ? 13 : 11.5;
      var foot = {
        x: hip.x + amp * swing,
        y: -(skate ? 2.2 : 6.8) * lift * lift,
      };
      var knee = {
        x: (hip.x + foot.x) / 2 + 3.6 + 3 * lift,
        y: (hip.y + foot.y) / 2 - 0.6,
      };
      return { knee: knee, foot: foot };
    }
    if (duck) {
      var shuf = Math.sin(phase) * 2.2;
      legNear = { knee: { x: 7.5, y: -9.5 }, foot: { x: 6 + shuf, y: 0 } };
      legFar = { knee: { x: -4.5, y: -6 }, foot: { x: -11 - shuf, y: 0 } };
      armNear = { el: { x: 9, y: -15 }, hand: { x: 14.5, y: -13.5 } };
      armFar = { el: { x: -3, y: -14 }, hand: { x: -9.5, y: -12 } };
    } else if (air) {
      var fall = clamp((vy + 260) / 1000, 0, 1); // 上升收腿 → 下落伸腿准备落地
      var spread = jumps >= 2 ? 3 : 0;
      legNear = {
        knee: { x: 7.5 + spread, y: lerp(-15, -11, fall) },
        foot: { x: lerp(2.5, 6.5, fall), y: lerp(-5.5, -1.6, fall) },
      };
      legFar = {
        knee: { x: -6.5 - spread, y: lerp(-14, -11.5, fall) },
        foot: { x: lerp(-11.5, -4.5, fall), y: lerp(-8, -3.4, fall) },
      };
      armNear = { el: { x: shoulder.x + 7, y: shoulder.y - 3 }, hand: { x: shoulder.x + 12, y: shoulder.y - 8.5 } };
      armFar = { el: { x: shoulder.x - 7.5, y: shoulder.y - 2 }, hand: { x: shoulder.x - 12.5, y: shoulder.y - 7 } };
    } else {
      legNear = runLeg(phase);
      legFar = runLeg(phase + Math.PI);
      var aSwing = Math.sin(phase + Math.PI) * (skate ? 6.5 : 8.5);
      armNear = {
        el: { x: shoulder.x + aSwing * 0.45 - 1, y: shoulder.y + 6.5 },
        hand: { x: shoulder.x + aSwing, y: shoulder.y + 10.5 - Math.abs(Math.cos(phase)) * 1.6 },
      };
      armFar = {
        el: { x: shoulder.x - aSwing * 0.45 - 2.5, y: shoulder.y + 6.5 },
        hand: { x: shoulder.x - aSwing - 1.5, y: shoulder.y + 10.5 },
      };
    }
    var shNear = { x: shoulder.x + 1.6, y: shoulder.y + 1 };
    var shFar = { x: shoulder.x - 2.6, y: shoulder.y + 1.4 };

    ctx.save();
    ctx.translate(num(p.x, 0), num(p.y, 0));
    if (blink) ctx.globalAlpha *= 0.35;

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
      for (var si = 0; si < 6; si++) {
        var sy = -46 + si * 7.5 + Math.sin(t * 22 + si * 2.4) * 1.6;
        var sl = 20 + 14 * (0.5 + 0.5 * Math.sin(t * 17 + si * 1.9));
        ctx.save(); ctx.globalAlpha *= 0.5;
        seg(ctx, -16 - sl, sy, -16, sy, 2, si % 2 ? "#ffffff" : C.cyan);
        ctx.restore();
      }
    }

    // ---- 落地影（空中不画，免得影子跟着飞）----
    if (!air) groundShadow(ctx, 0, 2.5, duck ? 19 : 16, 0.26);

    // ---- 护盾底光 ----
    var shC = duck ? { x: 1, y: -17, rx: 29, ry: 22 } : { x: 1, y: -26, rx: 30, ry: 31 };
    if (shield) {
      ctx.save(); ctx.globalAlpha *= 0.85 + 0.15 * Math.sin(t * 4);
      radialGlow(ctx, shC.x, shC.y, shC.ry + 4, "rgba(120,200,255,.20)", "rgba(120,200,255,0)");
      ctx.restore();
    }
    if (combo >= 3) { // 连击金色气场（克制，只做氛围）
      ctx.save(); ctx.globalAlpha *= 0.35 + Math.min(0.3, combo * 0.02);
      radialGlow(ctx, 0, -26, 34, "rgba(255,217,77,.35)", "rgba(255,217,77,0)");
      ctx.restore();
    }

    // ---- 机械翼（远翼先画）----
    var flap = air ? -0.14 + Math.sin(t * 12) * 0.17
      : duck ? 0.38 : burst ? 0.22 : Math.sin(phase * 1.0) * 0.06;
    var wingRoot = { x: shoulder.x - 5.5, y: shoulder.y + 2.5 };
    drawWing(ctx, wingRoot.x - 1.5, wingRoot.y - 2, flap + 0.13, duck ? 0.62 : 0.76, true);
    drawWing(ctx, wingRoot.x, wingRoot.y, flap, duck ? 0.8 : 1, false);

    // ---- 后发：深蓝灰长发，尾端随速度后飘 ----
    var flut = Math.sin(t * 7 + phase * 0.7) * 1.6;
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
    var neck = { x: shoulder.x + 0.5, y: shoulder.y - 1.5 };
    var scarfLen = 19 + stream * 1.15;
    var topPts = [], botPts = [];
    for (var wi = 0; wi <= 4; wi++) {
      var wk = wi / 4;
      var wx = neck.x - 3 - scarfLen * wk;
      var wy = neck.y + 2 + Math.sin(t * 9 - wk * 4.2 + phase * 0.5) * (1 + wk * 2.6) + wk * (duck ? 1 : 3.5);
      topPts.push([wx, wy]);
      botPts.push([wx, wy + 5.2 - wk * 1.2]);
    }
    poly(ctx, topPts.concat(botPts.slice().reverse()), C.scarf, C.scarfD, 1.1);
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
    var plateCols = [C.armorSh, C.armorW, C.armorSh];
    for (var pi = 0; pi < 3; pi++) {
      var pk = pi - 1; // -1/0/1
      poly(ctx, [
        [hip.x + pk * 4.6 - 2.6, waistY + 1], [hip.x + pk * 4.6 + 2.6, waistY + 1],
        [hip.x + pk * (hemW * 0.62) + 4.4, hemY + 0.6],
        [hip.x + pk * (hemW * 0.62), hemY + 2.6],
        [hip.x + pk * (hemW * 0.62) - 4.4, hemY + 0.6],
      ], plateCols[pi], "rgba(24,36,56,.55)", 1);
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
    fillEll(ctx, head.x, head.y, headRx, headRy, C.skin);
    ellPath(ctx, head.x, head.y, headRx, headRy);
    ctx.strokeStyle = "rgba(160,105,80,.5)"; ctx.lineWidth = 1.1; ctx.stroke();
    fillEll(ctx, head.x + 7.6, head.y + 4.6, 2.7, 1.6, C.blush);  // 腮红
    fillEll(ctx, head.x - 6.4, head.y + 4.6, 2.3, 1.4, C.blush);
    function eye(ex, ey, s) {
      fillEll(ctx, ex, ey, 2.7 * s, 3.5 * s, "#ffffff");
      circ(ctx, ex + 0.7 * s, ey + 0.3 * s, 2.15 * s, "#2f7fd0");
      circ(ctx, ex + 0.7 * s, ey + 0.4 * s, 1.1 * s, "#173a5e");
      circ(ctx, ex + 1.5 * s, ey - 0.7 * s, 0.75 * s, "#ffffff");
      circ(ctx, ex - 0.1 * s, ey + 1.5 * s, 0.42 * s, "rgba(255,255,255,.9)");
      ellPath(ctx, ex, ey - 0.4 * s, 2.9 * s, 3.6 * s, 0, Math.PI * 1.08, Math.PI * 1.94);
      ctx.strokeStyle = C.hairD; ctx.lineWidth = 1.5 * s; ctx.lineCap = "round"; ctx.stroke();
    }
    eye(head.x - 3.6, head.y + 1.9, 0.82); // 远眼略小（3/4 脸）
    eye(head.x + 4.4, head.y + 1.9, 1);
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
    var haloY = head.y - headRy - (hat ? 9.5 : duck ? 4.6 : 5.8) + Math.sin(t * 2.6) * 0.9;
    ctx.save();
    ctx.translate(head.x - 0.8, haloY); ctx.rotate(-0.055);
    rrPath(ctx, -13.5, -3.9, 27, 7.8, 3.9);
    ctx.strokeStyle = "rgba(168,230,176,.38)"; ctx.lineWidth = 8.5; ctx.stroke(); // 外辉光
    rrPath(ctx, -13.5, -3.9, 27, 7.8, 3.9);
    ctx.strokeStyle = C.haloEdge; ctx.lineWidth = 5.2; ctx.stroke();             // 深衬边（亮底可读）
    rrPath(ctx, -13.5, -3.9, 27, 7.8, 3.9);
    ctx.strokeStyle = C.halo; ctx.lineWidth = 3.1; ctx.stroke();
    rrPath(ctx, -13.5, -3.9, 27, 7.8, 3.9);
    ctx.strokeStyle = "rgba(255,255,255,.75)"; ctx.lineWidth = 1.1; ctx.stroke(); // 高光芯
    ctx.restore();

    // ---- 护盾前框：旋转虚线环 + 高光弧 + 菱面刻线 ----
    if (shield) {
      ctx.save();
      ctx.globalAlpha *= 0.9;
      ellPath(ctx, shC.x, shC.y, shC.rx, shC.ry);
      ctx.strokeStyle = "rgba(8,24,40,.45)"; ctx.lineWidth = 5; ctx.stroke();
      ellPath(ctx, shC.x, shC.y, shC.rx, shC.ry);
      ctx.strokeStyle = "rgba(110,195,255,.9)"; ctx.lineWidth = 2.6; ctx.stroke();
      if (typeof ctx.setLineDash === "function") {
        ctx.setLineDash([9, 8]);
        ctx.lineDashOffset = -t * 26;
        ellPath(ctx, shC.x, shC.y, shC.rx - 4.5, shC.ry - 4.5);
        ctx.strokeStyle = "rgba(190,235,255,.75)"; ctx.lineWidth = 1.8; ctx.stroke();
        ctx.setLineDash([]);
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
      ctx.save(); ctx.globalAlpha *= 0.55 + 0.3 * Math.sin(t * 14);
      ellPath(ctx, 0, -1.5, 15, 4);
      ctx.strokeStyle = C.cyan; ctx.lineWidth = 2.2; ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  // =====================================================================
  // 障碍：地面（树/雪人/礼物/冰晶/岩石）/ 飞鸟（猫头鹰/蝙蝠）/ 雪球
  // 地面障碍局部坐标原点=底边中心（o.y），向上为负；视觉宽 ≤44、高 50~58。
  // =====================================================================
  function drawTree(ctx, t, seed) {
    // 树干 + 雪堆底座
    poly(ctx, [[-3.6, 0], [3.6, 0], [2.6, -9], [-2.6, -9]], "#7a4a2b", "rgba(60,32,16,.7)", 1);
    fillEll(ctx, 0, -0.8, 15, 3.4, "rgba(240,248,255,.95)");
    // 四层枝叶：每层扇贝下缘 + 积雪 + 由深到浅的绿
    var tiers = [
      { base: -6, w: 43, h: 15, col: "#1d6344" },
      { base: -17, w: 37, h: 14, col: "#247550" },
      { base: -28, w: 30, h: 13, col: "#2b8a5e" },
      { base: -38, w: 22, h: 12, col: "#34a06c" },
    ];
    for (var i = 0; i < tiers.length; i++) {
      var tr = tiers[i], hw = tr.w / 2, top = tr.base - tr.h;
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
      ctx.fillStyle = tr.col; ctx.fill();
      ctx.strokeStyle = "rgba(10,46,30,.65)"; ctx.lineWidth = 1.2; ctx.lineJoin = "round"; ctx.stroke();
      // 枝叶积雪：下缘一排扁雪包 + 顶部雪尘
      for (var sn = 0; sn < 3; sn++) {
        var sx = -hw * 0.62 + sn * hw * 0.62;
        fillEll(ctx, sx, tr.base - 2.6, hw * 0.3, 2.1, "rgba(245,250,255,.92)");
      }
      fillEll(ctx, 0, top + 2.4, hw * 0.34, 1.9, "rgba(245,250,255,.85)");
    }
    // 金色花环串（正弦垂线）+ 彩球
    var garland = [];
    for (var g = 0; g <= 16; g++) {
      var gy = -44 + g * 2.3;
      var gw = 7 + (gy + 44) * 0.34;
      garland.push([Math.sin(g * 1.15 + seed) * gw, gy]);
    }
    curve(ctx, garland, 1.5, "rgba(255,217,77,.85)");
    var baubles = [
      [-13, -11, "#ff5a6e"], [9, -13, "#ffd94d"], [15, -8, "#5ac8fa"],
      [-9, -21, "#ffd94d"], [12, -23, "#ff8fb2"], [-14, -19, "#7fe3ff"],
      [-6, -31, "#ff5a6e"], [8, -33, "#ffd94d"], [0, -26, "#b18cff"],
      [-4, -41, "#5ac8fa"], [5, -42, "#ff5a6e"],
    ];
    for (var b = 0; b < baubles.length; b++) {
      var bb = baubles[b];
      circ(ctx, bb[0], bb[1], 2.5, bb[2]);
      ctx.beginPath(); ctx.arc(bb[0], bb[1], 2.5, 0, TAU);
      ctx.strokeStyle = "rgba(20,40,30,.45)"; ctx.lineWidth = 0.8; ctx.stroke();
      circ(ctx, bb[0] - 0.8, bb[1] - 0.9, 0.8, "rgba(255,255,255,.95)");
      var tw = Math.sin(t * 3.6 + seed + b * 1.7);
      if (tw > 0.72) sparkle(ctx, bb[0], bb[1], 4.6, "#fff6c8", (tw - 0.72) * 3);
    }
    // 星顶
    sparkle(ctx, 0, -53.5, 9, "rgba(255,233,138,.55)", 0.8);
    starPath(ctx, 0, -53.5, 6, 2.6, -Math.PI / 2);
    ctx.fillStyle = C.gold; ctx.fill();
    ctx.strokeStyle = C.goldD; ctx.lineWidth = 1.1; ctx.lineJoin = "round"; ctx.stroke();
    circ(ctx, 0, -53.5, 1.5, "#fff3b8");
  }

  function drawSnowman(ctx, t, seed) {
    // 树枝手臂（先画，压在身体后）
    var wave = Math.sin(t * 2.6 + seed) * 2.2;
    seg(ctx, -8, -31, -19, -38 + wave, 2.6, "#6e4525");
    seg(ctx, -16.5, -36.4 + wave, -20.5, -40.5 + wave, 1.8, "#6e4525");
    seg(ctx, -16.5, -36.4 + wave, -21.5, -34.5 + wave, 1.8, "#6e4525");
    seg(ctx, 8, -31, 18.5, -26.5, 2.6, "#6e4525");
    seg(ctx, 15.8, -27.8, 19.5, -31.5, 1.8, "#6e4525");
    seg(ctx, 15.8, -27.8, 20.5, -25.2, 1.8, "#6e4525");
    // 三段雪球身（带蓝灰阴影面 + 高光）
    function snowball(cx, cy, r) {
      circ(ctx, cx, cy, r, "#f6fbff");
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU);
      ctx.strokeStyle = "#9db9d4"; ctx.lineWidth = 1.4; ctx.stroke();
      ellPath(ctx, cx + r * 0.34, cy + r * 0.3, r * 0.72, r * 0.78, 0, -0.4, Math.PI * 0.72);
      ctx.strokeStyle = "rgba(150,185,220,.65)"; ctx.lineWidth = r * 0.34; ctx.stroke();
      fillEll(ctx, cx - r * 0.38, cy - r * 0.42, r * 0.34, r * 0.2, "rgba(255,255,255,.95)", -0.6);
    }
    snowball(0, -13.5, 13.5);
    snowball(0, -30.5, 10.2);
    snowball(0, -43.5, 8.2);
    fillEll(ctx, 0, -0.8, 16, 3.2, "rgba(240,248,255,.95)");
    // 煤炭纽扣 / 眼睛 / 微笑
    circ(ctx, 0, -33.5, 1.5, "#2c3440"); circ(ctx, 0, -28, 1.5, "#2c3440");
    circ(ctx, -2.9, -45.2, 1.25, "#2c3440"); circ(ctx, 2.9, -45.2, 1.25, "#2c3440");
    circ(ctx, -2.5, -45.6, 0.45, "#ffffff"); circ(ctx, 3.3, -45.6, 0.45, "#ffffff");
    for (var m = 0; m < 4; m++) {
      var ma = Math.PI * (0.22 + m * 0.19);
      circ(ctx, Math.cos(ma) * 4.4 - 1.2, -43.5 + Math.sin(ma) * 3.6, 0.72, "#2c3440");
    }
    // 胡萝卜鼻（指向玩家一侧）+ 腮红
    poly(ctx, [[-3.4, -44.6], [-16.5, -42.2], [-3.2, -41.6]], "#f28c28", "#c96a12", 1);
    seg(ctx, -9, -43.9, -9.6, -42.6, 1.1, "#c96a12");
    fillEll(ctx, 5.6, -41.6, 2.2, 1.4, C.blush);
    // 红围巾
    fillEll(ctx, 0, -36.8, 8.6, 3.6, C.scarf);
    ellPath(ctx, 0, -36.8, 8.6, 3.6);
    ctx.strokeStyle = C.scarfD; ctx.lineWidth = 1.1; ctx.stroke();
    poly(ctx, [[4.6, -35], [9.4, -34.2], [8.6, -26.5], [5.2, -27.6]], C.scarf, C.scarfD, 1);
    seg(ctx, 5.4, -28.6, 8.9, -28, 1.8, C.cream);
    // 礼帽
    poly(ctx, [[-6.4, -49.6], [6.4, -49.6], [5.4, -58.5], [-5.4, -58.5]], "#33404f", "#1d2733", 1.1);
    fillEll(ctx, 0, -49.4, 10.5, 2.6, "#26313f");
    seg(ctx, -5.9, -52.4, 5.9, -52.4, 3, C.scarf); // 帽带
    fillEll(ctx, 0, -58.6, 5.4, 1.7, "#42536a");
    fillEll(ctx, -1.5, -59.4, 3.6, 1.2, "rgba(245,250,255,.9)"); // 帽顶积雪
  }

  function drawGift(ctx, t, seed) {
    fillEll(ctx, 0, -0.8, 17, 3.2, "rgba(240,248,255,.9)");
    // 盒身（正面红 + 右侧暗面，立体感）
    poly(ctx, [[-18, 0], [12, 0], [12, -38], [-18, -38]], "#d63a44", "rgba(120,20,30,.7)", 1.3);
    poly(ctx, [[12, 0], [19, -4.5], [19, -42.5], [12, -38]], "#a92f3c", "rgba(120,20,30,.7)", 1.3);
    poly(ctx, [[-18, -38], [12, -38], [19, -42.5], [-11, -42.5]], "#e85560", "rgba(120,20,30,.55)", 1.1);
    // 盒盖
    poly(ctx, [[-19.5, -37], [13.5, -37], [13.5, -45], [-19.5, -45]], "#c23340", "rgba(120,20,30,.7)", 1.3);
    poly(ctx, [[13.5, -37], [20.5, -41.5], [20.5, -49.5], [13.5, -45]], "#93262f", "rgba(120,20,30,.7)", 1.3);
    poly(ctx, [[-19.5, -45], [13.5, -45], [20.5, -49.5], [-12.5, -49.5]], "#e04a55", "rgba(120,20,30,.55)", 1.1);
    // 金丝带（竖 + 横 + 顶面延续）
    ctx.fillStyle = C.gold;
    ctx.fillRect(-6.5, -45, 7, 45);
    ctx.fillRect(-18, -22.5, 30, 6);
    poly(ctx, [[-6.5, -45], [0.5, -45], [7.5, -49.5], [0.5, -49.5]], "#f5c542");
    ctx.strokeStyle = "rgba(160,110,20,.55)"; ctx.lineWidth = 1;
    ctx.strokeRect(-6.5, -45, 7, 45);
    // 蝴蝶结
    var bowY = -51.5 + Math.sin(t * 3 + seed) * 0.5;
    fillEll(ctx, -8.5, bowY, 7.5, 4.2, C.gold, -0.5);
    fillEll(ctx, 8.5, bowY, 7.5, 4.2, C.gold, 0.5);
    ellPath(ctx, -8.5, bowY, 7.5, 4.2, -0.5);
    ctx.strokeStyle = C.goldD; ctx.lineWidth = 1.2; ctx.stroke();
    ellPath(ctx, 8.5, bowY, 7.5, 4.2, 0.5); ctx.stroke();
    fillEll(ctx, -8.5, bowY, 3.6, 1.9, "#f5c542", -0.5);
    fillEll(ctx, 8.5, bowY, 3.6, 1.9, "#f5c542", 0.5);
    circ(ctx, 0, bowY, 3.4, "#f5c542");
    ctx.beginPath(); ctx.arc(0, bowY, 3.4, 0, TAU);
    ctx.strokeStyle = C.goldD; ctx.lineWidth = 1.1; ctx.stroke();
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
    var tw = Math.sin(t * 4 + seed);
    if (tw > 0.55) sparkle(ctx, -13, -30, 5, "#ffe9a8", (tw - 0.55) * 2.2);
  }

  function drawIce(ctx, t, seed) {
    fillEll(ctx, 0, -0.8, 18, 3.4, "rgba(240,248,255,.95)");
    function shard(pts, col, hi) {
      poly(ctx, pts, col, "rgba(70,130,180,.75)", 1.3);
      seg(ctx, pts[0][0] + 2.5, pts[0][1] - 3, hi[0], hi[1], 2.2, "rgba(255,255,255,.85)");
    }
    shard([[-19, 0], [-15, -22], [-9, -30], [-6, 0]], "#a8d8f2", [-11.5, -24]);
    shard([[7, 0], [10, -26], [16, -34], [19, 0]], "#8fc8ec", [13.5, -27]);
    // 主晶柱：三面切面
    poly(ctx, [[-8, 0], [-7, -38], [-1, -55], [3, -38], [4, 0]], "#c4e7fa", "rgba(70,130,180,.8)", 1.4);
    poly(ctx, [[3, -38], [10, -30], [11, 0], [4, 0]], "#7fbde8", "rgba(70,130,180,.8)", 1.4);
    poly(ctx, [[-1, -55], [3, -38], [-7, -38]], "#eaf7ff");
    seg(ctx, -4.6, -6, -3.4, -34, 2.6, "rgba(255,255,255,.9)");
    seg(ctx, 6.8, -8, 6.2, -26, 1.8, "rgba(255,255,255,.55)");
    seg(ctx, -6, -20, 2, -14, 1.2, "rgba(90,160,210,.7)");  // 内裂纹
    seg(ctx, 2, -14, 8, -19, 1.2, "rgba(90,160,210,.7)");
    seg(ctx, -3, -32, 4, -27, 1.1, "rgba(90,160,210,.6)");
    radialGlow(ctx, 0, -26, 24, "rgba(140,220,255,.28)", "rgba(140,220,255,0)");
    var tw = Math.sin(t * 4.4 + seed);
    if (tw > 0.4) sparkle(ctx, -1, -50, 5.5, "#eaf9ff", (tw - 0.4) * 1.7);
    if (tw < -0.55) sparkle(ctx, 13, -30, 4.2, "#eaf9ff", (-tw - 0.55) * 2.2);
  }

  function drawRock(ctx, t, seed) {
    fillEll(ctx, 0, -0.8, 19, 3.4, "rgba(240,248,255,.9)");
    // 主岩体（多边形切面）
    poly(ctx, [
      [-20, 0], [-19.5, -20], [-12, -39], [-2, -51], [9, -48], [18, -32], [20, -12], [19, 0],
    ], "#7d8ca3", "rgba(45,58,78,.8)", 1.4);
    poly(ctx, [[-12, -39], [-2, -51], [4, -36], [-3, -19], [-14, -21]], "#97a8bf");
    poly(ctx, [[9, -48], [18, -32], [20, -12], [10, -17], [4, -36]], "#5f7089");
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
    ctx.strokeStyle = "rgba(150,180,215,.8)"; ctx.lineWidth = 1.1; ctx.stroke();
    fillEll(ctx, -15, -19.5, 5.5, 2, "rgba(246,251,255,.92)");
    // 侧边小石 + 冬青点缀
    poly(ctx, [[13, 0], [15, -8], [21, -9], [22.5, 0]], "#8b9bb3", "rgba(45,58,78,.7)", 1.2);
    fillEll(ctx, 18, -9.4, 4.2, 1.6, "rgba(246,251,255,.95)");
    fillEll(ctx, -16.5, -27, 3.4, 1.9, "#2b8a5e", -0.7);
    fillEll(ctx, -13.8, -29.5, 3.4, 1.9, "#34a06c", 0.5);
    circ(ctx, -15.2, -26.4, 1.7, "#e03a4a");
    circ(ctx, -13.4, -25.2, 1.5, "#e03a4a");
    circ(ctx, -15.7, -27, 0.55, "rgba(255,255,255,.9)");
    var tw = Math.sin(t * 3.8 + seed + 2);
    if (tw > 0.65) sparkle(ctx, 2, -51, 4.6, "#ffffff", (tw - 0.65) * 2.8);
  }

  function drawOwl(ctx, t, seed) {
    // 局部原点=身体中心；判定占 o.y-36..o.y，中心取 o.y-18，翼展 ≤56
    var flap = Math.sin(t * 13 + seed);
    var bobY = Math.sin(t * 6.5 + seed) * 1.6;
    ctx.translate(0, bobY);
    // 双翼（扇动：翼尖上下摆，羽缘扇贝）
    for (var side = -1; side <= 1; side += 2) {
      var tipX = side * 27, tipY = -7 - flap * 9;
      ctx.beginPath();
      ctx.moveTo(side * 8, -8);
      ctx.quadraticCurveTo(side * 19, -14 - flap * 7, tipX, tipY);
      ctx.quadraticCurveTo(side * 23, tipY + 6.5, side * 19, tipY + 6);
      ctx.quadraticCurveTo(side * 20.5, tipY + 11, side * 15, tipY + 10);
      ctx.quadraticCurveTo(side * 15.5, tipY + 14.5, side * 10, 6);
      ctx.quadraticCurveTo(side * 7, 0, side * 8, -8);
      ctx.closePath();
      ctx.fillStyle = side < 0 ? "#7a5a3d" : "#8a6a48"; ctx.fill();
      ctx.strokeStyle = "rgba(66,44,24,.75)"; ctx.lineWidth = 1.3; ctx.lineJoin = "round"; ctx.stroke();
      curve(ctx, [
        [side * 10, -5], [side * 17, -8 - flap * 6], [side * 24.5, tipY + 1.5],
      ], 1.6, "rgba(240,220,190,.55)"); // 羽纹
      curve(ctx, [
        [side * 10.5, 0], [side * 16, -2 - flap * 5], [side * 20, tipY + 7.5],
      ], 1.4, "rgba(240,220,190,.4)");
    }
    // 尾羽
    poly(ctx, [[-5, 12], [5, 12], [7, 19], [2.4, 17.4], [0, 19.6], [-2.4, 17.4], [-7, 19]],
      "#6e5136", "rgba(66,44,24,.7)", 1.1);
    // 身体 + 肚皮羽纹
    fillEll(ctx, 0, 1, 12.6, 15.6, "#96754f");
    ellPath(ctx, 0, 1, 12.6, 15.6);
    ctx.strokeStyle = "rgba(66,44,24,.75)"; ctx.lineWidth = 1.4; ctx.stroke();
    fillEll(ctx, 0, 6.5, 8.4, 9.6, "#f2e3c8");
    for (var fr = 0; fr < 3; fr++) {
      for (var fc = -1; fc <= 1; fc++) {
        ellPath(ctx, fc * 4.6, 2.5 + fr * 4.6, 2.6, 1.9, 0, Math.PI * 0.12, Math.PI * 0.88);
        ctx.strokeStyle = "rgba(150,117,79,.75)"; ctx.lineWidth = 1.3; ctx.stroke();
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
      circ(ctx, e * 5.2, -9.6, 4.5, "#ffffff");
      ctx.beginPath(); ctx.arc(e * 5.2, -9.6, 4.5, 0, TAU);
      ctx.strokeStyle = "rgba(66,44,24,.7)"; ctx.lineWidth = 1.2; ctx.stroke();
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
    fillEll(ctx, 0, 2.1, 9.6, 3.2, C.scarf);
    ellPath(ctx, 0, 2.1, 9.6, 3.2);
    ctx.strokeStyle = C.scarfD; ctx.lineWidth = 1.1; ctx.stroke();
    poly(ctx, [[6.8, 3.4], [11, 4.6], [10, 11.4], [7, 9.6]], C.scarf, C.scarfD, 1);
    seg(ctx, 7.4, 8.4, 10.3, 9.4, 1.7, C.cream);
  }

  function drawBat(ctx, t, seed) {
    var flap = Math.sin(t * 17 + seed);
    ctx.translate(0, Math.sin(t * 8.5 + seed) * 1.8);
    for (var side = -1; side <= 1; side += 2) {
      var tipX = side * 28, tipY = -6 - flap * 10;
      ctx.beginPath();
      ctx.moveTo(side * 6, -6);
      ctx.quadraticCurveTo(side * 17, -13 - flap * 8, tipX, tipY);
      ctx.quadraticCurveTo(side * 22, tipY + 5, side * 19, tipY + 9.5);
      ctx.quadraticCurveTo(side * 15.5, tipY + 5.5, side * 13, tipY + 11);
      ctx.quadraticCurveTo(side * 9.5, tipY + 7, side * 7, 7);
      ctx.quadraticCurveTo(side * 5, 0, side * 6, -6);
      ctx.closePath();
      ctx.fillStyle = side < 0 ? "#4a3d63" : "#574873"; ctx.fill();
      ctx.strokeStyle = "rgba(30,22,48,.8)"; ctx.lineWidth = 1.3; ctx.lineJoin = "round"; ctx.stroke();
      seg(ctx, side * 7, -5, side * 18, -9 - flap * 7, 1.4, "rgba(190,170,230,.5)"); // 翼骨
      seg(ctx, side * 7, -3, side * 14, tipY + 9, 1.2, "rgba(190,170,230,.4)");
    }
    fillEll(ctx, 0, 2, 9.6, 12, "#5d4d7a");
    ellPath(ctx, 0, 2, 9.6, 12);
    ctx.strokeStyle = "rgba(30,22,48,.8)"; ctx.lineWidth = 1.4; ctx.stroke();
    fillEll(ctx, 0, 6.5, 5.8, 7.4, "#8d7cab");
    // 大耳 + 内耳粉
    poly(ctx, [[-7.5, -7], [-10.5, -18.5], [-2.5, -11.5]], "#574873", "rgba(30,22,48,.8)", 1.2);
    poly(ctx, [[7.5, -7], [10.5, -18.5], [2.5, -11.5]], "#574873", "rgba(30,22,48,.8)", 1.2);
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

  function drawSnowball(ctx, o, baseY, t, seed) {
    var cx = num(o.x, 0), cy = baseY - 28, r = 28;
    // 雪雾：身后（右侧）滚动扬起的雪粉，循环胀大淡出
    for (var i = 0; i < 6; i++) {
      var k = (t * 1.9 + i / 6 + seed * 0.13) % 1;
      ctx.save();
      ctx.globalAlpha *= 0.34 * (1 - k);
      circ(ctx, cx + 15 + k * 23, baseY - 5 - k * 15, 4.5 + k * 7.5, "#ffffff");
      ctx.restore();
    }
    for (var j = 0; j < 4; j++) { // 触地雪沫
      var jk = (t * 2.6 + j / 4 + seed * 0.07) % 1;
      ctx.save();
      ctx.globalAlpha *= 0.5 * (1 - jk);
      circ(ctx, cx - 14 - jk * 16, baseY - 2 - jk * 9, 2.4 + jk * 3.4, "#ffffff");
      ctx.restore();
    }
    // 球体
    if (typeof ctx.createRadialGradient === "function") {
      var g = ctx.createRadialGradient(cx - 10, cy - 12, 4, cx, cy, r + 2);
      g.addColorStop(0, "#ffffff"); g.addColorStop(0.62, "#eef6fd"); g.addColorStop(1, "#c3d9ee");
      ctx.fillStyle = g;
    } else ctx.fillStyle = "#f2f8fe";
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.fill();
    ctx.strokeStyle = "#8fb4d4"; ctx.lineWidth = 2; ctx.stroke();
    // 滚动纹理（随 o.spin 转）：雪斑 + 弧纹 + 小石子
    ctx.save();
    ctx.translate(cx, cy);
    ctx.beginPath(); ctx.arc(0, 0, r - 1.5, 0, TAU); ctx.clip();
    ctx.rotate(num(o.spin, 0));
    var spots = [
      [-15, -9, 5.5], [11, -17, 4.6], [17, 11, 6], [-11, 16, 5], [2, 2, 4],
      [-20, 6, 3.6], [20, -6, 3.8], [-3, -21, 3.4], [6, 20, 3.6],
    ];
    for (var s = 0; s < spots.length; s++) {
      fillEll(ctx, spots[s][0], spots[s][1], spots[s][2], spots[s][2] * 0.72,
        s % 2 ? "rgba(170,203,232,.75)" : "rgba(196,222,244,.85)", s * 0.7);
    }
    ellPath(ctx, 0, 0, 19, 19, 0, 0.4, 2.2);
    ctx.strokeStyle = "rgba(140,180,218,.8)"; ctx.lineWidth = 2.6; ctx.lineCap = "round"; ctx.stroke();
    ellPath(ctx, 0, 0, 11.5, 11.5, 0, 3.4, 5.4);
    ctx.strokeStyle = "rgba(140,180,218,.65)"; ctx.lineWidth = 2.2; ctx.stroke();
    circ(ctx, -7, 9, 2.1, "#9db9d4"); circ(ctx, 14, -2, 1.7, "#9db9d4");
    ctx.restore();
    // 固定光源高光（不随滚动转）+ 底部压暗
    fillEll(ctx, cx - 11, cy - 14, 9, 5.4, "rgba(255,255,255,.95)", -0.6);
    ellPath(ctx, cx, cy + 2, r - 3, r - 3, 0, Math.PI * 0.18, Math.PI * 0.82);
    ctx.strokeStyle = "rgba(130,170,210,.55)"; ctx.lineWidth = 5; ctx.lineCap = "round"; ctx.stroke();
    var tw = Math.sin(t * 5 + seed);
    if (tw > 0.6) sparkle(ctx, cx - 16, cy - 18, 5, "#ffffff", (tw - 0.6) * 2.4);
  }

  function drawObstacle(ctx, o, GROUND, t) {
    if (!ctx || !o || o.smashed) return;
    t = num(t, 0);
    var x = num(o.x, 0);
    var groundY = isFinite(Number(GROUND)) ? Number(GROUND) : num(o.y, 0);
    var baseY = isFinite(Number(o.y)) ? Number(o.y) : groundY;
    var emoji = String(o.emoji || "").replace(/\uFE0F/g, "");
    var seed = phaseOf(o, x);
    ctx.save();
    if (o.snowball || emoji === "⚪" || emoji === "❄") {
      groundShadow(ctx, x, groundY + 3.5, 27, 0.3);
      drawSnowball(ctx, o, baseY, t, seed);
    } else if (o.flying || emoji === "🦉" || emoji === "🦇") {
      groundShadow(ctx, x, groundY + 3.5, 20, 0.17);
      ctx.translate(x, baseY - 18);
      if (emoji === "🦇") drawBat(ctx, t, seed); else drawOwl(ctx, t, seed);
    } else {
      groundShadow(ctx, x, groundY + 3.5, 23, 0.3);
      ctx.translate(x, baseY);
      if (emoji === "🎄") drawTree(ctx, t, seed);
      else if (emoji === "⛄" || emoji === "☃") drawSnowman(ctx, t, seed);
      else if (emoji === "🎁") drawGift(ctx, t, seed);
      else if (emoji === "🧊") drawIce(ctx, t, seed);
      else if (emoji === "🪨") drawRock(ctx, t, seed);
      else drawGift(ctx, t, seed); // 未知地面障碍兜底：礼物盒（不裸奔 emoji）
    }
    ctx.restore();
  }

  // =====================================================================
  // 道具：彩色光晕底 + 旋转虚线环 + 矢量小图标 + 浮动闪光
  // （已知道具全矢量绘制，不再一排 emoji；未知道具才退回 emoji 字形）
  // =====================================================================
  var ITEM_STYLE = {
    "🥤": "#ff7a59", "🧲": "#ff5a6e", "🛡": "#5aa9e6", "⚡": "#ffb52e",
    "🛼": "#ff8fb2", "🎅": "#e03a4a", "🎁": "#e85560", "🪙": "#f5c542",
    "❤": "#ff5a6e", "⭐": "#ffd94d", "🍬": "#ff8fb2",
  };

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
      for (var w = 0; w < 3; w++) {
        var wx = -6.4 + w * 7, wy = 8.6;
        circ(ctx, wx, wy, 3.1, "#ffffff");
        ctx.beginPath(); ctx.arc(wx, wy, 3.1, 0, TAU);
        ctx.strokeStyle = C.blueD; ctx.lineWidth = 1.3; ctx.stroke();
        var a = t * 14 + seed + w * 1.3;
        seg(ctx, wx - Math.cos(a) * 2.3, wy - Math.sin(a) * 2.3,
          wx + Math.cos(a) * 2.3, wy + Math.sin(a) * 2.3, 1.2, C.blue);
        circ(ctx, wx, wy, 0.9, C.goldD);
      }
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
      circ(ctx, 0, 0, 8.6, "#ff6b9d");
      ctx.beginPath(); ctx.arc(0, 0, 8.6, 0, TAU);
      ctx.strokeStyle = "rgba(150,45,80,.65)"; ctx.lineWidth = 1.3; ctx.stroke();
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

  function drawItem(ctx, it, t) {
    if (!ctx || !it || it.got) return;
    t = num(t, 0);
    var x = num(it.x, 0), y = num(it.y, 0);
    var emoji = String(it.emoji || "").replace(/\uFE0F/g, "");
    var seed = phaseOf(it, x);
    var col = ITEM_STYLE[emoji] || "#ffd94d";
    var floatY = Math.sin(t * 3.1 + seed) * 3.2;
    var pulse = 0.5 + 0.5 * Math.sin(t * 4.2 + seed);
    ctx.save();
    ctx.translate(x, y + floatY);
    // 外层彩色光晕（呼吸）
    radialGlow(ctx, 0, 0, 27 + pulse * 4, hexA(col, 0.42), hexA(col, 0));
    // 旋转虚线环
    if (typeof ctx.setLineDash === "function") {
      ctx.setLineDash([7, 6]);
      ctx.lineDashOffset = -t * 22 - seed * 8;
      ctx.beginPath(); ctx.arc(0, 0, 19.5, 0, TAU);
      ctx.strokeStyle = hexA(col, 0.9); ctx.lineWidth = 2.2; ctx.stroke();
      ctx.setLineDash([]);
    } else {
      ctx.beginPath(); ctx.arc(0, 0, 19.5, 0, TAU);
      ctx.strokeStyle = hexA(col, 0.9); ctx.lineWidth = 2.2; ctx.stroke();
    }
    // 内盘：半透明白底衬图标，夜/黎明底色都读得清
    circ(ctx, 0, 0, 16.2, "rgba(255,252,246,.88)");
    ctx.beginPath(); ctx.arc(0, 0, 16.2, 0, TAU);
    ctx.strokeStyle = hexA(col, 0.95); ctx.lineWidth = 2.4; ctx.stroke();
    ellPath(ctx, 0, -1, 14.6, 14.6, 0, Math.PI * 1.12, Math.PI * 1.62);
    ctx.strokeStyle = "rgba(255,255,255,.95)"; ctx.lineWidth = 2.6; ctx.lineCap = "round"; ctx.stroke();
    // 图标（轻微摇摆）
    ctx.save();
    ctx.rotate(Math.sin(t * 2.6 + seed) * 0.07);
    var iconScale = emoji === "🧲" || emoji === "🎅" ? 0.92 : 1;
    ctx.scale(iconScale, iconScale);
    drawItemIcon(ctx, emoji, t, seed);
    ctx.restore();
    // 环绕闪光
    for (var i = 0; i < 3; i++) {
      var a = t * 2.2 + seed + i * TAU / 3;
      var tw = 0.5 + 0.5 * Math.sin(t * 5.6 + seed + i * 2.1);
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
  function drawCoin(ctx, c, t) {
    if (!ctx || !c || c.got) return;
    t = num(t, 0);
    var x = num(c.x, 0), y = num(c.y, 0);
    var seed = phaseOf(c, x);
    var spin = Math.cos(t * 5.2 + seed);            // -1..1 翻面
    var face = Math.abs(spin);                      // 1=正对玩家
    var rx = 2.6 + 9.4 * face, ry = 12;
    var bobY = Math.sin(t * 3.4 + seed) * 1.6;
    ctx.save();
    ctx.translate(x, y + bobY);
    // 柔光底
    radialGlow(ctx, 0, 0, 17, "rgba(255,217,77,.34)", "rgba(255,217,77,0)");
    // 币身（横向渐变随翻面压缩）
    if (typeof ctx.createLinearGradient === "function") {
      var g = ctx.createLinearGradient(-rx, -ry, rx, ry);
      g.addColorStop(0, "#ffe98a"); g.addColorStop(0.45, "#ffd94d");
      g.addColorStop(0.78, "#f5b82e"); g.addColorStop(1, "#e09a1e");
      ctx.fillStyle = g;
    } else ctx.fillStyle = "#ffd94d";
    ellPath(ctx, 0, 0, rx, ry);
    ctx.fill();
    ctx.strokeStyle = "#b87a10"; ctx.lineWidth = 1.7; ctx.stroke();
    // 内圈压纹
    ellPath(ctx, 0, 0, Math.max(1.4, rx - 2.7), ry - 2.7);
    ctx.strokeStyle = "rgba(184,122,16,.8)"; ctx.lineWidth = 1.4; ctx.stroke();
    ellPath(ctx, 0, 0, Math.max(1.1, rx - 3.6), ry - 3.6);
    ctx.strokeStyle = "rgba(255,243,184,.85)"; ctx.lineWidth = 1; ctx.stroke();
    // 星面（正对时显形，侧面时压扁淡出）
    if (face > 0.24) {
      ctx.save();
      ctx.globalAlpha *= clamp((face - 0.24) / 0.5, 0, 1);
      ctx.scale(Math.max(0.22, face), 1);
      starPath(ctx, 0, 0.4, 6.4, 2.8, -Math.PI / 2);
      ctx.fillStyle = "#e8a91c"; ctx.fill();
      ctx.strokeStyle = "rgba(150,95,10,.75)"; ctx.lineWidth = 1; ctx.lineJoin = "round"; ctx.stroke();
      circ(ctx, 0, 0.4, 1.5, "#fff3b8");
      ctx.restore();
    } else { // 侧面高光竖线，读出厚度
      seg(ctx, 0, -ry + 2.5, 0, ry - 2.5, 2, "rgba(255,243,184,.9)");
    }
    // 左上高光弧
    ellPath(ctx, 0, 0, Math.max(1.6, rx - 1.3), ry - 1.3, 0, Math.PI * 1.08, Math.PI * 1.58);
    ctx.strokeStyle = "rgba(255,255,255,.95)"; ctx.lineWidth = 2.2; ctx.lineCap = "round"; ctx.stroke();
    // 周期星芒（每枚金币相位错开）
    var tw = Math.sin(t * 3.1 + seed * 2.7);
    if (tw > 0.62) {
      sparkle(ctx, rx * 0.72, -ry * 0.78, 3 + (tw - 0.62) * 9, "#fff6c8", (tw - 0.62) * 2.6);
    }
    ctx.restore();
  }

  global.ArisuSprites = {
    drawPlayer: drawPlayer,
    drawObstacle: drawObstacle,
    drawItem: drawItem,
    drawCoin: drawCoin,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = global.ArisuSprites;
})(typeof window !== "undefined" ? window : globalThis);
