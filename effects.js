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
//    draw 画地面反光 + 远/中层雪 + 雪尘/粒子，整体在实体之前（雪尘在脚后、
//    拾取火花在被拾物原位，都不遮挡判定边缘）；
//    drawOverlay 画近层大雪花 + 速度线 + 色调/光晕/暗角（压在实体之上、HUD 之下，
//    近层雪 alpha 已压到 0.62、暗角中心右偏，障碍入场侧右缘不压暗）。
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
// 粒子池上限 420、速度线 64，不泄漏；雪尘+拖尾有子上限 160，满池时重要粒子
//   （火花/烟花/光环）优先覆盖雪尘/拖尾，雪尘/拖尾永不覆盖重要粒子（宁可不生成）。
// 质量档：默认 auto——帧时 EMA 驱动，持续掉帧（EMA>20.5ms 约 30 帧）自动降档、
//   长时间流畅（EMA<17.8ms 约 900 帧/15s）自动升档，变动后冷却 180 帧，
//   档位 2 高 / 1 中 / 0 低，依次减雪花量、雪晶改圆点、关地面闪点/光晕/色调、
//   降雪尘产出。帧时单源（R7-7）：update 的 opts.frameMs 显式喂入时 draw 的
//   t 间隔不再重复喂（旧版双喂让 streak/冷却推进翻倍、15 帧就降档）；
//   不喂 frameMs 时才用 draw 间隔，显式喂入停摆 1s 后 draw 自动接管。
//   档位切换时色调/光晕/地面反光/雪量 0.5s 交叉淡化，不跳色不突变雪量。
//   也可手动锁定：ArisuEffects.setQuality(0|1|2|"low"|"medium"|"high")，
//   setQuality("auto") 恢复自动，getQuality() 读当前档；update 的
//   opts.quality 同义。reducedMotion 与质量档叠加生效。
// reducedMotion 时雪花/粒子减量、关速度线、光晕不呼吸、地面闪点与烟花
//   闪烁改恒定 alpha（不留冻结相位/频闪，R7-8）。
// 所有入参做有限性清洗，NaN/垃圾值不抛错、不产生 NaN 绘制。
(function (global) {
  // ---- 常量 ----
  var POOL_CAP = 420;      // 粒子池上限（雪尘/火花/烟花/拖尾/光环共用）
  var SOFT_CAP = 160;      // 雪尘+拖尾子上限：给火花/烟花/光环留位，饱和不误伤
  var LINE_CAP = 64;       // 速度线上限
  var FIREWORK_N = 40;     // burst 的 n 达到此数切烟花模式
  var DEFAULT_COLORS = ["#ffd75e", "#fff3c4", "#ffffff"];
  // 质量档 0 低 / 1 中 / 2 高：雪花量系数、地面闪点数、雪尘产出系数、速度线产出系数
  var Q_SNOW = [0.35, 0.65, 1], Q_SPARKLE = [0, 13, 26];
  var Q_DUST = [0.3, 0.6, 1], Q_LINE = [0.4, 0.7, 1];

  // 三层雪：远小慢淡 / 中 / 近大快亮；par = 奔跑时左移视差系数（相对 speed）
  // lw = 雪晶批处理时的整层统一线宽（逐朵线宽会打断单路径合并，肉眼无差）
  // 近层 alpha 0.62（原 0.82）：压在实体之上不遮障碍判定边缘
  var LAYERS = [
    { n: 72, rMin: 0.7, rMax: 1.5, fallMin: 16, fallMax: 32, par: 0.015, alpha: 0.38, crystal: 0, lw: 1 },
    { n: 46, rMin: 1.5, rMax: 2.7, fallMin: 32, fallMax: 56, par: 0.05, alpha: 0.55, crystal: 2.2, lw: 1 },
    { n: 24, rMin: 3.0, rMax: 5.6, fallMin: 58, fallMax: 104, par: 0.13, alpha: 0.62, crystal: 0.1, lw: 1.5 },
  ];

  // 阶段色调 [r,g,b,alpha]：黄昏暖 / 夜晚冷 / 极光绿 / 黎明粉。
  // scenery 调色板已按阶段染色，这里只是二次氛围、alpha 压到原来约一半去重；
  // 质量档 0 时整层跳过（省一层全屏填充）。
  var TINTS = {
    "黄昏": [255, 138, 60, 0.045], dusk: [255, 138, 60, 0.045],
    "夜晚": [46, 84, 190, 0.05], night: [46, 84, 190, 0.05],
    "极光": [52, 255, 168, 0.032], aurora: [52, 255, 168, 0.032],
    "黎明": [255, 148, 182, 0.045], dawn: [255, 148, 182, 0.045],
  };

  // ---- 工具 ----
  function finiteOr(v, fallback) {
    var n = Number(v);
    return isFinite(n) ? n : fallback;
  }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function rand(lo, hi) { return lo + Math.random() * (hi - lo); }
  // 颜色只认 #rgb/#rrggbb/#rrggbbaa 与 rgb()/rgba()/hsl()/hsla() 前缀：
  // 非法颜色赋给 fillStyle 会被 canvas 静默忽略、沿用上一色造成串色，提前挡掉
  function validColor(c) {
    return typeof c === "string" &&
      (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(c) ||
       /^(?:rgb|rgba|hsl|hsla)\(/.test(c));
  }
  function pickColor(color) {
    if (Array.isArray(color) && color.length) {
      var c = color[Math.floor(Math.random() * color.length)];
      return validColor(c) ? c : DEFAULT_COLORS[0];
    }
    return validColor(color) ? color : null; // null = 用默认调色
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
  var softAlive = 0;            // 存活雪尘+拖尾数（子上限判定，spawn/死亡/reset 维护）
  // 质量档：默认 auto，帧时 EMA 驱动升降（见文件头）；手动 setQuality 后锁定
  var quality = 2, qualityAuto = true;
  var frameEma = null, badStreak = 0, goodStreak = 0, qualityCooldown = 0;
  var lastDrawT = null;         // 上次 draw 的 t，算帧间隔喂 EMA
  var explicitFeedAt = -Infinity; // 最近一次 update 显式喂 frameMs 的墙钟秒（单源仲裁，R7-7）
  var qualityFade = null;       // { from, to, t0 } 档位切换 0.5s 交叉淡化
  function nowSec() {
    return (typeof performance !== "undefined" && performance.now
      ? performance.now() : Date.now()) / 1000;
  }
  // 档位相关量按淡化进度在 from/to 间插值；无淡化时精确返回当前档值
  // （reduced 轨迹确定性/稳态不被淡化逻辑污染）
  function qLerp(values) {
    if (!qualityFade) return values[quality];
    var k = (nowSec() - qualityFade.t0) / 0.5;
    if (k >= 1) { qualityFade = null; return values[quality]; }
    if (k <= 0) return values[qualityFade.from];
    return values[qualityFade.from] + (values[qualityFade.to] - values[qualityFade.from]) * k;
  }
  function noteQualityChange(from, to) {
    if (from !== to) qualityFade = { from: from, to: to, t0: nowSec() };
  }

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
    // 宽度下限 0.35（原 0.6）：窄屏恰是弱机，雪量应随宽度真降；再叠质量档与 reduced
    var scale = clamp(view.W / 900, 0.35, 1.15) * qLerp(Q_SNOW) * (reduced ? 0.35 : 1);
    return Math.max(2, Math.round(LAYERS[layerIdx].n * scale));
  }

  // 粒子池：预分配结构体，alive 标记；spawn 从游标找空位，满池覆盖游标处（最旧一带）
  var pool = [];
  for (var pi = 0; pi < POOL_CAP; pi++) {
    pool.push({ alive: false, kind: "", x: 0, y: 0, vx: 0, vy: 0, r: 2, grow: 0,
      age: 0, life: 1, color: "#fff", alpha: 1, grav: 0, drag: 0, twinkle: false, seed: 0, gen: 0 });
  }
  var poolCursor = 0;
  function isSoft(kind) { return kind === "dust" || kind === "trail"; }
  // 选槽策略（子上限 + 优先级覆盖）：
  // - 雪尘/拖尾达 SOFT_CAP 直接不生成，给重要粒子留位；
  // - 有空位用空位；满池时重要粒子优先覆盖雪尘/拖尾，无软粒子才覆盖游标处；
  // - 满池时雪尘/拖尾只能覆盖同类软粒子，池里全是重要粒子则不生成（永不误伤烟花）。
  function spawn(kind, x, y, vx, vy, r, life, color, alpha, grav, drag, grow, twinkle, gen) {
    var soft = isSoft(kind);
    if (soft && softAlive >= SOFT_CAP) return null;
    var slot = null, i, idx;
    for (i = 0; i < POOL_CAP; i++) {
      idx = (poolCursor + i) % POOL_CAP;
      if (!pool[idx].alive) { slot = pool[idx]; poolCursor = (idx + 1) % POOL_CAP; break; }
    }
    if (!slot) {
      for (i = 0; i < POOL_CAP; i++) {
        idx = (poolCursor + i) % POOL_CAP;
        if (isSoft(pool[idx].kind)) { slot = pool[idx]; poolCursor = (idx + 1) % POOL_CAP; break; }
      }
      if (!slot) {
        if (soft) return null;
        slot = pool[poolCursor]; poolCursor = (poolCursor + 1) % POOL_CAP;
      }
    }
    if (slot.alive && isSoft(slot.kind)) softAlive--; // 被覆盖的软粒子让位
    if (soft) softAlive++;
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

  // ---- 质量档 ----
  // setQuality(0|1|2|"low"|"medium"|"high") 手动锁定；setQuality("auto") 恢复自动；
  // 非法入参不改档。返回当前档。getQuality() 读当前档（auto 时为自动判定结果）。
  function setQuality(q) {
    if (q === "auto") { qualityAuto = true; badStreak = 0; goodStreak = 0; return quality; }
    var v = null;
    if (q === "low") v = 0;
    else if (q === "medium" || q === "med") v = 1;
    else if (q === "high" || q === "full") v = 2;
    else if (typeof q === "number" && isFinite(q)) v = clamp(Math.round(q), 0, 2);
    if (v === null) return quality;
    noteQualityChange(quality, v);
    quality = v; qualityAuto = false;
    badStreak = 0; goodStreak = 0; qualityCooldown = 0;
    return quality;
  }
  function getQuality() { return quality; }
  // 帧时 EMA 自动升降：间隔是 vsync 周期（60Hz 流畅=16.7ms、掉帧=33ms），
  // 故降档看 EMA>20.5（频繁掉帧）持续约 30 帧，升档看 EMA<17.8（基本不掉帧）
  // 持续约 900 帧（~15s），且每次变动后冷却 180 帧，防来回抖动/画面跳变。
  // 单帧样本夹到 50ms：一次切后台/大卡顿不该直接降档；>120ms 视为暂停不计。
  function feedFrameMs(ms) {
    if (!qualityAuto || !isFinite(ms) || ms < 2 || ms > 120) return;
    var s = Math.min(ms, 50);
    frameEma = frameEma === null ? s : frameEma + (s - frameEma) * 0.06;
    if (qualityCooldown > 0) { qualityCooldown--; badStreak = 0; goodStreak = 0; return; }
    badStreak = frameEma > 20.5 ? badStreak + 1 : 0;
    goodStreak = frameEma < 17.8 ? goodStreak + 1 : 0;
    if (badStreak >= 30 && quality > 0) {
      noteQualityChange(quality, quality - 1);
      quality--; qualityCooldown = 180; badStreak = 0; goodStreak = 0;
    } else if (goodStreak >= 900 && quality < 2) {
      noteQualityChange(quality, quality + 1);
      quality++; qualityCooldown = 180; badStreak = 0; goodStreak = 0;
    }
  }

  // ---- update ----
  function update(dtRaw, opts) {
    var dt = clamp(finiteOr(dtRaw, 0), 0, 0.05); // 卡顿/切后台不跳步
    opts = opts && typeof opts === "object" ? opts : {};
    var running = !!opts.running;
    var speed = clamp(finiteOr(opts.speed, 0), 0, 2000);
    reduced = !!opts.reducedMotion;
    if (opts.quality !== undefined) setQuality(opts.quality);
    if (opts.frameMs !== undefined) {
      // 显式帧时是权威单源（R7-7）：打戳后 draw 间隔不再重复喂 EMA，
      // streak/冷却按真实帧数推进（30 帧降档/180 帧冷却，不再翻倍）
      explicitFeedAt = nowSec();
      feedFrameMs(Number(opts.frameMs));
    }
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
      // 减动效摆幅收到四成（雪还在落，不左右晃，R7-8）
      f.x += (Math.sin(time * f.swayFreq + f.phase) * f.swayAmp * (reduced ? 0.4 : 1) - 6 -
        (running ? speed * L.par : 0)) * dt;
      f.rot += f.rotV * rotScale * dt;
      if (f.y > view.H + 10) { f.y = -10; f.x = Math.random() * view.W; }
      if (f.x < -12) f.x += view.W + 24;
      else if (f.x > view.W + 12) f.x -= view.W + 24;
    }

    // 脚下雪尘：贴地奔跑时按速度产出，向后上方扬起、膨胀淡出
    if (running && playerX !== null && playerY !== null && playerY >= view.GROUND - 2) {
      dustAcc += dt * (speed / 26) * (reduced ? 0.45 : 1) * qLerp(Q_DUST);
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
      lineAcc += dt * 46 * lineIntensity * qLerp(Q_LINE);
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
        if (isSoft(p.kind)) softAlive--;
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
    var n = reduced || quality === 0 ? 1 : 2;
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
    softAlive = 0;
    // 质量档是设备能力、跨局保留；只清自动判定 streak 与帧间隔基准（防暂停误判）
    badStreak = 0; goodStreak = 0; qualityCooldown = 0; lastDrawT = null;
  }

  // ---- 绘制 ----
  function syncView(W, H, GROUND) {
    // 上界 clamp：有限但巨大的 W/H 不让雪花缩放/渐变坐标失控（真实入参只有 560/900）
    var w = clamp(finiteOr(W, 0), 0, 4096), h = clamp(finiteOr(H, 0), 0, 2048);
    var g = finiteOr(GROUND, 0);
    if (w <= 0 || h <= 0) return false;
    if (Math.abs(w - view.W) > 1) { // 横竖屏切换：雪花横坐标等比缩放，不挤成一团
      var k = w / view.W;
      for (var i = 0; i < flakes.length; i++) flakes[i].x *= k;
    }
    view.W = w; view.H = h;
    view.GROUND = g > 0 && g < h ? g : h * 0.72;
    return true;
  }

  // 雪花批处理：同层 alpha 相同，圆点合并一条路径一次 fill；雪晶三臂按 rot
  // 直接算端点合并一条路径一次 stroke（免逐朵 save/translate/rotate/restore），
  // 中心点再合并一次 fill。整层至多 3 次光栅操作（原逐朵 fill/stroke）。
  // 质量档 <2 或 reducedMotion 时雪晶降为圆点；档位切换 0.5s 内雪晶臂
  // 与圆点交叉淡化（R7-7），稳态轨迹与旧版一致。
  function drawSnowLayer(ctx, layerIdx) {
    var L = LAYERS[layerIdx];
    var limit = activeFlakes(layerIdx), seen = 0, i, f;
    var crystalK = L.crystal > 0 && !reduced ? qLerp([0, 0, 1]) : 0;
    var crystals = crystalK > 0.01;
    var dots = false, arms = false;
    // 圆点遍（非雪晶的朵；雪晶朵的中心点在第三遍单独 alpha）
    ctx.fillStyle = "rgba(255,255,255," + L.alpha + ")";
    ctx.beginPath();
    for (i = 0; i < flakes.length && seen < limit; i++) {
      f = flakes[i];
      if (f.layer !== layerIdx) continue;
      seen++;
      if (crystals && f.r >= L.crystal) continue;
      ctx.moveTo(f.x + f.r, f.y); // moveTo 断开子路径，免圆与圆之间连线
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      dots = true;
    }
    if (dots) ctx.fill();
    if (!crystals) return;
    if (crystalK < 0.99) { // 淡化中：雪晶朵的圆点形态同步淡入/淡出
      seen = 0;
      ctx.fillStyle = "rgba(255,255,255," + (L.alpha * (1 - crystalK)).toFixed(3) + ")";
      ctx.beginPath();
      for (i = 0; i < flakes.length && seen < limit; i++) {
        f = flakes[i];
        if (f.layer !== layerIdx) continue;
        seen++;
        if (f.r < L.crystal) continue;
        ctx.moveTo(f.x + f.r, f.y);
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    // 雪晶臂遍：三条交叉臂随 rot 旋转，整层统一线宽 L.lw
    seen = 0;
    ctx.strokeStyle = "rgba(255,255,255," + (L.alpha * crystalK).toFixed(3) + ")";
    ctx.lineWidth = L.lw;
    ctx.lineCap = "round";
    ctx.beginPath();
    for (i = 0; i < flakes.length && seen < limit; i++) {
      f = flakes[i];
      if (f.layer !== layerIdx) continue;
      seen++;
      if (f.r < L.crystal) continue;
      var rr = f.r * 1.7;
      for (var a = 0; a < 3; a++) {
        var ang = f.rot + a * Math.PI / 3;
        var dx = Math.cos(ang) * rr, dy = Math.sin(ang) * rr;
        ctx.moveTo(f.x - dx, f.y - dy);
        ctx.lineTo(f.x + dx, f.y + dy);
      }
      arms = true;
    }
    if (!arms) return;
    ctx.stroke();
    // 雪晶中心遍（略亮于臂）
    seen = 0;
    ctx.fillStyle = "rgba(255,255,255," + (Math.min(1, L.alpha + 0.15) * crystalK).toFixed(3) + ")";
    ctx.beginPath();
    for (i = 0; i < flakes.length && seen < limit; i++) {
      f = flakes[i];
      if (f.layer !== layerIdx) continue;
      seen++;
      if (f.r < L.crystal) continue;
      var cr = Math.max(0.8, f.r * 0.42);
      ctx.moveTo(f.x + cr, f.y);
      ctx.arc(f.x, f.y, cr, 0, Math.PI * 2);
    }
    ctx.fill();
  }

  function drawGroundReflection(ctx, W, H, GROUND, t) {
    // 档位淡化系数（R7-7）：降到 0 档时反光 0.5s 淡出而非整段消失跳变；
    // 稳态低档系数为 0 整段跳过（省渐变填充与闪点）
    var sheenK = qLerp([0, 1, 1]);
    if (sheenK <= 0.01) return;
    // 雪面整体光泽带（贴地最亮、向下消散）
    var sheen = ctx.createLinearGradient(0, GROUND, 0, H);
    sheen.addColorStop(0, "rgba(255,255,255," + (0.13 * sheenK).toFixed(3) + ")");
    sheen.addColorStop(0.45, "rgba(255,255,255," + (0.04 * sheenK).toFixed(3) + ")");
    sheen.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = sheen;
    ctx.fillRect(0, GROUND, W, H - GROUND);
    // 玩家光环在雪面上的倒影光斑（脚下偏下、压扁的径向光；中档起跳过省一渐变，
    // 2→1 降档时随淡化系数收掉不跳变）。半径 52→34、alpha 0.22→0.18
    // （R6-6/R7-6：一团绿雾不许抢落点影的对比度）
    var blobK = qLerp([0, 0, 1]);
    if (playerX !== null && blobK > 0.01) {
      ctx.save();
      ctx.translate(playerX, GROUND + 12);
      ctx.scale(1, 0.26);
      var blob = ctx.createRadialGradient(0, 0, 2, 0, 0, 34);
      blob.addColorStop(0, "rgba(190,255,205," + (0.18 * blobK).toFixed(3) + ")");
      blob.addColorStop(0.6, "rgba(170,230,255," + (0.08 * blobK).toFixed(3) + ")");
      blob.addColorStop(1, "rgba(170,230,255,0)");
      ctx.fillStyle = blob;
      ctx.beginPath();
      ctx.arc(0, 0, 34, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    // 滚动闪点：雪面结晶反光，随奔跑左移、各自明灭。
    // 明灭 alpha 量化 4 档后同档合并一条路径一次 fill（26 次 fillRect → ≤4 次）。
    // 减动效改恒定中值 alpha 单档全画（R7-8：不闪烁、也不停在随机相位）；
    // 闪点数随档位淡化插值，降档不整批消失。
    var groundH = Math.max(12, H - GROUND - 12);
    var sparkN = Math.round(qLerp(Q_SPARKLE) * (reduced ? 0.5 : 1));
    ctx.fillStyle = "#ffffff";
    for (var b = 0; b < 4; b++) {
      ctx.globalAlpha = reduced ? 0.05 : 0.055 + b * 0.03;
      ctx.beginPath();
      var any = false;
      for (var i = 0; i < sparkN; i++) {
        if (!reduced) {
          var tw = 0.5 + 0.5 * Math.sin(t * 2.3 + i * 1.71);
          if (Math.min(3, Math.floor(tw * 4)) !== b) continue;
        } else if (b > 0) break;
        var gx = ((i * 173.3 - scrollX * 0.9) % (W + 40) + W + 40) % (W + 40) - 20;
        var gy = GROUND + 7 + ((i * 37.7) % groundH);
        ctx.rect(gx, gy, 9 + (i % 4) * 4, 1.6);
        any = true;
      }
      if (any) ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawParticles(ctx) {
    // 先雪尘/拖尾（软），后火花/烟花/光环（亮）；同色连续时跳过 fillStyle 赋值
    var pass, i, p, prog, a, lastColor = null;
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
        if (p.twinkle && !reduced && prog > 0.45) { // 减动效烟花不闪烁（R7-8）
          a *= 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(time * 26 + p.seed * 44));
        }
        if (a <= 0.01) continue;
        ctx.globalAlpha = clamp(a, 0, 1);
        if (p.color !== lastColor) { ctx.fillStyle = p.color; lastColor = p.color; }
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
    // 帧间隔喂质量 EMA（t 应为每帧递增的墙钟秒；冻结/倒退/暂停大间隔自动忽略）。
    // 单源仲裁（R7-7）：update 显式喂 frameMs 活跃时（1s 内喂过）draw
    // 不再重复喂——旧版双喂让降档/冷却速度翻倍；显式喂入停摆后 draw 接管。
    if (lastDrawT !== null && nowSec() - explicitFeedAt > 1) {
      feedFrameMs((t - lastDrawT) * 1000);
    }
    lastDrawT = t;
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
    // 低档跳过色调全屏填充（scenery 已染色，不丢阶段感）；tintCur 照常过渡，
    // 档位切换时 alpha 0.5s 交叉淡化（R7-7：降档不整屏跳色）
    var tintK = qLerp([0, 1, 1]);
    if (tintK > 0.01) {
      ctx.fillStyle = "rgba(" + rgb + "," + (tintCur[3] * tintK).toFixed(3) + ")";
      ctx.fillRect(0, 0, w, h);
    }
    // 顶部光晕只在高档（又一层全屏渐变填充，中低档先砍它；2→1 淡出不整层消失）
    var glowK = qLerp([0, 0, 1]);
    if (glowK > 0.01) {
      var glowA = (0.10 + (reduced ? 0 : 0.025 * Math.sin(t * 0.8))) * glowK;
      var glow = ctx.createRadialGradient(w / 2, -h * 0.28, 10, w / 2, -h * 0.28, h * 1.15);
      glow.addColorStop(0, "rgba(" + rgb + "," + glowA.toFixed(3) + ")");
      glow.addColorStop(1, "rgba(" + rgb + ",0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);
    }

    // 爆发速度线
    ctx.lineCap = "round";
    ctx.strokeStyle = "#ffffff";
    for (var j = 0; j < LINE_CAP; j++) {
      var ln = lines[j];
      if (!ln.alive) continue;
      ctx.globalAlpha = clamp(ln.alpha, 0, 1);
      ctx.lineWidth = ln.w;
      ctx.beginPath();
      ctx.moveTo(ln.x, ln.y);
      ctx.lineTo(ln.x + ln.len, ln.y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    drawSnowLayer(ctx, 2); // 近层大雪花压在实体之上，景深三明治

    // 暗角（渐变按尺寸缓存，尺寸不变不重建）：中心右偏到 0.60w + 峰值 0.42→0.30，
    // 障碍入场侧右缘压暗明显减弱、保对比，左/上下仍有氛围暗角
    if (vignetteCache.ctx !== ctx || vignetteCache.W !== w || vignetteCache.H !== h) {
      var vg = ctx.createRadialGradient(w * 0.60, h / 2, Math.min(w, h) * 0.40,
        w * 0.60, h / 2, Math.max(w, h) * 0.72);
      vg.addColorStop(0, "rgba(4,8,20,0)");
      vg.addColorStop(0.72, "rgba(4,8,20,0.11)");
      vg.addColorStop(1, "rgba(4,8,20,0.30)");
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
    setQuality: setQuality,
    getQuality: getQuality,
  };
  global.ArisuEffects = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api; // node 自测用
})(typeof window !== "undefined" ? window : globalThis);
