"use strict";
// effects.js — 光影氛围 + 粒子模块：三层雪花景深、脚下雪尘、拾取/击碎粒子、
// 爆发速度线、里程碑烟花、暗角 + 顶部光晕、阶段色调、地面反光。纯 Canvas，无素材。
//
// 集成方法（主爱丽丝集成时改三处）：
// 1. index.html 在 app.js 之前加一行：<script src="effects.js"></script>
// 2. app.js 的 update(dt) 里（或主循环每帧）调用：
//      if (window.ArisuEffects) ArisuEffects.update(dt, {
//        running: running && !paused, speed: curSpeedNow,
//        reducedMotion: REDUCED_MOTION, playerX: player.x, playerY: player.y });
//    （dt 用秒；固定步长子步进里调用也可以，内部全按 dt 积分。）
// 3. app.js 的 drawInner() 里，地面/远山画完、玩家与障碍之前插：
//      if (window.ArisuEffects) ArisuEffects.draw(ctx, W, H, GROUND, performance.now() / 1000);
//    全部实体画完、HUD 文字之前插：
//      if (window.ArisuEffects) ArisuEffects.drawOverlay(ctx, W, H, performance.now() / 1000, themeStage(dist));
//    draw 画远/中层雪 + 雪尘 + 粒子 + 地面反光（在实体之后）；
//    drawOverlay 画近层大雪花 + 速度线 + 色调/光晕/暗角（压在实体之上、HUD 之下）。
//
// 事件粒子（随处可调，坐标为画布逻辑坐标）：
//   ArisuEffects.burst(x, y, color, n)  拾取/击碎：burst(c.x, c.y, "#ffd75e", 14)
//                                       里程碑烟花：burst(x, y - 120, ["#ffd75e","#ff8fb2","#8fe3ff"], 70)
//                                       n >= 40 自动切烟花模式（放射、长寿命、闪烁、子火花）；
//                                       color 可传单个 CSS 颜色或颜色数组（随机取），可省略。
//   ArisuEffects.trail(x, y, color)     爆发/轮滑时每帧在玩家身后调用，内部限流；color 可省略。
//   ArisuEffects.reset()                开新局时调用：清粒子/速度线/速度基线（雪花保留，不跳变）。
//
// stage 入参：themeStage(dist) 的「黄昏|夜晚|极光|黎明」，也认 "dusk|night|aurora|dawn"，
//   或直接传距离数字（按 theme.js 同阈值 800/1400/3300 分段）；认不出按黄昏处理。
//   色调在阶段间平滑过渡，不会啪地跳色。
//
// 速度线判定：内部维护速度慢速基线（EMA），当前速度高出基线 15% 以上才出线——
//   爆发 1.55× / 轮滑 1.35× 会触发，正常加速到 720 不会常驻速度线。
// 粒子池上限 420、速度线 64，满了覆盖最旧的，不泄漏；reducedMotion 时雪花/粒子减量、
//   关速度线、光晕不呼吸。所有入参做有限性清洗，NaN/垃圾值不抛错、不产生 NaN 绘制。
(function (global) {
  // ---- 常量 ----
  var POOL_CAP = 420;      // 粒子池上限（雪尘/火花/烟花/拖尾/光环共用）
  var LINE_CAP = 64;       // 速度线上限
  var FIREWORK_N = 40;     // burst 的 n 达到此数切烟花模式
  var DEFAULT_COLORS = ["#ffd75e", "#fff3c4", "#ffffff"];

  // 三层雪：远小慢淡 / 中 / 近大快亮；par = 奔跑时左移视差系数（相对 speed）
  var LAYERS = [
    { n: 72, rMin: 0.7, rMax: 1.5, fallMin: 16, fallMax: 32, par: 0.015, alpha: 0.38, crystal: 0 },
    { n: 46, rMin: 1.5, rMax: 2.7, fallMin: 32, fallMax: 56, par: 0.05, alpha: 0.55, crystal: 2.2 },
    { n: 24, rMin: 3.0, rMax: 5.6, fallMin: 58, fallMax: 104, par: 0.13, alpha: 0.82, crystal: 0.1 },
  ];

  // 阶段色调 [r,g,b,alpha]：黄昏暖 / 夜晚冷 / 极光绿 / 黎明粉，低 alpha 只做氛围
  var TINTS = {
    "黄昏": [255, 138, 60, 0.10], dusk: [255, 138, 60, 0.10],
    "夜晚": [46, 84, 190, 0.11], night: [46, 84, 190, 0.11],
    "极光": [52, 255, 168, 0.07], aurora: [52, 255, 168, 0.07],
    "黎明": [255, 148, 182, 0.10], dawn: [255, 148, 182, 0.10],
  };

  // ---- 工具 ----
  function finiteOr(v, fallback) {
    var n = Number(v);
    return isFinite(n) ? n : fallback;
  }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function rand(lo, hi) { return lo + Math.random() * (hi - lo); }
  function pickColor(color) {
    if (Array.isArray(color) && color.length) {
      var c = color[Math.floor(Math.random() * color.length)];
      return typeof c === "string" && c ? c : DEFAULT_COLORS[0];
    }
    return typeof color === "string" && color ? color : null; // null = 用默认调色
  }

  // ---- 状态 ----
  var view = { W: 900, H: 360, GROUND: 259 }; // draw 前的默认视口，draw 时同步真实值
  var time = 0;                 // 内部时钟（秒），update 推进
  var reduced = false;          // 最近一次 update 的 reducedMotion（burst/trail 也据此减量）
  var playerX = null, playerY = null;
  var scrollX = 0;              // 累计滚动像素，地面反光闪点用
  var speedBase = null;         // 速度慢速基线（EMA），判爆发用
  var lineIntensity = 0;        // 当前速度线强度 0..1
  var dustAcc = 0, lineAcc = 0, lastTrailAt = -1;
  var tintCur = null, lastOverlayT = null; // 色调平滑过渡
  var vignetteCache = { ctx: null, W: 0, H: 0, grad: null };

  // 雪花：按层预生成满额，绘制/更新时按 reducedMotion 与画布宽度截取前若干
  var flakes = [];
  (function initSnow() {
    for (var li = 0; li < LAYERS.length; li++) {
      var L = LAYERS[li];
      for (var i = 0; i < L.n; i++) {
        flakes.push({
          layer: li,
          x: Math.random() * view.W, y: Math.random() * view.H,
          r: rand(L.rMin, L.rMax), vy: rand(L.fallMin, L.fallMax),
          phase: rand(0, Math.PI * 2), swayAmp: rand(6, 20), swayFreq: rand(0.5, 1.4),
          rot: rand(0, Math.PI * 2), rotV: rand(-0.9, 0.9),
        });
      }
    }
  })();
  function activeFlakes(layerIdx) {
    var scale = clamp(view.W / 900, 0.6, 1.15) * (reduced ? 0.35 : 1);
    return Math.max(4, Math.round(LAYERS[layerIdx].n * scale));
  }

  // 粒子池：预分配结构体，alive 标记；spawn 从游标找空位，满池覆盖游标处（最旧一带）
  var pool = [];
  for (var pi = 0; pi < POOL_CAP; pi++) {
    pool.push({ alive: false, kind: "", x: 0, y: 0, vx: 0, vy: 0, r: 2, grow: 0,
      age: 0, life: 1, color: "#fff", alpha: 1, grav: 0, drag: 0, twinkle: false, seed: 0, gen: 0 });
  }
  var poolCursor = 0;
  function spawn(kind, x, y, vx, vy, r, life, color, alpha, grav, drag, grow, twinkle, gen) {
    var slot = null;
    for (var i = 0; i < POOL_CAP; i++) {
      var idx = (poolCursor + i) % POOL_CAP;
      if (!pool[idx].alive) { slot = pool[idx]; poolCursor = (idx + 1) % POOL_CAP; break; }
    }
    if (!slot) { slot = pool[poolCursor]; poolCursor = (poolCursor + 1) % POOL_CAP; }
    slot.alive = true; slot.kind = kind; slot.x = x; slot.y = y; slot.vx = vx; slot.vy = vy;
    slot.r = r; slot.grow = grow || 0; slot.age = 0; slot.life = Math.max(0.05, life);
    slot.color = color; slot.alpha = alpha; slot.grav = grav || 0; slot.drag = drag || 0;
    slot.twinkle = !!twinkle; slot.seed = Math.random(); slot.gen = gen || 0;
    return slot;
  }

  // 速度线池（同理预分配）
  var lines = [];
  for (var li2 = 0; li2 < LINE_CAP; li2++) {
    lines.push({ alive: false, x: 0, y: 0, len: 80, vx: -1000, alpha: 0.4, w: 1.5 });
  }

  // ---- update ----
  function update(dtRaw, opts) {
    var dt = clamp(finiteOr(dtRaw, 0), 0, 0.05); // 卡顿/切后台不跳步
    opts = opts && typeof opts === "object" ? opts : {};
    var running = !!opts.running;
    var speed = clamp(finiteOr(opts.speed, 0), 0, 2000);
    reduced = !!opts.reducedMotion;
    if (opts.playerX !== undefined) playerX = isFinite(Number(opts.playerX)) ? Number(opts.playerX) : null;
    if (opts.playerY !== undefined) playerY = isFinite(Number(opts.playerY)) ? Number(opts.playerY) : null;
    if (dt <= 0) return;
    time += dt;
    if (running) scrollX += speed * dt;

    // 雪花飘移：下落 + 正弦摆动 + 奔跑视差左移 + 旋转；出界回绕
    var fallScale = reduced ? 0.55 : 1;
    var rotScale = reduced ? 0.2 : 1;
    var counts = [activeFlakes(0), activeFlakes(1), activeFlakes(2)];
    var seen = [0, 0, 0];
    for (var i = 0; i < flakes.length; i++) {
      var f = flakes[i];
      if (seen[f.layer]++ >= counts[f.layer]) continue;
      var L = LAYERS[f.layer];
      f.y += f.vy * fallScale * dt;
      f.x += (Math.sin(time * f.swayFreq + f.phase) * f.swayAmp - 6 -
        (running ? speed * L.par : 0)) * dt;
      f.rot += f.rotV * rotScale * dt;
      if (f.y > view.H + 10) { f.y = -10; f.x = Math.random() * view.W; }
      if (f.x < -12) f.x += view.W + 24;
      else if (f.x > view.W + 12) f.x -= view.W + 24;
    }

    // 脚下雪尘：贴地奔跑时按速度产出，向后上方扬起、膨胀淡出
    if (running && playerX !== null && playerY !== null && playerY >= view.GROUND - 2) {
      dustAcc += dt * (speed / 26) * (reduced ? 0.45 : 1);
      while (dustAcc >= 1) {
        dustAcc -= 1;
        spawn("dust",
          playerX + rand(-14, 2), view.GROUND - rand(0, 4),
          -speed * rand(0.22, 0.42) + rand(-24, 10), rand(-46, -8),
          rand(2.2, 4.2), rand(0.45, 0.85),
          Math.random() < 0.7 ? "#eef5fc" : "#d7e7f5", rand(0.3, 0.55),
          -30, 2.6, rand(5, 10), false, 0);
      }
    } else dustAcc = 0;

    // 爆发速度线：速度高出慢速基线才触发（见文件头说明）
    if (running && speed > 0) {
      if (speedBase === null) speedBase = Math.min(speed, 400);
      var tau = speed > speedBase ? 6 : 2.5; // 基线升得慢、降得快：爆发期不被追上，正常加速(4.2/s)不误触
      speedBase += (speed - speedBase) * (1 - Math.exp(-dt / tau));
      var ratio = speed / Math.max(1, speedBase);
      lineIntensity = reduced ? 0 :
        clamp((ratio - 1.15) / 0.35, 0, 1) * clamp((speed - 400) / 120, 0, 1);
    } else {
      speedBase = null;
      lineIntensity = Math.max(0, lineIntensity - dt * 3);
    }
    if (lineIntensity > 0.02) {
      lineAcc += dt * 46 * lineIntensity;
      while (lineAcc >= 1) {
        lineAcc -= 1;
        for (var j = 0; j < LINE_CAP; j++) {
          if (!lines[j].alive) {
            var ln = lines[j];
            ln.alive = true;
            ln.x = view.W + rand(0, 120);
            ln.y = rand(14, view.GROUND - 10);
            ln.len = rand(56, 190) * (0.6 + lineIntensity * 0.7);
            ln.vx = -(760 + speed * 0.9 + rand(0, 320));
            ln.alpha = rand(0.16, 0.42) * lineIntensity;
            ln.w = rand(1, 2.4);
            break;
          }
        }
      }
    } else lineAcc = 0;
    for (var k = 0; k < LINE_CAP; k++) {
      if (!lines[k].alive) continue;
      lines[k].x += lines[k].vx * dt;
      if (lines[k].x + lines[k].len < -20) lines[k].alive = false;
    }

    // 粒子积分
    for (var m = 0; m < POOL_CAP; m++) {
      var p = pool[m];
      if (!p.alive) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.alive = false;
        // 烟花子火花：初代火花熄灭时小概率再炸两颗（gen 限一代，池上限兜底）
        if (p.kind === "firework" && p.gen === 0 && Math.random() < 0.22) {
          for (var c = 0; c < 2; c++) {
            var a = rand(0, Math.PI * 2), s = rand(30, 110);
            spawn("firework", p.x, p.y, Math.cos(a) * s, Math.sin(a) * s - 30,
              rand(1.1, 1.9), rand(0.4, 0.8), p.color, 0.9, 300, 1.1, 0, true, 1);
          }
        }
        continue;
      }
      if (p.drag) {
        var d = Math.exp(-p.drag * dt);
        p.vx *= d; p.vy *= d;
      }
      p.vy += p.grav * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.grow) p.r = Math.max(0.4, p.r + p.grow * dt);
    }
  }

  // ---- burst / trail ----
  function burst(xRaw, yRaw, color, nRaw) {
    var x = finiteOr(xRaw, view.W / 2), y = finiteOr(yRaw, view.H / 2);
    var want = clamp(Math.round(finiteOr(nRaw, 16)), 1, 140);
    var firework = want >= FIREWORK_N;
    var n = reduced ? Math.max(4, Math.ceil(want * 0.45)) : want;
    var fixed = pickColor(color);
    for (var i = 0; i < n; i++) {
      var a = rand(0, Math.PI * 2);
      // 速度分布偏向外圈，烟花壳层感更明显；拾取火花更收拢
      var s = firework ? rand(120, 430) * (0.55 + 0.45 * Math.random())
                       : rand(50, 300) * (0.4 + 0.6 * Math.random());
      spawn(firework ? "firework" : "spark", x, y,
        Math.cos(a) * s, Math.sin(a) * s - (firework ? 36 : 60),
        firework ? rand(1.8, 3.6) : rand(1.4, 3.0),
        firework ? rand(1.0, 1.9) : rand(0.45, 0.95),
        (Array.isArray(color) ? pickColor(color) : fixed) ||
          DEFAULT_COLORS[Math.floor(Math.random() * DEFAULT_COLORS.length)],
        rand(0.75, 1), firework ? 300 : 430, firework ? 0.85 : 1.6,
        0, firework, 0);
    }
    // 扩散光环一枚（烟花两枚、错开半径）
    var ringColor = fixed || "#ffd75e";
    spawn("ring", x, y, 0, 0, firework ? 10 : 6, firework ? 0.65 : 0.42,
      ringColor, firework ? 0.6 : 0.5, 0, 0, firework ? 330 : 210, false, 0);
    if (firework) {
      spawn("ring", x, y, 0, 0, 4, 0.9, "#ffffff", 0.4, 0, 0, 230, false, 0);
    }
  }

  function trail(xRaw, yRaw, color) {
    if (time - lastTrailAt < 1 / 70) return; // 每帧调用也只产出 ~70 次/秒
    lastTrailAt = time;
    var x = finiteOr(xRaw, view.W / 2), y = finiteOr(yRaw, view.H / 2);
    var fixed = pickColor(color) || "#bfe6ff";
    var n = reduced ? 1 : 2;
    for (var i = 0; i < n; i++) {
      spawn("trail", x + rand(-4, 4), y + rand(-8, 8),
        rand(-78, -30), rand(-14, 22),
        rand(3.0, 5.6), rand(0.38, 0.62),
        fixed, rand(0.32, 0.52), -46, 1.8, rand(-7, -4), false, 0);
    }
  }

  function reset() {
    for (var i = 0; i < POOL_CAP; i++) pool[i].alive = false;
    for (var j = 0; j < LINE_CAP; j++) lines[j].alive = false;
    dustAcc = 0; lineAcc = 0; lastTrailAt = -1;
    speedBase = null; lineIntensity = 0; scrollX = 0;
    tintCur = null; lastOverlayT = null;
  }

  // ---- 绘制 ----
  function syncView(W, H, GROUND) {
    var w = finiteOr(W, 0), h = finiteOr(H, 0), g = finiteOr(GROUND, 0);
    if (w <= 0 || h <= 0) return false;
    if (Math.abs(w - view.W) > 1) { // 横竖屏切换：雪花横坐标等比缩放，不挤成一团
      var k = w / view.W;
      for (var i = 0; i < flakes.length; i++) flakes[i].x *= k;
    }
    view.W = w; view.H = h;
    view.GROUND = g > 0 && g < h ? g : h * 0.72;
    return true;
  }

  function drawFlake(ctx, f) {
    var L = LAYERS[f.layer];
    if (f.r >= L.crystal && L.crystal > 0) {
      // 六角雪晶：三条交叉臂随 rot 旋转，中心一点
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.rotate(f.rot);
      ctx.strokeStyle = "rgba(255,255,255," + L.alpha + ")";
      ctx.lineWidth = Math.max(1, f.r * 0.34);
      ctx.lineCap = "round";
      ctx.beginPath();
      for (var a = 0; a < 3; a++) {
        var ang = a * Math.PI / 3;
        var dx = Math.cos(ang) * f.r * 1.7, dy = Math.sin(ang) * f.r * 1.7;
        ctx.moveTo(-dx, -dy);
        ctx.lineTo(dx, dy);
      }
      ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255," + Math.min(1, L.alpha + 0.15) + ")";
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(0.8, f.r * 0.42), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else {
      ctx.fillStyle = "rgba(255,255,255," + L.alpha + ")";
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  function drawSnowLayer(ctx, layerIdx) {
    var limit = activeFlakes(layerIdx), seen = 0;
    for (var i = 0; i < flakes.length && seen < limit; i++) {
      if (flakes[i].layer !== layerIdx) continue;
      seen++;
      drawFlake(ctx, flakes[i]);
    }
  }

  function drawGroundReflection(ctx, W, H, GROUND, t) {
    // 雪面整体光泽带（贴地最亮、向下消散）
    var sheen = ctx.createLinearGradient(0, GROUND, 0, H);
    sheen.addColorStop(0, "rgba(255,255,255,0.13)");
    sheen.addColorStop(0.45, "rgba(255,255,255,0.04)");
    sheen.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = sheen;
    ctx.fillRect(0, GROUND, W, H - GROUND);
    // 玩家光环在雪面上的倒影光斑（脚下偏下、压扁的径向光）
    if (playerX !== null) {
      ctx.save();
      ctx.translate(playerX, GROUND + 15);
      ctx.scale(1, 0.26);
      var blob = ctx.createRadialGradient(0, 0, 2, 0, 0, 52);
      blob.addColorStop(0, "rgba(190,255,205,0.22)");
      blob.addColorStop(0.6, "rgba(170,230,255,0.10)");
      blob.addColorStop(1, "rgba(170,230,255,0)");
      ctx.fillStyle = blob;
      ctx.beginPath();
      ctx.arc(0, 0, 52, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    // 滚动闪点：雪面结晶反光，随奔跑左移、各自明灭
    var groundH = Math.max(12, H - GROUND - 12);
    ctx.fillStyle = "#ffffff";
    for (var i = 0; i < 26; i++) {
      var gx = ((i * 173.3 - scrollX * 0.9) % (W + 40) + W + 40) % (W + 40) - 20;
      var gy = GROUND + 7 + ((i * 37.7) % groundH);
      var tw = 0.5 + 0.5 * Math.sin(t * 2.3 + i * 1.71);
      ctx.globalAlpha = (0.04 + 0.11 * tw) * (reduced ? 0.5 : 1);
      ctx.fillRect(gx, gy, 9 + (i % 4) * 4, 1.6);
    }
    ctx.globalAlpha = 1;
  }

  function drawParticles(ctx) {
    // 先雪尘/拖尾（软），后火花/烟花/光环（亮）
    var pass, i, p, prog, a;
    for (pass = 0; pass < 2; pass++) {
      for (i = 0; i < POOL_CAP; i++) {
        p = pool[i];
        if (!p.alive) continue;
        var soft = p.kind === "dust" || p.kind === "trail";
        if ((pass === 0) !== soft) continue;
        prog = clamp(p.age / p.life, 0, 1);
        if (p.kind === "ring") {
          ctx.globalAlpha = p.alpha * (1 - prog);
          ctx.strokeStyle = p.color;
          ctx.lineWidth = 0.6 + 2.4 * (1 - prog);
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.stroke();
          continue;
        }
        a = soft ? p.alpha * Math.sin(Math.PI * prog)
                 : p.alpha * (1 - prog * prog);
        if (p.twinkle && prog > 0.45) {
          a *= 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(time * 26 + p.seed * 44));
        }
        if (a <= 0.01) continue;
        ctx.globalAlpha = clamp(a, 0, 1);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(0.4, p.r), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  function draw(ctx, W, H, GROUND, tRaw) {
    if (!ctx || !syncView(W, H, GROUND)) return;
    var t = finiteOr(tRaw, time);
    ctx.save();
    drawGroundReflection(ctx, view.W, view.H, view.GROUND, t);
    drawSnowLayer(ctx, 0); // 远层
    drawSnowLayer(ctx, 1); // 中层
    drawParticles(ctx);
    ctx.restore();
  }

  function tintFor(stage) {
    if (typeof stage === "number" && isFinite(stage)) {
      if (stage < 800) return TINTS["黄昏"];
      if (stage < 1400) return TINTS["夜晚"];
      if (stage < 3300) return TINTS["极光"];
      return TINTS["黎明"];
    }
    return TINTS[stage] || TINTS["黄昏"];
  }

  function drawOverlay(ctx, W, H, tRaw, stage) {
    if (!ctx || !syncView(W, H, view.GROUND)) return;
    var t = finiteOr(tRaw, time);
    var w = view.W, h = view.H;
    ctx.save();

    // 阶段色调（平滑过渡）+ 顶部光晕（同色系、呼吸微光）
    var target = tintFor(stage);
    if (!tintCur) tintCur = target.slice();
    var dtT = lastOverlayT === null ? 0 : clamp(t - lastOverlayT, 0, 0.1);
    lastOverlayT = t;
    if (dtT > 0) {
      var k = 1 - Math.exp(-dtT * 2.2);
      for (var i = 0; i < 4; i++) tintCur[i] += (target[i] - tintCur[i]) * k;
    }
    var rgb = Math.round(tintCur[0]) + "," + Math.round(tintCur[1]) + "," + Math.round(tintCur[2]);
    ctx.fillStyle = "rgba(" + rgb + "," + tintCur[3].toFixed(3) + ")";
    ctx.fillRect(0, 0, w, h);

    var glowA = 0.15 + (reduced ? 0 : 0.035 * Math.sin(t * 0.8));
    var glow = ctx.createRadialGradient(w / 2, -h * 0.28, 10, w / 2, -h * 0.28, h * 1.15);
    glow.addColorStop(0, "rgba(" + rgb + "," + glowA.toFixed(3) + ")");
    glow.addColorStop(1, "rgba(" + rgb + ",0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    // 爆发速度线
    ctx.lineCap = "round";
    for (var j = 0; j < LINE_CAP; j++) {
      var ln = lines[j];
      if (!ln.alive) continue;
      ctx.globalAlpha = clamp(ln.alpha, 0, 1);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = ln.w;
      ctx.beginPath();
      ctx.moveTo(ln.x, ln.y);
      ctx.lineTo(ln.x + ln.len, ln.y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    drawSnowLayer(ctx, 2); // 近层大雪花压在实体之上，景深三明治

    // 暗角（渐变按尺寸缓存，尺寸不变不重建）
    if (vignetteCache.ctx !== ctx || vignetteCache.W !== w || vignetteCache.H !== h) {
      var vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.42,
        w / 2, h / 2, Math.max(w, h) * 0.74);
      vg.addColorStop(0, "rgba(4,8,20,0)");
      vg.addColorStop(0.72, "rgba(4,8,20,0.14)");
      vg.addColorStop(1, "rgba(4,8,20,0.42)");
      vignetteCache = { ctx: ctx, W: w, H: h, grad: vg };
    }
    ctx.fillStyle = vignetteCache.grad;
    ctx.fillRect(0, 0, w, h);

    ctx.restore();
  }

  var api = {
    update: update,
    draw: draw,
    drawOverlay: drawOverlay,
    burst: burst,
    trail: trail,
    reset: reset,
  };
  global.ArisuEffects = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api; // node 自测用
})(typeof window !== "undefined" ? window : globalThis);
