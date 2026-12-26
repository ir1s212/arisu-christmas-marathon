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
 *      eggs.draw(ctx, { dist, player, running, W, H, GROUND });
 *    gameOver() 里加：                  eggs.onGameOver(d);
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
      for (var i = 0; i < n; i++) {
        var a = Math.random() * Math.PI * 2, sp = 60 + Math.random() * 260;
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

      /* 彩蛋 5：点月亮。集成方在 canvas pointerdown 时转发坐标（画布坐标系） */
      onCanvasTap: function (x, y, W) {
        if (!canReward()) return; // 未开局/暂停点月亮不发金币（也不计数）
        // 月亮在 draw() 里画于 (W-90, 58) 附近
        if (Math.abs(x - (W - 70)) < 55 && y < 95) {
          moonTaps++; moonTapWindowT = 4;
          if (moonTaps >= 5) {
            moonTaps = 0;
            var grant = Math.min(12, 12 - moonCoinsRun); // 每局上限 12 枚
            if (grant > 0) {
              moonCoinsRun += grant;
              addCoins(grant);
              burst(W - 70, 55, 42, PARTY);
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

      /* 每帧绘制：ctx + state = { dist, player, running, W, H, GROUND } */
      draw: function (ctx, state) {
        state = state || {};
        var W = state.W || 900, H = state.H || 360, GROUND = state.GROUND || H * 0.72;
        lastW = W;
        var player = state.player || { x: 130, y: GROUND, ducking: false, runPhase: 0 };
        var now = (typeof performance !== "undefined" ? performance.now() : Date.now()) / 1000;

        // Q8：每处 save 都配 try/finally restore——绘制中途抛错（老浏览器
        // 缺 ellipse 等）也不许把 shadowBlur/alpha/transform 泄漏进后续帧。
        // 彩虹光环：盖在原浅绿光环位置（player.y-76-bob，与 app.js 一致）
        if (rainbowT > 0) {
          var bob = player.y >= GROUND && !player.ducking
            ? Math.abs(Math.sin(player.runPhase || 0)) * 7 : 0;
          var hue = Math.floor((now * 160) % 360);
          ctx.save();
          try {
            ctx.strokeStyle = "hsl(" + hue + ", 90%, 65%)";
            ctx.lineWidth = 6;
            ctx.shadowColor = "hsl(" + hue + ", 90%, 65%)";
            ctx.shadowBlur = 16;
            ctx.beginPath();
            if (ctx.ellipse) {
              ctx.ellipse(player.x, player.y - 76 - bob, 20, 7.5, 0, 0, Math.PI * 2);
            } else {
              // ellipse 回退（Q8，与 app 光环同口径）：压扁的圆弧凑椭圆；
              // 路径在变换下建成，restore 后描边线宽恢复均匀
              ctx.save();
              try {
                ctx.translate(player.x, player.y - 76 - bob);
                ctx.scale(1, 7.5 / 20);
                ctx.arc(0, 0, 20, 0, Math.PI * 2);
              } finally { ctx.restore(); }
            }
            ctx.stroke();
            // 光环星尘
            ctx.shadowBlur = 0;
            ctx.font = "15px serif";
            for (var i = 0; i < 5; i++) {
              var a = now * 3 + i * (Math.PI * 2 / 5);
              ctx.fillText("✨", player.x + Math.cos(a) * 34 - 7,
                player.y - 58 - bob + Math.sin(a) * 16);
            }
          } finally { ctx.restore(); }
        }

        // 陪跑队排布（R5-7）：玩家字形占 player.x-26..+26，身后可用宽
        // 竖屏（player.x=100）只有约 74px、横屏（130）约 104px。旧排布
        // 驯鹿 max(2, player.x-128) 两种模式都 x=2 贴死左边缘、与雪人
        // 字形重叠 12px。改按槽位从玩家往左排：雪人贴玩家身后、驯鹿在
        // 雪人外侧，字形盒互不重叠（留 2px 搭边，emoji 本身有内边距）；
        // 双人同场竖屏缩号（驯鹿 38/雪人 30）才塞得下，单人保持原号
        // 且不再贴边（竖屏单驯鹿 x=26、单雪人 x=36；横屏 56/66）。
        // 半透明绘制：刚越过玩家的障碍从陪跑队后透出来，不被整块盖住。
        var bothCompanions = snowmanShown && reindeerT > 0;
        var snowSize = bothCompanions && W <= 560 ? 30 : 36;
        var deerSize = bothCompanions && W <= 560 ? 38 : 46;
        var snowX = player.x - 28 - snowSize;
        var deerX = snowmanShown ? snowX - deerSize + 2 : player.x - 28 - deerSize;
        if (deerX < 6) deerX = 6; // 极窄兜底：宁可与雪人搭边也不出画
        // 雪人朋友（蹲伏彩蛋触发后本局常驻）：在玩家身后跟跑（身前会与
        // 地面障碍同 emoji、同高度，余光里就是个障碍）。先画驯鹿再画
        // 雪人，雪人在前层。
        if (reindeerT > 0) {
          var rbob = Math.abs(Math.sin(now * 9)) * 9;
          ctx.save();
          try {
            ctx.globalAlpha = 0.9;
            ctx.font = deerSize + "px serif";
            ctx.fillText("🦌", deerX, GROUND - rbob);
            ctx.fillStyle = "rgba(255,70,70,.9)";
            ctx.beginPath();
            ctx.arc(deerX + deerSize - 6, GROUND - rbob - deerSize * 0.74, 4.5, 0, Math.PI * 2);
            ctx.fill();
          } finally { ctx.restore(); }
        }
        if (snowmanShown) {
          ctx.save();
          try {
            ctx.globalAlpha = 0.9;
            ctx.font = snowSize + "px serif";
            ctx.fillText("⛄", snowX, GROUND);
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

        // 横幅：淡入淡出。R5-8 三修：①位置不压 flash——按 app.js flash
        // 同公式（flashY=max(12,40*ratio)、高 fs+26，ratio=W/cssW）算出
        // flash 底边，横幅顶在其下 8px 起（竖屏约 y=115，旧 y=78 与
        // flash 重叠 20 实际px）；cssW 优先 state.cssW，其次量 #game
        // 画布，最后按模式估（竖屏 378/横屏 670）。②字号按实际像素
        // 反算：标题目标实际约 20px、副标题约 12.5px（旧副标题竖屏
        // 实际 10.8px 低于可读线，桌面又涨到 25px+）。③高度随字号收
        // （竖屏约 79 逻辑px，旧 96 占舞台高 27%）。
        if (banner) {
          var k = Math.min(1, banner.t / 0.35, (banner.dur - banner.t) / 0.5);
          var cssW = Number(state.cssW) > 0 ? Number(state.cssW) : 0;
          if (!cssW && typeof document !== "undefined" && document.getElementById) {
            var gameCanvas = document.getElementById("game");
            if (gameCanvas && gameCanvas.clientWidth > 0) cssW = gameCanvas.clientWidth;
          }
          if (!cssW) cssW = W <= 560 ? 378 : 670;
          var ratio = W / Math.max(320, cssW);
          var flashFs = Math.min(34, 20 * ratio, Math.max(12, 15 * ratio));
          var bannerY = Math.max(12, 40 * ratio) + flashFs + 26 + 8;
          var bw = Math.min(560, W - 32);
          var titlePx = Math.max(22, Math.min(30, Math.round(20 * ratio)));
          var subPx = Math.max(15, Math.min(19, Math.round(12.5 * ratio)));
          var bh = banner.sub ? titlePx + subPx + 30 : titlePx + 28;
          ctx.save();
          try {
            ctx.globalAlpha = Math.max(0, k);
            ctx.fillStyle = "rgba(10,26,18,.72)";
            ctx.beginPath();
            if (ctx.roundRect) ctx.roundRect(W / 2 - bw / 2, bannerY, bw, bh, 18);
            else ctx.rect(W / 2 - bw / 2, bannerY, bw, bh);
            ctx.fill();
            ctx.strokeStyle = "#ffd94d"; ctx.lineWidth = 3; ctx.stroke();
            ctx.textAlign = "center";
            ctx.fillStyle = "#fff6d8";
            ctx.font = "bold " + titlePx + "px sans-serif";
            ctx.fillText(banner.text, W / 2, bannerY + titlePx + 10, bw - 24);
            if (banner.sub) {
              ctx.fillStyle = "#cfe8d4"; ctx.font = subPx + "px sans-serif";
              ctx.fillText(banner.sub, W / 2, bannerY + titlePx + subPx + 20, bw - 24);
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
