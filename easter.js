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

  function loadStore() {
    try { return JSON.parse(global.localStorage.getItem(STORE_KEY) || "{}"); }
    catch (e) { return {}; }
  }
  function saveStore(s) {
    try { global.localStorage.setItem(STORE_KEY, JSON.stringify(s)); } catch (e) {}
  }

  function initEasterEggs(hooks) {
    hooks = hooks || {};
    var flash = hooks.flash || function () {};
    var beep = hooks.beep || function () {};
    var addCoins = hooks.addCoins || function () {};
    var addStamina = hooks.addStamina || function () {};

    var store = loadStore();
    store.found = store.found || {};
    store.doubleJumpsTotal = store.doubleJumpsTotal || 0;

    // ---- 每局状态（onStart 重置）----
    var rainbowT = 0;          // 彩虹光环剩余秒数
    var reindeerT = 0;         // 驯鹿陪跑剩余秒数
    var banner = null;         // { text, sub, t, dur }
    var particles = [];        // 彩纸/烟花粒子
    var doubleJumpsRun = 0;
    var duckHoldT = 0, duckingNow = false, snowmanShown = false;
    var crossed1225 = false, crossed4219 = false;
    var coinMarks = {};        // 已触发的金币里程碑
    var moonTaps = 0, moonTapWindowT = 0;
    var seqBuf = [];           // 输入序列缓冲
    var lastDist = 0;

    function discover(id, label) {
      if (!store.found[id]) {
        store.found[id] = true; saveStore(store);
        var n = Object.keys(store.found).length;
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
    function triggerKonami() {
      rainbowT = 30;
      if (!discover("konami", "彩虹光环")) flash("🌈 彩虹光环！爱丽丝的力量涌上来了");
      [523, 659, 784, 1047].forEach(function (f, i) {
        setTimeout(function () { beep(f, 0.16, "triangle", 0.07); }, i * 110);
      });
    }

    // ---- 彩蛋 6：键盘输入 arisu → 爱丽丝回应 ----
    function triggerArisu() {
      addStamina(5);
      if (!discover("arisu", "呼唤爱丽丝")) flash("🎮 爱丽丝听见你喊她啦，耐力 +5");
      beep(880, 0.2, "sine", 0.07);
    }

    function onInput(action) {
      if (!action) return;
      seqBuf.push(String(action).toLowerCase());
      if (seqBuf.length > 12) seqBuf.shift();
      var tail = function (seq) {
        if (seqBuf.length < seq.length) return false;
        var off = seqBuf.length - seq.length;
        return seq.every(function (s, i) { return seqBuf[off + i] === s; });
      };
      if (tail(KONAMI)) { seqBuf = []; triggerKonami(); }
      else if (tail(ARISU)) { seqBuf = []; triggerArisu(); }
    }

    // 键盘自监听：方向键/WASD + B/A + 字母（不拦截、不 preventDefault，
    // 与 app.js 自己的按键处理互不影响；↑ 会顺带触发跳跃，属预期行为）
    if (typeof global.addEventListener === "function" && global.document) {
      global.addEventListener("keydown", function (e) {
        var map = {
          ArrowUp: "up", KeyW: "up", ArrowDown: "down", KeyS: "down",
          ArrowLeft: "left", KeyA: "a", ArrowRight: "right", KeyD: "right",
          KeyB: "b", KeyR: "r", KeyI: "i", KeyU: "u",
        };
        // 注意：KeyA 同时是 Konami 的 A 和 arisu 的首字母，按 "a" 喂入两边都成立
        if (map[e.code]) onInput(map[e.code]);
      });
    }

    return {
      /* 每局开始调用：重置本局彩蛋状态 */
      onStart: function () {
        rainbowT = 0; reindeerT = 0; banner = null; particles = [];
        doubleJumpsRun = 0; duckHoldT = 0; snowmanShown = false;
        crossed1225 = false; crossed4219 = false; coinMarks = {};
        moonTaps = 0; lastDist = 0;
        // 彩蛋 7：圣诞节当天开跑 → 节日横幅（每年只发现一次）
        var now = new Date();
        if (now.getMonth() === 11 && now.getDate() === 25) {
          showBanner("🎄 圣诞快乐！🎄", "今天跑马拉松的都是勇者", 3);
          discover("christmas-day", "圣诞节当天");
        }
      },

      /* 跳跃时调用，jumps = 本次是第几段跳（1 或 2） */
      onJump: function (jumps) {
        if (jumps !== 2) return;
        doubleJumpsRun++;
        store.doubleJumpsTotal++; saveStore(store);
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
        // 月亮在 draw() 里画于 (W-90, 58) 附近
        if (Math.abs(x - (W - 70)) < 55 && y < 95) {
          moonTaps++; moonTapWindowT = 4;
          if (moonTaps >= 5) {
            moonTaps = 0;
            addCoins(12);
            burst(W - 70, 55, 42, PARTY);
            if (!discover("moon", "月亮的礼物")) flash("🌕 月亮掉下 12 枚金币！");
          } else {
            beep(990 + moonTaps * 60, 0.09, "sine", 0.04);
          }
        }
      },

      /* 每帧调用：dt 秒，state = { dist, coins, running, player } */
      update: function (dt, state) {
        state = state || {};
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
        if (state.running && !crossed1225 && lastDist < 1225 && dist >= 1225) {
          crossed1225 = true;
          addCoins(25);
          showBanner("🎄 12·25 圣诞快乐！🎄", "1225 米纪念奖励：金币 +25", 3.6);
          burst(450, 120, 70, PARTY);
          discover("m1225", "1225 米的祝福");
          [659, 784, 988, 1319].forEach(function (f, i) {
            setTimeout(function () { beep(f, 0.2, "triangle", 0.08); }, i * 120);
          });
        }
        // 全程 4219 米 → 烟花（不算独立彩蛋，完赛庆祝）
        if (state.running && !crossed4219 && lastDist < 4219 && dist >= 4219) {
          crossed4219 = true;
          showBanner("🥇 全程马拉松完赛！🥇", "4219 米，传说中的冒险者", 4);
          burst(300, 110, 60, PARTY); burst(600, 90, 60, PARTY);
        }
        lastDist = dist;

        // 彩蛋 4：金币攒到 100 枚 → 金币雨
        var coins = state.coins || 0;
        if (state.running && coins >= 100 && !coinMarks[100]) {
          coinMarks[100] = true;
          burst(450, 60, 80, ["#ffd94d", "#ffe98a", "#ffffff"]);
          if (!discover("coins100", "百枚金币")) flash("🪙 100 枚金币！金币雨！");
        }

        // 彩蛋（附赠）：连续蹲伏 3 秒 → 雪人朋友探头（不计入 7 个正式彩蛋）
        if (duckingNow && state.running) {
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
        var player = state.player || { x: 130, y: GROUND, ducking: false, runPhase: 0 };
        var now = (typeof performance !== "undefined" ? performance.now() : Date.now()) / 1000;

        // 彩虹光环：盖在原浅绿光环位置（player.y-76-bob，与 app.js 一致）
        if (rainbowT > 0) {
          var bob = player.y >= GROUND && !player.ducking
            ? Math.abs(Math.sin(player.runPhase || 0)) * 7 : 0;
          var hue = Math.floor((now * 160) % 360);
          ctx.save();
          ctx.strokeStyle = "hsl(" + hue + ", 90%, 65%)";
          ctx.lineWidth = 6;
          ctx.shadowColor = "hsl(" + hue + ", 90%, 65%)";
          ctx.shadowBlur = 16;
          ctx.beginPath();
          ctx.ellipse(player.x, player.y - 76 - bob, 20, 7.5, 0, 0, Math.PI * 2);
          ctx.stroke();
          // 光环星尘
          ctx.shadowBlur = 0;
          ctx.font = "15px serif";
          for (var i = 0; i < 5; i++) {
            var a = now * 3 + i * (Math.PI * 2 / 5);
            ctx.fillText("✨", player.x + Math.cos(a) * 34 - 7,
              player.y - 58 - bob + Math.sin(a) * 16);
          }
          ctx.restore();
        }

        // 驯鹿陪跑：跟在玩家身后偏下，跑动起伏 + 鼻子发光
        if (reindeerT > 0) {
          var rbob = Math.abs(Math.sin(now * 9)) * 9;
          ctx.save();
          ctx.font = "46px serif";
          ctx.fillText("🦌", player.x - 96, GROUND - rbob);
          ctx.fillStyle = "rgba(255,70,70,.9)";
          ctx.beginPath();
          ctx.arc(player.x - 96 + 40, GROUND - rbob - 34, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        // 雪人朋友（蹲伏彩蛋触发后本局常驻）
        if (snowmanShown) {
          ctx.font = "38px serif";
          ctx.fillText("⛄", player.x + 58, GROUND);
        }

        // 粒子（彩纸/烟花/金币雨）
        particles.forEach(function (p) {
          ctx.save();
          ctx.globalAlpha = Math.max(0, 1 - p.t / p.life);
          ctx.fillStyle = p.color;
          ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
        });

        // 横幅：淡入淡出 + 轻微缩放感
        if (banner) {
          var k = Math.min(1, banner.t / 0.35, (banner.dur - banner.t) / 0.5);
          ctx.save();
          ctx.globalAlpha = Math.max(0, k);
          ctx.fillStyle = "rgba(10,26,18,.72)";
          var bw = 560, bh = banner.sub ? 96 : 68;
          ctx.beginPath();
          if (ctx.roundRect) ctx.roundRect(W / 2 - bw / 2, 78, bw, bh, 18);
          else ctx.rect(W / 2 - bw / 2, 78, bw, bh);
          ctx.fill();
          ctx.strokeStyle = "#ffd94d"; ctx.lineWidth = 3; ctx.stroke();
          ctx.textAlign = "center";
          ctx.fillStyle = "#fff6d8";
          ctx.font = "bold 32px sans-serif";
          ctx.fillText(banner.text, W / 2, 78 + 44);
          if (banner.sub) {
            ctx.fillStyle = "#cfe8d4"; ctx.font = "17px sans-serif";
            ctx.fillText(banner.sub, W / 2, 78 + 74);
          }
          ctx.restore();
        }
      },

      /* 结算时调用：完赛且发现过任意彩蛋 → 结算小彩蛋提示 */
      onGameOver: function (d) {
        var n = Object.keys(store.found).length;
        if (d >= 4219 && n >= TOTAL_EGGS) {
          flash("👑 全彩蛋 + 全程完赛，爱丽丝封你为圣诞马拉松之王！");
        }
      },

      discovered: function () { return Object.assign({}, store.found); },
      resetDiscovered: function () { store.found = {}; saveStore(store); },
      // 供集成方/调试查看的内部状态
      _state: function () {
        return {
          rainbowT: rainbowT, reindeerT: reindeerT,
          doubleJumpsRun: doubleJumpsRun,
          doubleJumpsTotal: store.doubleJumpsTotal,
          banner: banner ? banner.text : null,
          particles: particles.length,
        };
      },
    };
  }

  global.initEasterEggs = initEasterEggs;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { initEasterEggs: initEasterEggs };
  }
})(typeof window !== "undefined" ? window : globalThis);
