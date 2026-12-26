"use strict";
/* =====================================================================
 * easter.js — 爱丽丝的圣诞马拉松 · 隐藏彩蛋系统
 * ---------------------------------------------------------------------
 * 集成方法（共 6 步，都不用改现有逻辑）：
 *
 * 1) index.html 里在 app.js 之前加一行：
 *      <script src="easter.js"></script>
 *      <script src="app.js"></script>
 *
 * 2) app.js 里在 flash() 函数定义之后初始化（闭包能摸到 let 变量）：
 *      const eggs = initEasterEggs({
 *        flash, beep,
 *        addCoins:   (n) => { coins += n; },
 *        addStamina: (n) => { stamina = Math.min(maxStamina(), stamina + n); },
 *      });
 *    hooks 全部可选，不传也能跑（只是没提示音/没奖励）。
 *    发奖门控：彩蛋金币/耐力只在 running && !paused 时发。集成方应传
 *    isRunning: () => running && !paused 精确门控，并在 togglePause 里转发
 *    eggs.onPause(paused)（清序列缓冲，防暂停瞬间补完序列刷奖）；
 *    两者都没接时才退回 onStart/onGameOver + update 心跳推断（兜底，有 600ms 窗口）。
 *    arisu 每局限 1 次、月亮金币每局上限 12。Konami 蓄力（M10）：序列在未开局
 *    时起头即算蓄力——方向键版第一个 ↑ 会顺带开局（app 的开局键），本文件用
 *    捕获阶段监听先记下这个 ↑、onStart 保留序列前缀，补完后半段即蓄力成功，
 *    光环下一局开局生效；WASD 版（W W S S A D A D B A）未开局可整段输完蓄力。
 *    局内起头的序列则立即生效。蓄力也算发现，不会白输。
 *    完赛页蓄力（R8）：pendingFinish 时输完 Konami 走蓄力，集成方点「继续
 *    无尽」调 onResume 即消费蓄力（rainbowT=30 进无尽段生效），不必等下一局；
 *    不进无尽则蓄力保留，下一局 onStart 照常带进。
 *
 * 3) start() 里 reset() 之后加：        eggs.onStart();
 * 4) jump() 里 player.jumps++ 之后加：  eggs.onJump(player.jumps);
 *    setDuck(v) 里加：                  eggs.onDuck(v);
 * 5) update(dt) 末尾（updateHud() 前）加：
 *      eggs.update(dt, { dist, coins, running, player });
 * 6) draw() 里 ctx.restore() 之后、雪花绘制之前加：
 *      eggs.draw(ctx, { dist, player, running, W, H, GROUND,
 *                       halo: { x, y }, reducedMotion });
 *    halo 是真实光环中心锚点（画布坐标）：彩虹光环直接画在锚点上，
 *    player 传真实坐标即可，不要再传 y 平移过的 player 副本（旧对位
 *    补偿已不需要；传了也不会双重偏移——有锚点时不看 player.y）。
 *    彩虹环与精灵光环同形（27×7 圆角矩形环）同位、整圈盖住绿环，
 *    不再是椭圆套矩形的双圈；emoji 回退光环是椭圆时传
 *    haloShape: "ellipse"（或 halo: {x, y, shape: "ellipse"}）切同形椭圆。
 *    不传 halo 时回退旧口径 player.y-76-bob（emoji 跑者光环位，椭圆）。
 *    reducedMotion: true 时彩虹改静态单色、无星尘公转、陪跑队中立
 *    静姿不蹦、横幅不淡入淡出、彩纸减量——是设计过的静态帧，
 *    不是把动画某一帧钉死（R7-1/R7-8）。update 的 state 也可带
 *    reducedMotion，burst 减量据此（draw 同步亦可）。
 *    flashActive: flashT > 0 可选传：明确为 false 时横幅上移占 flash
 *    槽位（完全让开飞鸟航道）；true/不传则横幅紧凑排在 flash 之下，
 *    宽 ≤78% 舞台、高收紧，底边不切飞鸟上半身（R6-8）。
 *    gameOver() 里加：                  eggs.onGameOver(d);
 *    点月亮转发：eggs.onCanvasTap(x, y, W, { tapX, tapY, dist })——
 *    判定走 ArisuScenery.isMoonTap(W, tapX, tapY, dist) 单一真相
 *    （tapX/tapY 为真实点按坐标；dist 不传则用 update 同步的距离）。
 *
 * 键盘彩蛋（Konami / 输入 arisu）由本文件自己监听，不用集成方转发；
 * 触屏端可用 eggs.onInput("jump" | "duck" | "up" | "down" | ...) 喂序列。
 * 已发现的彩蛋会存 localStorage（key: arisu-marathon-eggs），
 * eggs.discovered() 可查清单，eggs.resetDiscovered() 可清掉重玩。
 * ===================================================================== */
(function (global) {
  var STORE_KEY = "arisu-marathon-eggs";
  var KONAMI = ["up", "up", "down", "down", "left", "right", "left", "right", "b", "a"];
  var ARISU = ["a", "r", "i", "s", "u"];
  var TOTAL_EGGS = 7;
  // 正式彩蛋 id 白名单：存档里混进的垃圾键不计数、不保留
  var EGG_IDS = ["konami", "arisu", "reindeer", "moon", "m1225", "coins100", "christmas-day"];
  var SEQ_TIMEOUT_MS = 3000;   // 输入序列滑动窗：隔太久的按键不拼成一条序列
  var FRAME_FRESH_MS = 600;    // 无 isRunning hook 时，靠 update 心跳判断是否在跑（暂停时 update 停摆）

  function clampNum(v, max) {
    var n = Number(v);
    if (!isFinite(n)) return 0;
    return Math.min(max, Math.max(0, Math.floor(n)));
  }
  function isPlainObject(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
  }
  // 强制归一化：存档形状再离谱（"null"/"5"/{"found":"x"}…）也只回退成合法结构，绝不抛错
  function normalizeStore(raw) {
    var store = isPlainObject(raw) ? raw : {};
    var found = {};
    if (isPlainObject(store.found)) {
      EGG_IDS.forEach(function (id) { if (store.found[id]) found[id] = true; });
    }
    return { found: found, doubleJumpsTotal: clampNum(store.doubleJumpsTotal, 999999) };
  }
  function loadStore() {
    try { return normalizeStore(JSON.parse(global.localStorage.getItem(STORE_KEY) || "{}")); }
    catch (e) { return normalizeStore(null); }
  }
  function saveStore(s) {
    try { global.localStorage.setItem(STORE_KEY, JSON.stringify(normalizeStore(s))); } catch (e) {}
  }
  function foundCount(store) {
    var n = 0;
    if (store && isPlainObject(store.found)) {
      EGG_IDS.forEach(function (id) { if (store.found[id]) n++; });
    }
    return n;
  }

  // ---- 陪跑队简单矢量（不再用 emoji 贴纸：字形内边距各平台不同、
  // 与矢量精灵同屏风格断层；sprites 的雪人未导出，只能借 drawObstacle
  // 假障碍调用，故这里自绘一版同规格的简单矢量，自包含不耦合）----
  function ellPath(ctx, x, y, rx, ry, rot) {
    ctx.beginPath();
    if (ctx.ellipse) ctx.ellipse(x, y, rx, ry, rot || 0, 0, Math.PI * 2);
    else { // 老浏览器无 ellipse：变换下建路径，restore 后填充/描边不变形
      ctx.save();
      try {
        ctx.translate(x, y); ctx.rotate(rot || 0); ctx.scale(1, ry / rx);
        ctx.arc(0, 0, rx, 0, Math.PI * 2);
      } finally { ctx.restore(); }
    }
  }
  function fillEll(ctx, x, y, rx, ry, fill, stroke, lw, rot) {
    ellPath(ctx, x, y, rx, ry, rot);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 1.2; ctx.stroke(); }
  }
  function seg(ctx, x1, y1, x2, y2, color, lw) {
    ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  }
  function poly(ctx, pts, fill, stroke, lw) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) {
      ctx.strokeStyle = stroke; ctx.lineWidth = lw || 1.1; ctx.lineJoin = "round"; ctx.stroke();
    }
  }
  // 雪人：设计高 46、宽约 31，朝右（行进方向），cx/groundY 为落点中心
  function drawSnowmanVector(ctx, cx, groundY, h, now, reduced) {
    var s = h / 46, wave = reduced ? 0 : Math.sin(now * 6) * 1.6;
    ctx.save();
    try {
      ctx.translate(cx, groundY); ctx.scale(s, s);
      fillEll(ctx, 0, -1, 13, 2.6, "rgba(30,50,80,.18)");
      seg(ctx, -7, -24, -16, -30 + wave, "#6e4525", 2.4);       // 树枝臂（身后）
      seg(ctx, -13.5, -28.4 + wave, -17.5, -32.5 + wave, "#6e4525", 1.7);
      seg(ctx, 7, -24, 15, -19 - wave * 0.6, "#6e4525", 2.4);
      fillEll(ctx, 0, -10.5, 10.5, 10.5, "#f6fbff", "#9db9d4", 1.3);
      fillEll(ctx, 0, -23.5, 8, 8, "#f6fbff", "#9db9d4", 1.3);
      poly(ctx, [[-5, -28], [-13, -25 + wave * 0.5], [-12, -21], [-4, -24]],
        "#d63a44", "#a02a34", 1);                                // 围巾尾向后飘
      fillEll(ctx, 1, -34, 6.2, 6.2, "#f6fbff", "#9db9d4", 1.3); // 头（微前倾）
      fillEll(ctx, 0.5, -29.5, 7, 2.6, "#d63a44", "#a02a34", 1); // 围巾带
      fillEll(ctx, 0, -26, 1.1, 1.1, "#2c3440");
      fillEll(ctx, 0, -21, 1.1, 1.1, "#2c3440");
      fillEll(ctx, 1, -38.4, 6.3, 3.4, "#2a9d8f");               // 毛线帽
      fillEll(ctx, 1, -37.4, 6.5, 1.7, "#1f7a6e");
      fillEll(ctx, 1, -42.2, 2.2, 2.2, "#ffffff", "#c9d8e8", 1);  // 帽球
      fillEll(ctx, 2, -35.2, 0.75, 0.75, "#2c3440");             // 眼
      fillEll(ctx, 5.2, -35, 0.75, 0.75, "#2c3440");
      fillEll(ctx, 1.4, -32.4, 1.8, 1.1, "rgba(255,150,170,.55)"); // 腮红
      poly(ctx, [[6.4, -34.8], [15, -33.2], [6.2, -32.4]],
        "#f28c28", "#c96a12", 1);                                // 胡萝卜鼻朝右
    } finally { ctx.restore(); }
  }
  // 驯鹿：设计宽 48（x -22..26）、高约 50，朝右，红鼻子位置精确可控。
  // reduced 时 swing=0 中立站姿（设计过的静态帧），不是 sin 任意相位钉死（R7-8）
  function drawReindeerVector(ctx, cx, groundY, w, now, reduced) {
    var s = w / 48, swing = reduced ? 0 : Math.sin(now * 9);
    ctx.save();
    try {
      ctx.translate(cx, groundY); ctx.scale(s, s);
      fillEll(ctx, 0, -1, 18, 2.8, "rgba(30,50,80,.18)");
      // 远侧腿（暗、反相）→ 尾 → 身 → 近侧腿
      seg(ctx, -11, -20, -13 - swing * 2, -11, "#8a5a33", 3.6);
      seg(ctx, -13 - swing * 2, -11, -14 + swing * 5, -1 - Math.max(0, swing) * 4, "#8a5a33", 3);
      seg(ctx, 8, -20, 10 + swing * 2, -11, "#8a5a33", 3.6);
      seg(ctx, 10 + swing * 2, -11, 11 - swing * 5, -1 - Math.max(0, -swing) * 4, "#8a5a33", 3);
      poly(ctx, [[-15, -31], [-21, -27.5], [-15, -24]], "#e8c9a0", "#7c4f27", 1.1);
      seg(ctx, 15, -41, 13, -47, "#5d3c1e", 2);                  // 远侧鹿角
      fillEll(ctx, -2, -26, 14.5, 8.5, "#b07a45", "#7c4f27", 1.3, -0.05);
      fillEll(ctx, -9, -29, 2, 1.5, "rgba(255,240,220,.8)");      // 臀部斑点
      fillEll(ctx, -5, -25.5, 1.6, 1.2, "rgba(255,240,220,.8)");
      seg(ctx, -11, -20, -13 + swing * 2, -11, "#b07a45", 4);
      seg(ctx, -13 + swing * 2, -11, -14 - swing * 5, -1 - Math.max(0, -swing) * 4, "#b07a45", 3.2);
      seg(ctx, 8, -20, 10 - swing * 2, -11, "#b07a45", 4);
      seg(ctx, 10 - swing * 2, -11, 11 + swing * 5, -1 - Math.max(0, swing) * 4, "#b07a45", 3.2);
      poly(ctx, [[7, -31], [13, -38], [17, -35], [11, -25]],
        "#b07a45", "#7c4f27", 1.2);                              // 脖子
      poly(ctx, [[9, -32], [15, -29], [13, -25.5], [7.5, -28.5]],
        "#d63a44", "#a02a34", 1);                                // 红项圈
      fillEll(ctx, 12, -26.3, 2.2, 2.2, "#ffd94d", "#b8860b", 1); // 铃铛
      seg(ctx, 13, -41, 9, -48, "#6e4525", 2.2);                 // 近侧鹿角+分叉
      seg(ctx, 11, -44.5, 6.5, -45.5, "#6e4525", 1.8);
      seg(ctx, 10, -46.5, 7, -49.5, "#6e4525", 1.8);
      fillEll(ctx, 10.5, -38.5, 3, 1.6, "#8a5a33", null, 0, -0.5); // 耳
      fillEll(ctx, 15, -37.5, 6, 4.6, "#b07a45", "#7c4f27", 1.2, 0.3); // 头
      fillEll(ctx, 19.5, -35, 3.8, 2.9, "#e8c9a0", "#7c4f27", 1); // 口鼻
      fillEll(ctx, 22.8, -36, 2.4, 2.4, "#e83a3a", "#a02a34", 1); // 红鼻子
      fillEll(ctx, 22, -36.8, 0.8, 0.8, "rgba(255,255,255,.85)");
      fillEll(ctx, 16.5, -38.5, 1, 1, "#2c3440");                // 眼
      fillEll(ctx, 16.9, -38.9, 0.35, 0.35, "#ffffff");
    } finally { ctx.restore(); }
  }
  // 圆角矩形路径（彩虹光环与精灵光环同形用；无 roundRect 时手拼弧）
  function rrPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
    r = Math.min(r, w / 2, h / 2);
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y); ctx.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    ctx.lineTo(x + w, y + h - r); ctx.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    ctx.lineTo(x + r, y + h); ctx.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    ctx.lineTo(x, y + r); ctx.arc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
    ctx.closePath();
  }
  // 四角星尘（替代 ✨ 字形）
  function drawSparkle(ctx, x, y, r, color) {
    var q = r * 0.28;
    poly(ctx, [[x, y - r], [x + q, y - q], [x + r, y], [x + q, y + q],
      [x, y + r], [x - q, y + q], [x - r, y], [x - q, y - q]], color);
  }

  var instance = null; // 单例守卫：重复 init 不重复挂键盘监听、不双份触发

  function initEasterEggs(hooks) {
    if (instance) return instance;
    hooks = isPlainObject(hooks) ? hooks : {};
    // hooks 全部包 try：集成方回调抛错也不许拖垮彩蛋/主游戏
    function safe(fn) {
      return function () {
        if (typeof fn !== "function") return undefined;
        try { return fn.apply(null, arguments); } catch (e) { return undefined; }
      };
    }
    var flash = safe(hooks.flash);
    var beep = safe(hooks.beep);
    var addCoins = safe(hooks.addCoins);
    var addStamina = safe(hooks.addStamina);
    // 可选 hook：isRunning() 返回 running && !paused。没传就靠 onStart/onGameOver + update 心跳推断
    var isRunningHook = typeof hooks.isRunning === "function" ? safe(hooks.isRunning) : null;

    var store = loadStore();

    // ---- 每局状态（onStart 重置）----
    var rainbowT = 0;          // 彩虹光环剩余秒数
    var rainbowPending = false; // 未开局触发 Konami：效果存着，onStart 时带进本局
    var reindeerT = 0;         // 驯鹿陪跑剩余秒数
    var banner = null;         // { text, sub, t, dur }
    var particles = [];        // 彩纸/烟花粒子
    var doubleJumpsRun = 0;
    var duckHoldT = 0, duckingNow = false, snowmanShown = false;
    var crossed1225 = false, crossed4219 = false;
    var coinMarks = {};        // 已触发的金币里程碑
    var moonTaps = 0, moonTapWindowT = 0;
    var seqBuf = [];           // 输入序列缓冲
    var lastSeqAt = 0;         // 上一个序列按键时刻（超时清空）
    var seqBeganIdle = false;  // 本条序列是否在未开局时起头（Konami 蓄力判定，M10）
    var lastDist = 0;
    var lastW = 900;           // 最近一次 draw 的逻辑宽（update 里烟花位置按它算，R4-6）
    // ---- 发奖门控状态：只有 running && !paused 才发金币/耐力 ----
    var runActive = false;     // onStart 置 true，onGameOver/onEnd 置 false，update 同步校正
    var pausedNow = false;     // onPause/onResume 或 update(state.paused) 同步
    var lastFrameAt = 0;       // 最近一次 update 心跳（暂停时 update 不被调用，心跳自然过期）
    var arisuUsedRun = false;  // arisu 耐力每局限 1 次
    var moonCoinsRun = 0;      // 月亮金币每局上限 12
    var reducedKnown = false;  // 最近一次 update/draw 的 reducedMotion（burst 减量用，R7-1）

    function canReward() {
      // 主门控：集成方传的 isRunning hook（精确，无窗口）。
      // hook 抛错/返回非布尔时才落到下面的心跳兜底。
      if (isRunningHook) {
        var r = isRunningHook();
        if (typeof r === "boolean") return r;
      }
      if (!runActive || pausedNow) return false;
      // 兜底：心跳过期 = 大概率已暂停/切后台（app 只在 running && !paused 时调 update）
      return Date.now() - lastFrameAt <= FRAME_FRESH_MS;
    }

    function discover(id, label) {
      // 防御：found 形状任何时候被弄坏都先归一化，绝不在这里抛
      if (!isPlainObject(store.found)) store = normalizeStore(store);
      if (!store.found[id]) {
        store.found[id] = true; saveStore(store);
        var n = foundCount(store);
        flash("🥚 发现隐藏彩蛋「" + label + "」！(" + n + "/" + TOTAL_EGGS + ")");
        beep(1047, 0.18, "triangle", 0.08);
        setTimeout(function () { beep(1319, 0.22, "triangle", 0.08); }, 130);
        return true;
      }
      return false;
    }

    function burst(x, y, n, colors) {
      // 减动效：彩纸减量 + 降速（R7-1），庆祝还在、满屏飞纸没了
      if (reducedKnown) n = Math.max(6, Math.ceil(n * 0.35));
      for (var i = 0; i < n; i++) {
        var a = Math.random() * Math.PI * 2,
          sp = (60 + Math.random() * 260) * (reducedKnown ? 0.55 : 1);
        particles.push({
          x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 120,
          life: 0.9 + Math.random() * 0.9, t: 0,
          color: colors[Math.floor(Math.random() * colors.length)],
          r: 2 + Math.random() * 3.5,
        });
      }
    }
    var PARTY = ["#ff5a5a", "#ffd94d", "#5aa9e6", "#a8e6b0", "#ff9ff3", "#ffffff"];

    function showBanner(text, sub, dur) {
      banner = { text: text, sub: sub || "", t: 0, dur: dur || 3.2 };
    }

    // ---- 彩蛋 1：Konami 序列 → 彩虹光环 30 秒 ----
    // 蓄力（M10）：序列在未开局时起头（beganIdle）或补完时未开局，都算蓄力——
    // 方向键版第一个 ↑ 顺带开局、后半段在局内补完，也走蓄力，开跑时生效
    // （下一局 onStart 或完赛页继续无尽 onResume，R8），
    // 本局不立刻烧掉（rainbowT 不置位，避免蓄力+立即双份）。照常 discover。
    // 局内起头补完：立即生效；局内暂停时触发 rainbowT 置位、update 停摆不衰减。
    function triggerKonami(beganIdle) {
      var pending = !!beganIdle || !runActive;
      if (pending) rainbowPending = true;
      else rainbowT = 30;
      // 首次发现的 flash 也要带蓄力说明，否则玩家只看到「发现彩蛋」不知道光环何时生效
      if (!discover("konami", pending ? "彩虹光环（已蓄力，开跑就生效）" : "彩虹光环")) {
        flash(pending ? "🌈 彩虹光环已蓄力，继续无尽或下一局开局就生效！" : "🌈 彩虹光环！爱丽丝的力量涌上来了");
      }
      [523, 659, 784, 1047].forEach(function (f, i) {
        setTimeout(function () { beep(f, 0.16, "triangle", 0.07); }, i * 110);
      });
    }

    // ---- 彩蛋 6：键盘输入 arisu → 爱丽丝回应（每局限 1 次，且必须在跑）----
    function triggerArisu() {
      if (!canReward()) return; // 未开局/暂停时喊了也没用，不给耐力、不占次数
      if (arisuUsedRun) {
        flash("🎮 爱丽丝已经回应过啦，这一局先专心跑！");
        beep(660, 0.15, "sine", 0.05);
        return;
      }
      arisuUsedRun = true;
      addStamina(5);
      if (!discover("arisu", "呼唤爱丽丝")) flash("🎮 爱丽丝听见你喊她啦，耐力 +5");
      beep(880, 0.2, "sine", 0.07);
    }

    function onInput(action) {
      if (!action) return;
      var now = Date.now();
      if (now - lastSeqAt > SEQ_TIMEOUT_MS) seqBuf = []; // 隔太久不跨时段/跨局拼凑
      if (seqBuf.length === 0) seqBeganIdle = !runActive; // 新序列起头时刻的状态
      lastSeqAt = now;
      seqBuf.push(String(action).toLowerCase());
      if (seqBuf.length > 12) seqBuf.shift();
      var tail = function (seq) {
        if (seqBuf.length < seq.length) return false;
        var off = seqBuf.length - seq.length;
        return seq.every(function (s, i) {
          var got = seqBuf[off + i];
          // KeyS 同时是 Konami 的 down 和 arisu 的 s、KeyA 同时是 Konami 的
          // left 和 arisu/Konami 尾巴的 a，两种读法都成立（WASD 版 Konami 靠这个）
          return got === s || (s === "s" && got === "down") || (s === "down" && got === "s")
            || (s === "left" && got === "a") || (s === "a" && got === "left");
        });
      };
      if (tail(KONAMI)) { var beganIdle = seqBeganIdle; seqBuf = []; seqBeganIdle = false; triggerKonami(beganIdle); }
      else if (tail(ARISU)) { seqBuf = []; seqBeganIdle = false; triggerArisu(); }
    }

    // 键盘自监听：方向键/WASD + B/A + 字母（不拦截、不 preventDefault、不
    // stopPropagation，与 app.js 自己的按键处理互不影响；↑ 会顺带跳跃/开局）。
    // 捕获阶段（M10）：必须赶在 app 的 keydown 之前记下未开局的第一个 ↑——
    // app 先处理就会 start() 把 runActive 置真，蓄力判定永远看不到「未开局起头」。
    if (typeof global.addEventListener === "function" && global.document) {
      global.addEventListener("keydown", function (e) {
        if (!e || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
        var map = {
          ArrowUp: "up", KeyW: "up", ArrowDown: "down", KeyS: "down",
          ArrowLeft: "left", KeyA: "a", ArrowRight: "right", KeyD: "right",
          KeyB: "b", KeyR: "r", KeyI: "i", KeyU: "u",
        };
        // 注意：KeyA 同时是 Konami 的 A 和 arisu 的首字母，按 "a" 喂入两边都成立
        if (map[e.code]) onInput(map[e.code]);
        else if (/^(Key|Digit|Space|Enter|Arrow)/.test(e.code || "")) { seqBuf = []; seqBeganIdle = false; } // 无关按键打断序列
      }, true);
    }

    // seqBuf 是否为 Konami 前缀（onStart 保留未开局起头的半条序列用）
    function isKonamiPrefix() {
      if (seqBuf.length === 0 || seqBuf.length >= KONAMI.length) return false;
      return seqBuf.every(function (got, i) {
        var want = KONAMI[i];
        return got === want || (want === "down" && got === "s") || (want === "left" && got === "a");
      });
    }

    instance = {
      /* 每局开始调用：重置本局彩蛋状态 */
      onStart: function () {
        // 未开局蓄力的 Konami 光环带进本局，其余每局状态照常重置
        rainbowT = rainbowPending ? 30 : 0; rainbowPending = false;
        reindeerT = 0; banner = null; particles = [];
        doubleJumpsRun = 0; duckHoldT = 0; duckingNow = false; snowmanShown = false;
        crossed1225 = false; crossed4219 = false; coinMarks = {};
        moonTaps = 0; moonTapWindowT = 0; moonCoinsRun = 0;
        arisuUsedRun = false;
        // M10：未开局起头的 Konami 半条序列跨开局保留（第一个 ↑ 本身就是开局键，
        // 清掉就永远蓄不了力）；其余情况照常清缓冲，防跨局拼凑。
        if (!(seqBeganIdle && isKonamiPrefix())) { seqBuf = []; seqBeganIdle = false; }
        lastDist = 0;
        runActive = true; pausedNow = false; lastFrameAt = Date.now();
        // 彩蛋 7：圣诞节当天开跑 → 节日横幅（每年只发现一次）
        var now = new Date();
        if (now.getMonth() === 11 && now.getDate() === 25) {
          showBanner("🎄 圣诞快乐！🎄", "今天跑马拉松的都是勇者", 3);
          discover("christmas-day", "圣诞节当天");
        }
      },

      /* 跳跃时调用，jumps = 本次是第几段跳（1 或 2） */
      onJump: function (jumps) {
        if (jumps !== 2 || !runActive) return;
        doubleJumpsRun++;
        store.doubleJumpsTotal = clampNum(store.doubleJumpsTotal, 999999) + 1;
        // 不再每次二段跳同步写 localStorage；discover/onGameOver 时落盘
        // 彩蛋 3：本局二段跳满 10 次 → 驯鹿陪跑 15 秒
        if (doubleJumpsRun > 0 && doubleJumpsRun % 10 === 0) {
          reindeerT = 15;
          if (!discover("reindeer", "驯鹿陪跑")) flash("🦌 驯鹿来陪跑啦！");
          beep(740, 0.18, "triangle", 0.07);
        }
      },

      /* 躲避状态变化时调用 */
      onDuck: function (v) {
        duckingNow = !!v;
        if (!v) duckHoldT = 0;
      },

      /* 触屏/按钮序列喂入（Konami 的触屏替代入口） */
      onInput: onInput,

      /* 彩蛋 5：点月亮。集成方在 canvas pointerdown 时转发坐标（画布坐标系），
         extra = { tapX, tapY, dist, moonX, moonY } 均可选。
         判定单一真相 ArisuScenery.isMoonTap(W, tapX, tapY, dist)：圆形判定
         r28 + 月面太淡（alpha<0.3）失效，画在哪判定就在哪，不再用旧矩形
         死区。dist 优先 extra.dist，其次 update 同步的 lastDist。
         scenery 缺失/无导出/抛错时回退同口径圆判定（圆心 W-70,56 r28），
         且只认 x/y（旧 app 把坐标归一到判定区中心转发时仍成立）。 */
      onCanvasTap: function (x, y, W, extra) {
        if (!canReward()) return; // 未开局/暂停点月亮不发金币（也不计数）
        extra = isPlainObject(extra) ? extra : {};
        var scenery = global.ArisuScenery;
        var hit = false;
        if (scenery && typeof scenery.isMoonTap === "function") {
          var tx = isFinite(Number(extra.tapX)) && extra.tapX != null ? Number(extra.tapX) : x;
          var ty = isFinite(Number(extra.tapY)) && extra.tapY != null ? Number(extra.tapY) : y;
          var md = isFinite(Number(extra.dist)) && extra.dist != null
            ? Number(extra.dist) : lastDist;
          try { hit = !!scenery.isMoonTap(W, tx, ty, md); }
          catch (e) {
            var fdx = Number(x) - (Number(W) - 70), fdy = Number(y) - 56;
            hit = isFinite(fdx) && isFinite(fdy) && fdx * fdx + fdy * fdy <= 28 * 28;
          }
        } else {
          var dx = Number(x) - (Number(W) - 70), dy = Number(y) - 56;
          hit = isFinite(dx) && isFinite(dy) && dx * dx + dy * dy <= 28 * 28;
        }
        if (hit) {
          moonTaps++; moonTapWindowT = 4;
          if (moonTaps >= 5) {
            moonTaps = 0;
            var grant = Math.min(12, 12 - moonCoinsRun); // 每局上限 12 枚
            if (grant > 0) {
              moonCoinsRun += grant;
              addCoins(grant);
              var bx = isFinite(Number(extra.moonX)) && extra.moonX != null
                ? Number(extra.moonX) : Number(W) - 70;
              var by = isFinite(Number(extra.moonY)) && extra.moonY != null
                ? Number(extra.moonY) : 56;
              burst(bx, by, 42, PARTY);
              if (!discover("moon", "月亮的礼物")) flash("🌕 月亮掉下 " + grant + " 枚金币！");
            } else {
              flash("🌕 月亮今晚已经送过礼物啦");
              beep(880, 0.12, "sine", 0.04);
            }
          } else {
            beep(990 + moonTaps * 60, 0.09, "sine", 0.04);
          }
        }
      },

      /* 每帧调用：dt 秒，state = { dist, coins, running, player } */
      update: function (dt, state) {
        state = isPlainObject(state) ? state : {};
        dt = Number(dt);
        if (!isFinite(dt) || dt < 0) dt = 0;
        if (dt > 0.1) dt = 0.1;
        if (typeof state.reducedMotion === "boolean") reducedKnown = state.reducedMotion;
        // 同步门控状态：state.running/paused 优先，心跳供 canReward 推断暂停
        if (typeof state.running === "boolean") runActive = state.running;
        if (typeof state.paused === "boolean") pausedNow = state.paused;
        if (runActive && !pausedNow) lastFrameAt = Date.now();
        if (rainbowT > 0) rainbowT -= dt;
        if (reindeerT > 0) reindeerT -= dt;
        if (moonTapWindowT > 0) { moonTapWindowT -= dt; if (moonTapWindowT <= 0) moonTaps = 0; }
        if (banner) { banner.t += dt; if (banner.t >= banner.dur) banner = null; }
        particles = particles.filter(function (p) { return p.t < p.life; });
        particles.forEach(function (p) {
          p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 420 * dt;
        });

        var dist = state.dist || 0;
        // 彩蛋 2：跑到 1225 米（12·25）→ 圣诞横幅 + 25 金币
        if (state.running && !pausedNow && !crossed1225 && lastDist < 1225 && dist >= 1225) {
          crossed1225 = true;
          addCoins(25);
          showBanner("🎄 12·25 圣诞快乐！🎄", "1225 米纪念奖励：金币 +25", 3.6);
          burst(lastW / 2, 120, 70, PARTY);
          discover("m1225", "1225 米的祝福");
          [659, 784, 988, 1319].forEach(function (f, i) {
            setTimeout(function () { beep(f, 0.2, "triangle", 0.08); }, i * 120);
          });
        }
        // 全程 4219 米 → 烟花（不算独立彩蛋，完赛庆祝）
        if (state.running && !pausedNow && !crossed4219 && lastDist < 4219 && dist >= 4219) {
          crossed4219 = true;
          showBanner("🥇 全程马拉松完赛！🥇", "4219 米，传说中的冒险者", 4);
          burst(lastW / 3, 110, 60, PARTY); burst(lastW * 2 / 3, 90, 60, PARTY);
        }
        lastDist = dist;

        // 彩蛋 4：金币攒到 100 枚 → 金币雨
        var coins = state.coins || 0;
        if (state.running && !pausedNow && coins >= 100 && !coinMarks[100]) {
          coinMarks[100] = true;
          burst(lastW / 2, 60, 80, ["#ffd94d", "#ffe98a", "#ffffff"]);
          if (!discover("coins100", "百枚金币")) flash("🪙 100 枚金币！金币雨！");
        }

        // 彩蛋（附赠）：连续蹲伏 3 秒 → 雪人朋友探头（不计入 7 个正式彩蛋）
        if (duckingNow && state.running && !pausedNow) {
          duckHoldT += dt;
          if (duckHoldT >= 3 && !snowmanShown) {
            snowmanShown = true;
            flash("⛄ 蹲太久啦，雪人朋友来陪你了");
            beep(587, 0.2, "triangle", 0.06);
          }
        }
      },

      /* 每帧绘制：ctx + state = { dist, player, running, W, H, GROUND,
         halo: {x,y}, reducedMotion } */
      draw: function (ctx, state) {
        state = state || {};
        var W = state.W || 900, H = state.H || 360, GROUND = state.GROUND || H * 0.72;
        lastW = W;
        var player = state.player || { x: 130, y: GROUND, ducking: false, runPhase: 0 };
        var now = (typeof performance !== "undefined" ? performance.now() : Date.now()) / 1000;
        var reduced = !!state.reducedMotion;
        reducedKnown = reduced;

        // Q8：每处 save 都配 try/finally restore——绘制中途抛错（老浏览器
        // 缺 ellipse 等）也不许把 shadowBlur/alpha/transform 泄漏进后续帧。
        // 彩虹光环对齐（单一口径）：优先 state.halo 锚点，原样画在锚点
        // 中心，不再叠加 bob、不再从 player.y 推算——app 旧版传的 y 平移
        // player 副本因此不会双重偏移（陪跑队只用 player.x 也不受影响）。
        // 无锚点才回退旧口径 player.y-76-bob（emoji 跑者光环位）。
        // 形状同形（R7-2）：精灵光环是 27×7 圆角矩形环（sprites 同规格、
        // 倾角 -0.03、四层描边 6.5/5.2/3.1/1.1），彩虹环照此几何整圈
        // 盖住绿环只换色——旧椭圆 rx20/ry7.5 套矩形环是双圈，且下缘
        // 多探 4px 进头发。emoji 回退光环为椭圆 rx17/ry6（app 同规格），
        // haloShape:"ellipse" 时切椭圆同形。光环本体压头发是 sprites
        // 锚点口径（判定顶约束），easter 侧不许再放大一圈雪上加霜。
        if (rainbowT > 0) {
          var anchor = isPlainObject(state.halo)
            && isFinite(Number(state.halo.x)) && isFinite(Number(state.halo.y))
            ? { x: Number(state.halo.x), y: Number(state.halo.y) } : null;
          var bob = player.y >= GROUND && !player.ducking
            ? Math.abs(Math.sin(player.runPhase || 0)) * 7 : 0;
          var hx = anchor ? anchor.x : player.x;
          var hy = anchor ? anchor.y : player.y - 76 - bob;
          var ellipseHalo = !anchor || state.haloShape === "ellipse"
            || (isPlainObject(state.halo) && state.halo.shape === "ellipse");
          // 减动效静态单色（R7-1）：色相钉在紫色、无辉光呼吸、无星尘；
          // 正常时色相 100°/s（3.6s 一圈，原 160°/s 频闪感太强）
          var hue = reduced ? 265 : Math.floor((now * 100) % 360);
          ctx.save();
          try {
            ctx.translate(hx, hy);
            if (!ellipseHalo) ctx.rotate(-0.03);
            var ringPath = function () {
              if (ellipseHalo) ellPath(ctx, 0, 0, 17, 6);
              else rrPath(ctx, -13.5, -3.5, 27, 7, 3.5);
            };
            ctx.shadowColor = "hsl(" + hue + ", 90%, 65%)";
            ctx.shadowBlur = reduced ? 0 : 12;
            ringPath();
            ctx.strokeStyle = "hsla(" + hue + ", 90%, 65%, " + (reduced ? 0.3 : 0.38) + ")";
            ctx.lineWidth = ellipseHalo ? 7 : 6.5; ctx.stroke();   // 外辉光（同精灵规格）
            ctx.shadowBlur = 0;
            ringPath();
            ctx.strokeStyle = "rgba(20,24,40,.55)";
            ctx.lineWidth = ellipseHalo ? 7 : 5.2; ctx.stroke();   // 深衬边盖住绿环衬边
            ringPath();
            ctx.strokeStyle = "hsl(" + hue + ", 90%, 65%)";
            ctx.lineWidth = ellipseHalo ? 4.6 : 3.6; ctx.stroke(); // 彩虹芯（略粗于绿芯 3.1/4，整圈覆盖）
            ringPath();
            ctx.strokeStyle = "rgba(255,255,255,.75)";
            ctx.lineWidth = 1.1; ctx.stroke();                     // 高光芯
            // 光环星尘：轨道收回光环平面（中心=锚点、rx23/ry5.5），
            // 最低点 hy+5.5、星尖 ≤hy+8.7 只到发际——旧轨道中心 hy+11、
            // ry16 把星尘甩到脸和肩膀上（R7-2）。减动效整组不画（R7-8：
            // 装饰元素直接省略，不留冻结的五角星阵）。
            if (!reduced) {
              for (var i = 0; i < 5; i++) {
                var a = now * 3 + i * (Math.PI * 2 / 5);
                var front = 0.5 + 0.5 * Math.sin(a); // 轨道前侧星大、后侧星小
                drawSparkle(ctx, Math.cos(a) * 23, Math.sin(a) * 5.5,
                  2.2 + front * 1.1,
                  "hsl(" + ((hue + i * 60) % 360) + ", 90%, 72%)");
              }
            }
          } finally { ctx.restore(); }
        }

        // 陪跑队排布（R5-7 槽位，矢量版按包围盒宽排）：玩家占
        // player.x-26..+26，槽位右缘贴 player.x-28 从玩家往左排：
        // 雪人贴身后、驯鹿在雪人外侧，包围盒互不重叠（留 2px 间隙）。
        // 双人同场竖屏（W<=560）缩号才塞得下：雪人宽 26/驯鹿宽 36，
        // player.x=100 时雪人中心 59（46..72）、驯鹿中心 26（8..44）；
        // 单人保持大号（雪人宽 32/驯鹿宽 46）且不贴边。
        // 半透明绘制：刚越过玩家的障碍从陪跑队后透出来，不被整块盖住。
        var bothCompanions = snowmanShown && reindeerT > 0;
        var narrow = bothCompanions && W <= 560;
        var snowW = narrow ? 26 : 32, snowH = narrow ? 36 : 44;
        var deerW = narrow ? 36 : 46;
        var snowCx = player.x - 28 - snowW / 2;
        var deerCx = snowmanShown
          ? snowCx - snowW / 2 - 2 - deerW / 2
          : player.x - 28 - deerW / 2;
        if (deerCx < deerW / 2 + 4) deerCx = deerW / 2 + 4; // 极窄兜底：不出画
        // 雪人朋友（蹲伏彩蛋触发后本局常驻）：在玩家身后跟跑（身前会与
        // 地面障碍同高，余光里就是个障碍）。先画驯鹿再画雪人，雪人在前层。
        if (reindeerT > 0) {
          var rbob = reduced ? 0 : Math.abs(Math.sin(now * 9)) * 7;
          ctx.save();
          try {
            ctx.globalAlpha = 0.75; // R6-10：刚越过玩家的障碍能从陪跑队后透出来
            drawReindeerVector(ctx, deerCx, GROUND - rbob, deerW, now, reduced);
          } finally { ctx.restore(); }
        }
        if (snowmanShown) {
          ctx.save();
          try {
            ctx.globalAlpha = 0.75; // R6-10：刚越过玩家的障碍能从陪跑队后透出来
            drawSnowmanVector(ctx, snowCx, GROUND, snowH, now, reduced);
          } finally { ctx.restore(); }
        }

        // 粒子（彩纸/烟花/金币雨）
        particles.forEach(function (p) {
          ctx.save();
          try {
            ctx.globalAlpha = Math.max(0, 1 - p.t / p.life);
            ctx.fillStyle = p.color;
            ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
          } finally { ctx.restore(); }
        });

        // 横幅（R6-8 叠罗汉修）：旧版宽 min(560,W-32)（竖屏占舞台宽
        // 94%）、高约 79 逻辑px，排在 flash 之下底边切飞鸟上半身。
        // 新版三收：①宽 ≤78% 舞台（竖屏 437/560，右上月亮区也让开）；
        // ②标题实际约 16.5px、副标题约 11.5px、内边距收到 13，
        // 竖屏高约 54 逻辑px，flash 之下排时底边约 y=168 < 鸟顶约 170，
        // 飞鸟全程可见；flash+横幅合计高约 102 逻辑px ≈ 舞台高 28%。
        // ③state.flashActive 明确为 false 时横幅上移占 flash 槽位
        // （互斥排队，航道全让）；true/不传按 flash 在场保守排其下。
        // 长文案降字号适配（量宽后等比缩字，floor 0.62 倍），不再靠
        // fillText maxWidth 横向压扁字形。减动效不淡入淡出、常亮（R7-1）。
        // cssW 优先 state.cssW，其次量 #game 画布，最后按模式估。
        if (banner) {
          var k = reduced ? 1
            : Math.min(1, banner.t / 0.35, (banner.dur - banner.t) / 0.5);
          var cssW = Number(state.cssW) > 0 ? Number(state.cssW) : 0;
          if (!cssW && typeof document !== "undefined" && document.getElementById) {
            var gameCanvas = document.getElementById("game");
            if (gameCanvas && gameCanvas.clientWidth > 0) cssW = gameCanvas.clientWidth;
          }
          if (!cssW) cssW = W <= 560 ? 378 : 670;
          var ratio = W / Math.max(320, cssW);
          var flashFs = Math.min(34, 20 * ratio, Math.max(12, 15 * ratio));
          var flashY = Math.max(12, 40 * ratio);
          var bannerY = state.flashActive === false
            ? flashY : flashY + flashFs + 26 + 6;
          var bw = Math.min(520, W * 0.78, W - 32);
          var titlePx = Math.max(20, Math.min(28, Math.round(16.5 * ratio)));
          var subPx = Math.max(14, Math.min(18, Math.round(11.5 * ratio)));
          var bh = banner.sub ? titlePx + subPx + 13 : titlePx + 16;
          // 量宽降字号：返回能塞进 maxW 的字号（无 measureText 时原样）
          var fitPx = function (text, px, bold, maxW) {
            if (typeof ctx.measureText !== "function") return px;
            ctx.font = (bold ? "bold " : "") + px + "px sans-serif";
            var w = ctx.measureText(text).width;
            if (!(w > maxW) || !(maxW > 0)) return px;
            return Math.max(Math.round(px * 0.62), Math.floor(px * maxW / w));
          };
          ctx.save();
          try {
            ctx.globalAlpha = Math.max(0, Math.min(1, k));
            ctx.fillStyle = "rgba(10,26,18,.72)";
            rrPath(ctx, W / 2 - bw / 2, bannerY, bw, bh, 14);
            ctx.fill();
            ctx.strokeStyle = "#ffd94d"; ctx.lineWidth = 2.5; ctx.stroke();
            ctx.textAlign = "center";
            var tPx = fitPx(banner.text, titlePx, true, bw - 28);
            ctx.fillStyle = "#fff6d8";
            ctx.font = "bold " + tPx + "px sans-serif";
            ctx.fillText(banner.text, W / 2,
              bannerY + (banner.sub ? titlePx + 4 : bh / 2 + tPx * 0.36));
            if (banner.sub) {
              var sPx = fitPx(banner.sub, subPx, false, bw - 28);
              ctx.fillStyle = "#cfe8d4"; ctx.font = sPx + "px sans-serif";
              ctx.fillText(banner.sub, W / 2, bannerY + titlePx + subPx + 8);
            }
          } finally { ctx.restore(); }
        }
      },

      /* 暂停/恢复时调用（集成方 togglePause 里应转发；清序列缓冲防暂停瞬间补完刷奖。
         没转发时靠 isRunning hook 门控，再没有才靠 update 心跳兜底） */
      onPause: function (v) { pausedNow = v === undefined ? true : !!v; seqBuf = []; seqBeganIdle = false; },
      /* 恢复/继续无尽时调用（R8）：消费 Konami 蓄力——pendingFinish 时输的
         Konami 进无尽段立即生效（rainbowT=30），不必等下一局；无蓄力时
         只是普通恢复。runActive 一并置真（continueEndless 的 onPause(false)
         不置它，update 同步前 canReward 也应正确）。 */
      onResume: function () {
        pausedNow = false; runActive = true; lastFrameAt = Date.now();
        if (rainbowPending) { rainbowPending = false; rainbowT = 30; }
      },

      /* 结算时调用：完赛且发现过任意彩蛋 → 结算小彩蛋提示 */
      onGameOver: function (d) {
        runActive = false; pausedNow = false; duckingNow = false; seqBuf = []; seqBeganIdle = false;
        saveStore(store); // 落盘攒批的 doubleJumpsTotal
        var n = foundCount(store);
        if (d >= 4219 && n >= TOTAL_EGGS) {
          flash("👑 全彩蛋 + 全程完赛，爱丽丝封你为圣诞马拉松之王！");
        }
      },
      /* onGameOver 别名：集成方按 onStart/onEnd 成对调用也可以 */
      onEnd: function (d) { instance.onGameOver(d); },

      discovered: function () { return Object.assign({}, normalizeStore(store).found); },
      resetDiscovered: function () { store.found = {}; saveStore(store); },
      // 供集成方/调试查看的内部状态
      _state: function () {
        return {
          rainbowT: rainbowT, reindeerT: reindeerT,
          doubleJumpsRun: doubleJumpsRun,
          doubleJumpsTotal: store.doubleJumpsTotal,
          banner: banner ? banner.text : null,
          particles: particles.length,
          canReward: canReward(), arisuUsedRun: arisuUsedRun, moonCoinsRun: moonCoinsRun,
          rainbowPending: rainbowPending, seqBeganIdle: seqBeganIdle, seqLen: seqBuf.length,
        };
      },
    };
    return instance;
  }

  global.initEasterEggs = initEasterEggs;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { initEasterEggs: initEasterEggs };
  }
})(typeof window !== "undefined" ? window : globalThis);
