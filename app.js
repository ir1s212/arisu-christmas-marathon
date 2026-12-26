"use strict";
// 爱丽丝的圣诞马拉松：跑酷 + 耐力 + 道具 + 里程碑宝箱 + 积分升级，零依赖。
const $ = (id) => document.getElementById(id);
const REDUCED_MOTION = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const canvas = $("game"), ctx = canvas.getContext("2d");
// 竖屏裁视野（W560）：窄竖屏逻辑宽 900→560 换缩放，玩家 21.8px→35px；横屏/桌面仍 900。
// 与 style.css 的约定（伙伴配 CSS 时按此）：
//   · <html>、#game-shell、#stage-wrap 上切换 class "portrait-narrow"（W=560 时有，W=900 时无）
//   · <html> 内联 CSS 变量 --game-w / --game-h（无单位数 560|900 / 360），CSS 可写 aspect-ratio: var(--game-w) / var(--game-h)
//   · canvas.dataset.logicalWidth = "560" | "900"
let W = 900;
const H = 360, GROUND = H * 0.72;
let viewportReady = false; // 游戏状态声明初始化前不碰 player/invulnT（TDZ）
function isPortraitNarrow() {
  return typeof matchMedia === "function" && matchMedia("(orientation: portrait) and (max-width: 600px)").matches;
}
function toggleClass(el, name, on) {
  try { if (el && el.classList && el.classList.toggle) el.classList.toggle(name, !!on); } catch (e) {}
}
let lastViewportInvulnAt = -1e9; // 切换无敌冷却（防横跳断点链式刷无敌，Q6）
function applyViewportWidth() {
  const newW = isPortraitNarrow() ? 560 : 900;
  const changed = newW !== W;
  const oldW = W, oldPlayerX = (viewportReady && player) ? player.x : (oldW === 560 ? 100 : 130); // viewportReady 先判，避开 player 的 TDZ
  W = newW;
  const narrow = W === 560;
  try {
    const root = document.documentElement;
    if (root && root.style && root.style.setProperty) {
      root.style.setProperty("--game-w", String(W));
      root.style.setProperty("--game-h", String(H));
    }
    toggleClass(root, "portrait-narrow", narrow);
  } catch (e) {}
  toggleClass($("game-shell"), "portrait-narrow", narrow);
  toggleClass($("stage-wrap"), "portrait-narrow", narrow);
  try { canvas.dataset = canvas.dataset || {}; canvas.dataset.logicalWidth = String(W); } catch (e) {}
  if (changed && viewportReady) {
    if (player) player.x = narrow ? 100 : 130; // 竖屏玩家左移，前方视野 430→460px 补预警
    // 实体按比例重排（Q6/R4-4）：以玩家为锚、距玩家距离按新旧逻辑宽比例映射，
    // 障碍/道具/金币不瞬移进画面、不消失到画外，到达节奏同比缩放。
    const ratio = newW / oldW, anchor = player ? player.x : oldPlayerX;
    const remap = (list) => { if (list) list.forEach((e) => { e.x = anchor + (e.x - oldPlayerX) * ratio; }); };
    remap(obstacles); remap(items); remap(coinList); remap(floaters);
    if (lastSpawnTravel) lastSpawnTravel *= ratio;
    // 暂停中切换也给无敌（恢复瞬间障碍可能正压新 x）；2s 冷却防横跳链式刷无敌。
    // invulnT 只在 update 里衰减，暂停时给的无敌会留到恢复后生效。
    const nowMs = performance.now();
    if ((running || pendingFinish) && nowMs - lastViewportInvulnAt >= 2000) {
      lastViewportInvulnAt = nowMs;
      invulnT = Math.max(invulnT || 0, 0.3);
    }
  }
  return changed;
}
function fitCanvas() {
  const cssW = canvas.clientWidth || W;
  // backing 总宽封顶 1920（Q13）：cssW 逻辑等效封顶，超宽屏/DPR2 不再出 5120px backing
  const scale = Math.min(2, (window.devicePixelRatio || 1)) * cssW / W;
  const capped = Math.min(scale, 1920 / W);
  const w = Math.round(W * capped), h = Math.round(H * capped);
  if (canvas.width === w && canvas.height === h) { ctx.setTransform(capped, 0, 0, capped, 0, 0); return; }
  canvas.width = w; canvas.height = h;
  ctx.setTransform(capped, 0, 0, capped, 0, 0);
}
function onViewportResize() {
  // 立即切换不防抖（Q6/R4-4）：CSS 媒体查询即时生效，JS 迟到 100ms 就是 100ms 拉伸帧；
  // applyViewportWidth 只在 W 真变时重排实体，fitCanvas 尺寸没变时早退，拖窗口连发也便宜。
  applyViewportWidth(); fitCanvas();
  if (viewportReady) draw(); // fitCanvas 改 backing 会清空画布，立即重绘防一帧空白/拉伸
}
if (typeof addEventListener === "function") {
  addEventListener("resize", onViewportResize);
  addEventListener("orientationchange", onViewportResize);
}
applyViewportWidth();
fitCanvas();

// ---- 存档：最佳成绩 / 里程积分 / 升级等级 ----
const UP_MAX = { stamina: 10, speed: 8, luck: 5 };
let save = { best: 0, points: 0, runs: 0, bestEndless: 0, bestTime: 0, up: { stamina: 0, speed: 0, luck: 0 } };
try {
  const raw = JSON.parse(localStorage.getItem("arisu-marathon") || "{}");
  const clampNum = (v, max) => Math.min(max, Math.max(0, Math.floor(Number(v) || 0)));
  save.best = clampNum(raw.best, 4219); save.points = clampNum(raw.points, 999999);
  save.runs = clampNum(raw.runs, 999999); save.bestEndless = clampNum(raw.bestEndless, 999999);
  const bt = Number(raw.bestTime); // 最佳完赛用时（秒，保留小数；0=未完赛）
  save.bestTime = isFinite(bt) && bt > 0 ? Math.min(99999, bt) : 0;
  if (raw.up && typeof raw.up === "object") ["stamina","speed","luck"].forEach((k) => { save.up[k] = clampNum(raw.up[k], UP_MAX[k]); });
} catch (e) {}
function persist() { try { localStorage.setItem("arisu-marathon", JSON.stringify(save)); return true; } catch (e) { return false; } }

// ---- 游戏状态 ----
let running = false, paused = false, lastTs = 0, rafId = 0, lastScore = null;
// ---- 音效（WebAudio 合成，无音频文件）----
let audioCtx = null, soundOn = !(typeof ArisuMusic !== "undefined" && ArisuMusic.isMuted()), lastCoinBeep = 0;
function beep(freq, dur, type, vol) {
  if (!soundOn) return;
  try {
    if (audioCtx && audioCtx.state === "closed") audioCtx = null; // 共享 ctx 被系统关闭后自愈重取，不永久哑火
    audioCtx = audioCtx || (typeof ArisuMusic !== "undefined" && ArisuMusic.getContext ? ArisuMusic.getContext() : new (window.AudioContext || window.webkitAudioContext)());
    if (!audioCtx || audioCtx.state === "closed") { audioCtx = null; return; }
    if (audioCtx.state === "suspended") audioCtx.resume();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type || "sine"; o.frequency.value = freq;
    g.gain.setValueAtTime(vol || 0.08, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
    o.connect(g).connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + dur);
  } catch (e) { audioCtx = null; } // 出错丢弃缓存，下次 beep 重新取 ctx
}
let dist, coins, stamina, speed, player, obstacles, items, coinList, spawnT, itemT, coinT;
let shield, magnetT, burstT, skateT, hatT, combo, comboT, bestCombo, hits, milestonesHit, shake, flashText, flashT, flashKind;
let invulnT, hitFlashT, floaters, duckHeld, nextKind, nextRoll, lastKind, lastRoll, lastSpawnTravel, seenBird, seenSnow;
let runTime, finishTime, finished4219, endless, pendingFinish, itemsSinceDrink, magnetCoins, drinksRun, skateSmashesRun;
let jumpBufferT, flashQueue, flashPrio, showTutorial, curSpeedNow, lastCoinFloaterAt, lastAnnounceAt;
// 分段落账：冲线即结 4219 段（finishSnapshot 为判定快照，finishSettlement 为已落账明细），
// 无尽段死亡时只结增量；finalized 防整局重复落账。
let finishSnapshot, finishSettlement, finalized;
let duckCostTaught = false; // 蹲伏 ×1.4 代价教学：每页会话首次蹲下 flash 告知一次
const DRINK_STAMINA = 15, DRINK_PITY = 4, HIT_DAMAGE = 19; // R9 校准：保底 4 次判定必出低空饮料后，饮料 18→15、撞击 18→19（完美 ≥93% 且 0.10 在 10–15%，见 balance-sim）
// duckHeld 按输入源分开计数：松开任一源不取消其他源的下蹲（键盘/按钮/下滑互不 clobber）
const duckSources = { keyboard: false, button: false, swipe: false };
// duck 释放定时器同样分源：click-duck 的 button 释放与 swipe 释放互不 clearTimeout（M4）
const duckTimers = { button: null, swipe: null };
function scheduleDuckRelease(source, ms) {
  clearTimeout(duckTimers[source]);
  duckTimers[source] = setTimeout(() => { duckTimers[source] = null; setDuck(false, source); }, ms);
}
function clearDuckTimers() {
  clearTimeout(duckTimers.button); clearTimeout(duckTimers.swipe);
  duckTimers.button = duckTimers.swipe = null;
}
// 宝箱：500 小宝箱照顾新手，3600 小补给垫最后一段，4219 终点宝箱耐力改金币（冲线帧耐力无用）
const CHESTS = [
  { m: 500, st: 10, coins: 5 }, { m: 1000, st: 15, coins: 10 }, { m: 2000, st: 15, coins: 10 },
  { m: 3000, st: 15, coins: 10 }, { m: 3600, st: 12, coins: 5 }, { m: 4219, st: 0, coins: 30 },
];
const MILESTONES = CHESTS.map((c) => c.m);

function maxStamina() { return 100 + save.up.stamina * 15; }
function baseSpeed() { return 330 + save.up.speed * 18; }
function itemChance() { return Math.min(0.24, 0.14 + save.up.luck * 0.02); }

function reset() {
  clearDuckTimers();
  dist = 0; coins = 0; stamina = maxStamina(); speed = baseSpeed(); curSpeedNow = speed;
  player = { x: W === 560 ? 100 : 130, y: GROUND, vy: 0, jumps: 0, ducking: false, runPhase: 0 };
  obstacles = []; items = []; coinList = [];
  spawnT = 0.9; itemT = 3.5; coinT = 1.2;
  shield = false; magnetT = 0; burstT = 0; skateT = 0; hatT = 0;
  combo = 0; comboT = 0; bestCombo = 0; hits = 0;
  milestonesHit = new Set(); shake = 0; flashText = ""; flashT = 0; flashKind = "good";
  flashQueue = []; flashPrio = 0; lastAnnounceAt = 0; lastCoinFloaterAt = 0;
  invulnT = 0; hitFlashT = 0; floaters = []; jumpBufferT = 0;
  runTime = 0; finishTime = 0; finished4219 = false; endless = false; pendingFinish = false;
  finishSnapshot = null; finishSettlement = null; finalized = false;
  itemsSinceDrink = 0; magnetCoins = 0; drinksRun = 0; skateSmashesRun = 0;
  showTutorial = save.runs < 3 && save.best < 1000; // 教学提示只在前 3 局（老玩家 best≥1000 直接免）
  clearDuck();
  lastKind = null; lastRoll = 0; lastSpawnTravel = 0; seenBird = false; seenSnow = false; rollNextKind();
  egg("onDuck", false);
}
// 预抽下一个障碍类型；雪球的 roll 速度同步预抽，spawnInterval 才能按真实迎面速度算到达间隔
function rollNextKind() {
  nextKind = rollKind();
  nextRoll = nextKind === "snow" ? 90 + Math.random() * 80 : 0;
}

function doJump() {
  player.vy = player.jumps === 0 ? -880 : -760; player.jumps++; player.ducking = false;
  egg("onDuck", false); egg("onJump", player.jumps);
  beep(player.jumps === 1 ? 520 : 700, 0.12, "triangle", 0.05);
}
function jump() {
  if (!running || paused) return;
  if (player.jumps < 2) doJump();
  else jumpBufferT = 0.12; // 跳跃缓冲：落地前 120ms 按跳，落地即跳
}
// duckSources 分源计数，duckHeld = 任一源按住；player.ducking = 生效状态
function applyDuck() {
  duckHeld = duckSources.keyboard || duckSources.button || duckSources.swipe;
  if (!player) return;
  if (duckHeld && player.y < GROUND - 1) player.vy = Math.max(player.vy, 900); // 空中快速下落
  else if (duckHeld && player.vy < 0) player.vy = 0; // 贴地按 ↓ 取消刚起跳的上升速度（下滑躲鸟不先跳）
  player.ducking = duckHeld && player.y >= GROUND - 1;
  if (player.ducking) teachDuckCost();
  egg("onDuck", player.ducking);
}
// 蹲伏代价教学（T12）：首次蹲下告知 ×1.4 消耗，info 优先级排队不丢弃
function teachDuckCost() {
  if (duckCostTaught) return;
  duckCostTaught = true;
  flash("🦆 蹲着跑更耗耐力（×1.4），躲过飞鸟就站起来", "info");
}
function setDuck(v, source) {
  source = source || "keyboard";
  if (v && (!running || paused)) return; // 暂停/未开局不许快速下落（松开清理永远允许）
  if (v && duckTimers[source]) { clearTimeout(duckTimers[source]); duckTimers[source] = null; } // 重新按住取消本源待释放
  duckSources[source] = !!v;
  applyDuck();
}
function clearDuck() {
  clearDuckTimers();
  duckSources.keyboard = duckSources.button = duckSources.swipe = false;
  duckHeld = false;
  if (player) player.ducking = false;
  egg("onDuck", false);
}

addEventListener("keydown", (e) => {
  const onButton = e.target && e.target.closest && e.target.closest("button,input");
  // 空格不劫持按钮焦点：焦点在按钮上时空格走按钮原生激活（暂停/音效/全屏都能键盘操作）
  if (e.code === "Space" && onButton) return;
  if (!running && onButton && e.code !== "ArrowUp") return;
  // 完赛结算防误触（M2）：pendingFinish 时空格/↑ 不重开（Konami 的 ↑ 也不许踹掉无尽选择），
  // 只能点「继续无尽模式」/「再跑一次！」显式二选一
  if (pendingFinish && (e.code === "Space" || e.code === "ArrowUp")) { e.preventDefault(); return; }
  if ((e.code === "Space" || e.code === "ArrowUp") && !e.repeat) { e.preventDefault(); running ? jump() : start(); }
  if (e.code === "ArrowDown") { e.preventDefault(); if (!e.repeat) setDuck(true, "keyboard"); }
  if (e.code === "KeyP" && !e.repeat) togglePause();
});
addEventListener("keyup", (e) => { if (e.code === "ArrowDown") setDuck(false, "keyboard"); });
// 画布指针：pointerdown 立即起跳（零延迟）；同一次触摸短时内下滑判定为 duck 并返还这次跳跃；
// 点月亮区域只转发彩蛋不跳；只认主指针 + 左键，右键/第二指不误跳
let activePointer = null;
let tapRipples = []; // canvas 按下反馈（R4-13）：点按处涟漪，点了没跳也看得见游戏收到
canvas.addEventListener("pointerdown", (e) => {
  if (e.isPrimary === false) return;
  if (e.button !== undefined && e.button !== 0) return;
  const r = canvas.getBoundingClientRect();
  const cx = (e.clientX - r.left) / r.width * W, cy = (e.clientY - r.top) / r.height * H;
  tapRipples.push({ x: cx, y: cy, t: performance.now() });
  if (!running || paused) draw(); // 非跑动时没有循环重绘，手动刷一帧让涟漪立刻可见
  const onMoon = Math.abs(cx - (W - 70)) < 55 && cy < 95; // 与 easter.js 月亮判定区一致
  if (running && !paused) egg("onCanvasTap", cx, cy, W); // 彩蛋转发门控：暂停/未开局不给奖励
  activePointer = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), jumpsBefore: player ? player.jumps : 0, jumped: false, swiped: false };
  if (!running || paused || onMoon) return;
  activePointer.jumped = player.jumps < 2;
  jump(); // 立即起跳，无人为延迟；双击即二段跳
});
canvas.addEventListener("pointermove", (e) => {
  if (!activePointer || e.pointerId !== activePointer.id || activePointer.swiped) return;
  const dx = e.clientX - activePointer.x, dy = e.clientY - activePointer.y;
  // 移动阈值 + 方向判定：下滑 >12px 且纵向占主导（dy > 1.5|dx|）= 躲避手势。
  // 阈值 24→12（R4-13）：更早判定、更早取消 pointerdown 误触跳的上升，
  // 下滑躲鸟先升的位移约减半（setDuck 空中快速下落随即接管）。
  if (dy > 12 && dy > Math.abs(dx) * 1.5) {
    activePointer.swiped = true;
    jumpBufferT = 0; // 下滑躲避无条件清跳跃缓冲：落地不许被之前的缓冲弹起来撞鸟（M12）
    if (activePointer.jumped && performance.now() - activePointer.t < 300) {
      player.jumps = activePointer.jumpsBefore; // 返还被下滑手势误触的跳跃（含二段跳）
    }
    setDuck(true, "swipe"); // 空中快速下落 + 落地蹲，手指抬起后保持 400ms 再站（只清 swipe 源定时器）
  }
});
function endPointer(e) {
  if (!activePointer || e.pointerId !== activePointer.id) return;
  if (activePointer.swiped) scheduleDuckRelease("swipe", 400);
  activePointer = null;
}
canvas.addEventListener("pointerup", endPointer);
canvas.addEventListener("pointercancel", endPointer);
$("jump-btn").addEventListener("pointerdown", (e) => { if (e.button !== undefined && e.button !== 0) return; e.preventDefault(); if (pendingFinish) return; running ? jump() : start(); }); // pendingFinish 跳跃键不重开（M2）
$("duck-btn").addEventListener("pointerdown", (e) => { if (e.button !== undefined && e.button !== 0) return; e.preventDefault(); setDuck(true, "button"); });
$("duck-btn").addEventListener("pointerup", () => setDuck(false, "button"));
$("duck-btn").addEventListener("pointerleave", () => setDuck(false, "button"));
$("duck-btn").addEventListener("pointercancel", () => setDuck(false, "button"));
// 键盘激活（click 且 detail=0）：pointerdown 已处理鼠标/触摸，click 只补键盘回车/空格
$("jump-btn").addEventListener("click", (e) => { if (e.detail === 0 && !pendingFinish) running ? jump() : start(); });
$("duck-btn").addEventListener("click", (e) => {
  if (e.detail !== 0) return;
  setDuck(true, "button"); scheduleDuckRelease("button", 500);
});
$("start-btn").addEventListener("click", start);
// 工具按钮状态刷 DOM（文案 + aria + 状态类），初始化/暂停/静音切换都走这里，防状态反转
function syncToolButtons() {
  const pb = $("pause-btn"), sb = $("sound-btn");
  if (pb) {
    pb.textContent = paused ? "▶ 继续" : "⏸ 暂停";
    pb.setAttribute("aria-label", paused ? "继续" : "暂停");
    if (pb.classList) pb.classList.toggle("is-paused", !!paused);
  }
  if (sb) {
    sb.textContent = soundOn ? "🔊 音效开" : "🔇 音效关";
    sb.setAttribute("aria-label", soundOn ? "音效开，点击静音" : "音效关，点击取消静音");
    if (sb.classList) sb.classList.toggle("is-muted", !soundOn);
  }
}
function togglePause() {
  if (!running) return;
  paused = !paused;
  if (paused) clearDuck(); // 进暂停清全部下蹲源，防后台松手后 duckHeld 卡死
  egg("onPause", paused);
  syncToolButtons();
  if (!paused) { lastTs = performance.now(); loopAcc = 0; if (typeof startMusic === "function") startMusic(); scheduleLoop(); }
  else { if (typeof stopMusic === "function") stopMusic(); draw(); }
}
$("pause-btn").addEventListener("click", togglePause);
$("sound-btn").addEventListener("click", () => {
  soundOn = !soundOn;
  if (typeof setMuted === "function") setMuted(!soundOn);
  syncToolButtons();
  if (soundOn && running && !paused && typeof startMusic === "function") startMusic();
});
function setRotateHint(show) {
  const el = $("rotate-hint") || (document.querySelector ? document.querySelector(".rotate-hint") : null);
  if (el) el.hidden = !show;
}
// DOM 提示（不依赖 canvas 循环）：未开局/暂停时全屏失败也看得见
let domHintTimer = null, domHintOrig = null;
function showDomHint(text) {
  announce(text);
  const el = document.querySelector ? document.querySelector(".rotate-hint") : null;
  if (!el) { flash(text, "info"); draw(); return; }
  if (domHintOrig === null) domHintOrig = el.textContent;
  el.textContent = text;
  el.hidden = false;
  el.style.display = "block";
  clearTimeout(domHintTimer);
  domHintTimer = setTimeout(() => { el.textContent = domHintOrig; el.style.display = ""; if (running) el.hidden = true; }, 3500);
}
$("full-btn").addEventListener("click", async () => {
  try {
    if (document.fullscreenElement) { await document.exitFullscreen(); return; }
    const shell = $("game-shell");
    if (!shell || typeof shell.requestFullscreen !== "function") throw new Error("no fullscreen");
    await shell.requestFullscreen();
    if (screen.orientation && screen.orientation.lock) await screen.orientation.lock("landscape").catch(() => {});
  } catch (e) { showDomHint("📱 这个浏览器不支持全屏，横过来一样能玩"); }
});
if (document.addEventListener) document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement && screen.orientation && screen.orientation.unlock) { try { screen.orientation.unlock(); } catch (e) {} }
  fitCanvas(); draw();
});
function formatTime(s) {
  s = Math.max(0, Math.round(s || 0));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}
$("share-btn").addEventListener("click", async () => {
  if (!lastScore) return;
  let text = "🎄 我在爱丽丝的圣诞马拉松跑了 " + lastScore.d + " 米，拿到 " + lastScore.coins + " 枚金币";
  if (lastScore.time) text += "，4219 米完赛用时 " + formatTime(lastScore.time) + "🥇";
  if (lastScore.endless > 0) text += "，无尽模式又跑了 " + lastScore.endless + " 米";
  text += "！你能跑多远？\n" + location.href.split("#")[0].split("?")[0];
  try { await navigator.clipboard.writeText(text); $("share-btn").textContent = "已复制，去群里晒吧！"; }
  catch (e) { $("share-btn").textContent = "复制失败，长按成绩手动复制"; }
});

function start() {
  if (running) return; // 重入守卫：局中（含暂停）不许直接重开丢本局
  // pendingFinish 时 4219 段已在冲线时落账（finishLine），显式点「再跑一次」直接开新局，不重复结算
  pendingFinish = false;
  reset(); clearFlashState(); egg("onStart"); // 新局清 flash 状态，防上局排队消息串局（R3-3）
  save.runs++; persist();
  running = true; paused = false; lastTs = performance.now(); loopAcc = 0;
  // DOM 段异常隔离（Q7）：renderUpgrades 等抛错不许留下 running=true 无循环的冻结局，
  // scheduleLoop 放 finally 等价位置必达。
  try {
    syncToolButtons();
    $("overlay").hidden = true;
    setRotateHint(false);
    const cb = continueBtn(); if (cb) cb.hidden = true;
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); // 防空格误触残留焦点按钮
    renderUpgrades(); // 局中禁用升级购买
    beep(659, 0.15, "triangle", 0.07);
    if (typeof startMusic === "function") startMusic();
  } catch (e) {} finally { scheduleLoop(); }
}

// 无尽模式继续按钮：优先用页面已有的，没有就动态建一个挂进 overlay-actions。
// 样式约定（伙伴配 style.css）：按钮带 class "continue-btn endless-btn"（id="continue-btn"），
// 不再写内联样式，尺寸/层级/竖屏两行布局全由 CSS 的 .continue-btn 规则决定。
function continueBtn() {
  let b = $("continue-btn") || $("endless-btn");
  if (!b && document.createElement) {
    b = document.createElement("button");
    b.id = "continue-btn"; b.type = "button"; b.textContent = "♾️ 继续无尽模式";
    const host = document.querySelector ? document.querySelector(".overlay-actions") : null;
    const share = $("share-btn");
    let placed = false;
    try { if (host && host.insertBefore && share) { host.insertBefore(b, share); placed = true; } } catch (e) {} // DOM 序：再跑一次→继续无尽→复制成绩
    if (!placed && host && host.appendChild) host.appendChild(b);
    else if (!placed && $("overlay").appendChild) $("overlay").appendChild(b);
  }
  if (b) {
    if (b.classList && b.classList.add) { b.classList.add("continue-btn"); b.classList.add("endless-btn"); }
    else if (typeof b.className === "string" && !b.className.includes("continue-btn")) b.className += " continue-btn endless-btn";
  }
  if (b && !b._endlessWired) { b._endlessWired = true; b.addEventListener("click", continueEndless); }
  return b;
}
function continueEndless() {
  if (!pendingFinish) return;
  pendingFinish = false; endless = true;
  running = true; paused = false; lastTs = performance.now(); loopAcc = 0;
  egg("onPause", false); egg("onResume"); // 冲线时通知过彩蛋暂停/结束，进无尽通知恢复（Q9）
  // DOM 段异常隔离（Q7）：抛错不许消费掉无尽选择却不启循环
  try {
    $("overlay").hidden = true;
    setRotateHint(false);
    const cb = continueBtn(); if (cb) cb.hidden = true;
    syncToolButtons(); renderUpgrades();
    clearFlashState(); // 清冲线前排队的旧 flash，无尽开场第一条必须是无尽宣告（R3-3）
    flash("♾️ 无尽模式！能跑多远算多远", "milestone");
    if (typeof startMusic === "function") startMusic();
  } catch (e) {} finally { scheduleLoop(); }
}
// 纪录文案：无尽最佳 / 最佳完赛用时（结算页统一展示，T1）
function recordsText() {
  let s = "";
  if (save.bestEndless > 4219) s += "，无尽最佳 " + save.bestEndless + " 米";
  if (save.bestTime > 0) s += "，最佳完赛用时 " + formatTime(save.bestTime);
  return s;
}
// 成就落账（异常隔离）：按传入 stats 判定，奖励分入账并 persist，返回展示文案。
// persist 返回值必须消费（Q2）：落盘失败文案不许写已落账，改存档失败提示。
// deferred notice 文案如实（Q3）：快照型成就（no-hit/speed/endless）不会「下局自动补发」，
// 只能达成条件时重新判定；旧文案在此归一化，achievements 侧改了文案也不受影响。
function settleAchievements(stats) {
  let achText = "";
  try {
    if (typeof checkAchievements === "function") {
      const newly = checkAchievements(stats);
      if (newly && newly.length && newly.persisted !== false) achText = "<br>🏆 成就解锁：" + newly.map((a) => a.icon + a.name).join("、");
      else if (newly && newly.notice) achText = "<br>🏆 " + String(newly.notice).replace("下局重新判定补发", "达成条件时重新判定");
      if (newly && newly.pointsTotal) {
        save.points += newly.pointsTotal;
        achText += persist()
          ? "（成就奖励 +" + newly.pointsTotal + " 分）"
          : "（成就奖励 +" + newly.pointsTotal + " 分，存档失败，别刷新）";
      }
    }
  } catch (e) {}
  try {
    const achEl = document.getElementById("achievements");
    if (achEl && typeof renderAchievements === "function") renderAchievements(achEl);
  } catch (e) {}
  return achText;
}
// achText 拼接去重（Q3）：4219 段与无尽补判都带同一条 deferred notice 时只留一遍
function appendAchText(base, add) {
  if (!add) return base;
  if (base.includes("成就记录失败") && add.includes("成就记录失败")) {
    add = add.replace(/<br>🏆 成就记录失败[^<]*/, "");
  }
  return base + add;
}
// 冲线 4219：当场落账 4219 段（积分/最佳/最佳用时/成就按冲线快照判定并 persist），
// 结算页刷新/关页不丢账（T2/M1）；无尽段单独记账，死亡时只结增量（finalizeRun）。
// 成就按 4219 段快照判定：无尽段撞击不没收 no-hit，金币/连击也不靠无尽拖长刷（T4）。
function finishLine() {
  running = false; pendingFinish = true; finished4219 = true; finishTime = runTime;
  if (typeof stopMusic === "function") stopMusic();
  finishSnapshot = {
    dist: 4219, coins, hits, bestCombo, milestones: milestonesHit.size,
    finished: true, drinks: drinksRun, skateSmashes: skateSmashesRun, finishTimeSec: finishTime,
  };
  const distPts = Math.floor(4219 / 35), coinPts = Math.floor(coins * 0.7), earned = distPts + coinPts;
  save.points += earned;
  save.best = 4219;
  const isBestTime = !(save.bestTime > 0) || finishTime < save.bestTime;
  if (isBestTime) save.bestTime = finishTime;
  const persisted = persist(); // 先落账再展示：结算页关页面整局不蒸发；返回值决定文案（Q2）
  const achText = settleAchievements(finishSnapshot);
  finishSettlement = { earned, distPts, coinPts, achText, isBestTime, persisted };
  egg("onEnd", 4219); egg("onPause", true); // 通知彩蛋本段结束（Q9）：runActive 清掉，pendingFinish 输 Konami 走蓄力分支
  lastScore = { d: 4219, coins, time: finishTime, endless: 0 };
  try { updateHud(); } catch (e) {}
  try { renderUpgrades(); } catch (e) {} // 积分显示刷新；按钮因 pendingFinish 保持禁用（T3）
  try {
    $("overlay-title").textContent = "🏁 4219 米完赛！用时 " + formatTime(finishTime) + (isBestTime ? "（最佳用时！）" : "");
    $("overlay-text").innerHTML = "🥇 全程马拉松完赛！传说中的冒险者！<br>金币 " + coins + " 枚，撞击 " + hits + " 次" +
      (bestCombo >= 2 ? "，最高擦身连击 x" + bestCombo : "") +
      "，获得里程积分 " + earned + " 分（距离 " + distPts + " + 金币 " + coinPts + "，现有 " + save.points + " 分，" +
      (persisted ? "已落账" : "存档失败，别刷新") + "）" +
      achText + "。<br>当前耐力 " + Math.max(0, Math.round(stamina)) + "，继续无尽模式将带着当前耐力挑战更远" + recordsText() + "。";
    $("start-btn").textContent = "再跑一次！";
    const cb = continueBtn(); if (cb) cb.hidden = false;
    $("share-btn").hidden = false;
    $("share-btn").textContent = "复制成绩，去群里晒";
  } catch (e) {}
  beep(880, 0.35, "triangle", 0.08);
  try { $("overlay").hidden = false; } catch (e) {}
  setRotateHint(true);
  announce("4219 米完赛，用时 " + formatTime(finishTime) + (persisted ? "，积分已落账" : "，存档失败别刷新") + "，可以继续无尽模式");
  try { const t = $("overlay-title"); if (t && t.focus) t.focus({ preventScroll: true }); } catch (e) {}
}

function gameOver() {
  if (!running) return; // 重入守卫：防重复加积分/成就计数
  running = false;
  try { finalizeRun(true); }
  catch (e) { try { $("overlay").hidden = false; } catch (e2) {} } // 结算异常不许吞掉结算页（M6）
}
// 本局落账：积分（距离主导：dist/35 + 金币*0.7）/ 最佳 / 成就。
// 已冲线（finishSnapshot 存在）：4219 段已在 finishLine 落账，这里只结无尽增量
// （距离分/金币分按全程公式与 4219 段之差，成就不再重复判定）；未冲线：整局一次结清。
function finalizeRun(showOverlay) {
  if (finalized) return; // 防重复落账
  finalized = true;
  pendingFinish = false;
  if (typeof stopMusic === "function") stopMusic();
  const d = Math.floor(dist);
  const settled4219 = !!(finished4219 && finishSnapshot && finishSettlement);
  let distPts, coinPts, earned, achText = "", isBest = false, isBestEndless = false;
  if (settled4219) {
    distPts = Math.floor(d / 35) - finishSettlement.distPts;
    coinPts = Math.floor(coins * 0.7) - finishSettlement.coinPts;
    earned = Math.max(0, distPts + coinPts);
    achText = finishSettlement.achText; // 成就已按 4219 快照判定并展示过，终局文案复述
    // 无尽段 totals 补记（U1/Q1）：任意 d 都补判（不只 ≥6000），传距离/金币增量，
    // countRun:false 只免计局、仍累计 totalDist/totalCoins 并以 endlessDist 更新 bestDist
    // （achievements 侧约定）。单局判定成就已在冲线快照判过，这里不重复传 hits 等快照字段。
    achText = appendAchText(achText, settleAchievements({
      dist: Math.max(0, d - 4219), coins: Math.max(0, coins - finishSnapshot.coins),
      runCoins: coins, // 全程金币只更新 bestCoins（achievements 约定）
      bestCombo: 0, milestones: 0, endlessDist: d, countRun: false,
    }));
  } else {
    distPts = Math.floor(d / 35); coinPts = Math.floor(coins * 0.7); earned = distPts + coinPts;
    isBest = Math.min(d, 4219) > save.best;
    if (isBest) save.best = Math.min(d, 4219);
  }
  save.points += earned;
  if (d > 4219 && d > save.bestEndless) { save.bestEndless = d; isBestEndless = true; }
  const persisted = persist(); // 返回值进结算文案（Q2）：失败不写已落账
  if (!settled4219) {
    achText = settleAchievements({ dist: d, coins, hits, bestCombo, milestones: milestonesHit.size, finished: finished4219 || d >= 4219, drinks: drinksRun, skateSmashes: skateSmashesRun, endlessDist: d, finishTimeSec: finished4219 ? finishTime : 0 });
  }
  const medal = finished4219 || d >= 4219 ? "🥇 全程马拉松完赛！传说中的冒险者！"
    : d >= 3000 ? "🥈 银牌！离完赛只差一点点。"
    : d >= 2000 ? "🥉 铜牌！很了不起的距离。"
    : d >= 1000 ? "🎖️ 千米里程碑达成！"
    : "爱丽丝在终点等你，下次跑远一点。";
  try { renderUpgrades(); } catch (e) {} // DOM 异常不许拖死结算（M6）
  lastScore = { d, coins, time: finished4219 ? finishTime : 0, endless: Math.max(0, d - 4219) };
  egg("onGameOver", d);
  if (!showOverlay) return;
  try {
    updateHud(); // 结算帧 HUD 与结算文案对齐
    $("overlay-title").textContent = "🏁 本次 " + d + " 米" + (isBest ? "（新纪录！）" : isBestEndless ? "（无尽新纪录！）" : "");
    $("overlay-text").innerHTML = medal +
      (finished4219 ? "<br>4219 米完赛用时 " + formatTime(finishTime) + (d > 4219 ? "，无尽模式跑到 " + d + " 米（多跑 " + (d - 4219) + " 米）" : "") + recordsText() : "") +
      "<br>金币 " + coins + " 枚，撞击 " + hits + " 次，" +
      (settled4219
        ? "无尽段增量积分 " + earned + " 分（距离 " + distPts + " + 金币 " + coinPts + "，4219 段 " + finishSettlement.earned + " 分" +
          (finishSettlement.persisted ? "已在冲线时落账" : "冲线时存档失败") + "，现有 " + save.points + " 分" +
          (persisted ? "" : "，本次存档失败，别刷新") + "）"
        : "获得里程积分 " + earned + " 分（距离 " + distPts + " + 金币 " + coinPts + "，现有 " + save.points + " 分" +
          (persisted ? "" : "，存档失败，别刷新") + "）") +
      (bestCombo >= 2 ? "，最高擦身连击 x" + bestCombo : "") +
      achText + "。";
    $("start-btn").textContent = "再跑一次！";
    const cb = continueBtn(); if (cb) cb.hidden = true;
    $("share-btn").hidden = false;
    $("share-btn").textContent = "复制成绩，去群里晒";
  } catch (e) {}
  beep(d >= 1000 ? 880 : 440, 0.35, "triangle", 0.08);
  try { $("overlay").hidden = false; } catch (e) {}
  setRotateHint(true);
  announce("本局结束，" + d + " 米，" + medal);
  try { const t = $("overlay-title"); if (t && t.focus) t.focus({ preventScroll: true }); } catch (e) {}
}

// 障碍类型预抽：前 350m 只地面障碍（新手渐进），首只飞鸟固定 ~350m，轮滑期间飞鸟概率减半
function rollKind() {
  if (dist < 350) return "ground";
  if (!seenBird) return "bird";
  if (dist > 600 && Math.random() < 0.22) return "snow";
  return Math.random() < (skateT > 0 ? 0.14 : 0.28) ? "bird" : "ground";
}
// 类型间隔约束（到达间隔下限）：飞鸟后 ≥1.1s、雪球后 ≥1.0s、地面障碍后紧跟飞鸟 ≥1.05s、
// 地面障碍后紧跟雪球 ≥0.85s（跳过地面障碍还没落地雪球已到，靠快速下落救不该是常态，T10）
function minGap(last, next) {
  if (last === "bird") return 1.1;
  if (last === "snow") return 1.0;
  if (last === "ground" && next === "bird") return 1.05;
  if (last === "ground" && next === "snow") return 0.85;
  return 0;
}
// 按到达间隔算生成间隔：雪球迎面更快、旅行时间短，生成间隔要补回差值；
// 雪球迎面速度按预抽的真实 roll 算（90–170，不再按 130 估，T10）；
// 旅行距离按当前逻辑宽动态算（W900→820，W560→510），上一个障碍生成点外推时按实际距离算。
function spawnInterval(last, next, cur, base, lastRollV, nextRollV, lastTravel) {
  const desired = Math.max(base, minGap(last, next)); // 期望到达间隔
  const travelDist = (W + 50) - (player ? player.x : 130);
  const travel = (k, rollV, distV) => (distV || travelDist) / (cur + (k === "snow" ? (rollV || 130) : 0));
  return Math.max(0.5, desired + travel(last, lastRollV, lastTravel) - travel(next, nextRollV, 0));
}
function spawnObstacle(kind, x, rollV) {
  lastKind = kind;
  lastRoll = kind === "snow" ? (rollV || 90 + Math.random() * 80) : 0;
  const sx = x || W + 50;
  lastSpawnTravel = sx - (player ? player.x : 130);
  if (kind === "snow") {
    if (!seenSnow) { seenSnow = true; if (showTutorial) flash("⚪ 雪球滚得快，提前跳！", "info"); }
    obstacles.push({
      x: sx + 10, emoji: "⚪", snowball: true, flying: false,
      w: 56, h: 62, y: GROUND, roll: lastRoll, spin: 0,
    });
    return;
  }
  const flying = kind === "bird";
  if (flying && !seenBird) { seenBird = true; if (showTutorial) flash("🦉 飞鸟来了！按 ↓ 下蹲躲开", "info"); }
  // ⛄ 不进障碍池（R4-6）：彩蛋雪人朋友常驻玩家前方，同形会冒充障碍逼玩家多分辨一次
  const kinds = flying ? ["🦉", "🦇"] : ["🎄", "🧊", "🪨"];
  obstacles.push({
    x: sx, emoji: kinds[Math.floor(Math.random() * kinds.length)],
    flying, w: 44, h: flying ? 36 : 58,
    y: flying ? GROUND - 52 : GROUND,
  });
}
function spawnItem(forced) {
  // 保底饮料（T5/U5）：旱期到阈值强制生成，且固定站立可吃高度（GROUND-50，站立判定中心
  // GROUND-34、容差 58，不用跳）。计数喝到才清零（拾取处清），生成不清零——
  // 生成了没喝到（跳障碍错过/高空跳过）旱期继续累计，下一次判定还会补。
  const pity = forced || itemsSinceDrink >= DRINK_PITY;
  let emoji;
  if (pity) emoji = "🥤";
  else {
    // 低耐力保命池阈值按上限比例 30%（U11）：满级上限 250 时不再等到 12% 才触发
    const pool = stamina < maxStamina() * 0.3 ? ["🥤","🥤","🥤","🥤","🧲","🛡️","⚡","🛼"] : ["🥤", "🥤", "🥤", "🧲", "🛡️", "⚡", "🛼", "🎅"];
    emoji = pool[Math.floor(Math.random() * pool.length)];
  }
  if (emoji !== "🥤") itemsSinceDrink = Math.min(DRINK_PITY, itemsSinceDrink + 1); // 非饮料生成算旱一格，封顶防溢出
  // 生成点速度外推（R4-7/U12）：与障碍同口径保预警，竖屏/爆发时道具不再一闪而过
  const sx = Math.max(W + 50, player.x + (curSpeedNow || speed || 330) * 1.1);
  items.push({ x: sx, y: pity ? GROUND - 50 : GROUND - 46 - Math.random() * 90, emoji });
}
// 道具判定（每 2.6s 一次）：生成门没过（旱期）也计入保底计数（T5），
// 连续 DRINK_PITY 次判定没喝到饮料后，下一次判定绕过生成门必出低空保底饮料（U5）。
// 场上已有未喝的饮料时不连出第二瓶（上限一瓶在途），计数封顶等它被喝掉或错过。
function spawnItemCheck() {
  const drinkOnScreen = items.some((it) => it.emoji === "🥤" && !it.got);
  if (itemsSinceDrink >= DRINK_PITY) {
    if (!drinkOnScreen) spawnItem(true);
    return; // 饮料在途：本判定不生成任何道具，防连出两瓶
  }
  if (Math.random() < itemChance() * 4) spawnItem();
  else itemsSinceDrink = Math.min(DRINK_PITY, itemsSinceDrink + 1); // 判定无道具同样算旱一格
}
function spawnCoins() {
  const n = 4 + Math.floor(Math.random() * 4), y = GROUND - 40 - Math.random() * 110;
  const sx = Math.max(W + 50, player.x + (curSpeedNow || speed || 330) * 1.1); // 金币串同样外推保预警（R4-7）
  for (let i = 0; i < n; i++) coinList.push({ x: sx + i * 42, y });
}

// flash 优先级队列（R3-3/U8）：bad/milestone(3) > info 教学(2) > good(1)。
// · info 被高优先级挡住时入队重播；抢占只清 good，info/milestone 不被 bad 清掉
// · 队列条目带过期时间（info 6s、其余 3.2s）：迟到太久的教学/里程碑不再重播串话
// · 同级重要消息排队；good 低优先级被挡直接丢弃（道具提示过期无意义）
const FLASH_PRIO = { bad: 3, milestone: 3, info: 2, good: 1 };
function clearFlashState() { flashText = ""; flashT = 0; flashKind = "good"; flashPrio = 0; flashQueue = []; }
function pruneFlashQueue() {
  const now = performance.now();
  flashQueue = flashQueue.filter((q) => now - (q.at || 0) < (q.prio === 2 ? 6000 : 3200));
}
function showFlash(text, kind, prio) {
  flashText = text; flashT = 1.6; flashKind = kind; flashPrio = prio;
  if (prio >= 2) { // 重要 flash 进 aria-live（节流 800ms 防读屏刷屏；排队重播时同样播报）
    const now = performance.now();
    if (now - lastAnnounceAt > 800) { lastAnnounceAt = now; announce(text); }
  }
}
function queueFlash(text, kind, prio) {
  pruneFlashQueue();
  if (flashQueue.length >= 3) {
    // 队列满：先挤 good、其次 milestone/bad，info 最后挤（U8）
    let gi = flashQueue.findIndex((q) => q.prio < 2);
    if (gi < 0) gi = flashQueue.findIndex((q) => q.prio > 2);
    if (gi >= 0) flashQueue.splice(gi, 1);
    else if (prio < 2) return;
    else flashQueue.shift(); // 全是 info 且新条目也是 info：挤最旧一条（大概率已过期语境）
  }
  flashQueue.push({ text, kind, prio, at: performance.now() });
}
function flash(text, kind) {
  kind = kind || "good";
  const prio = FLASH_PRIO[kind] || 1;
  if (flashT > 0 && prio < flashPrio) {
    if (prio >= 2) queueFlash(text, kind, prio); // info 入队重播，不丢弃
    return;
  }
  if (flashT > 0 && prio === flashPrio && prio >= 2) { queueFlash(text, kind, prio); return; }
  if (flashT > 0 && prio > flashPrio) {
    pruneFlashQueue();
    flashQueue = flashQueue.filter((q) => q.prio >= 2); // 抢占只清 good，排队的 info 教学保留重播（U8）
  }
  showFlash(text, kind, prio);
}
function floater(text, color, x, y) {
  floaters.push({
    x: (x === undefined ? player.x : x) + (Math.random() * 36 - 18), // 横向抖动防同帧叠字
    y: y === undefined ? player.y - 84 : y,
    text, color, t: 0.8,
  });
}
function announce(text) { const el = $("sr-status"); if (el) el.textContent = text; }
// 彩蛋异常隔离：init 抛错回退 null，之后所有调用走 egg() 守卫，绝不拖死游戏
const eggs = (() => {
  try {
    return (typeof initEasterEggs === "function") ? initEasterEggs({
      flash, beep,
      addCoins: (n) => { coins += n; },
      addStamina: (n) => { stamina = Math.min(maxStamina(), stamina + n); },
      isRunning: () => running && !paused, // 精确门控，不靠心跳猜暂停
    }) : null;
  } catch (e) { return null; }
})();
function egg(method, ...args) {
  try { if (eggs && typeof eggs[method] === "function") return eggs[method](...args); } catch (e) {}
}

function scheduleLoop() { if (!rafId) rafId = requestAnimationFrame(loop); }
// 固定步长累加器（Q12）：物理/计时一律 1/120s 子步进，跳高与 runTime 与帧率无关；
// 低帧率设备按真实时间差补步进，finishTime 不再被 dt clamp 偷时间刷速通成就。
// 单帧最多补 0.25s（30 步）防卡顿后螺旋追赶，超出部分丢弃（<4fps 才触发）。
const STEP = 1 / 120;
let loopAcc = 0;
function loop(ts) {
  rafId = 0;
  if (!running || paused) return;
  const frameDt = Math.min(Math.max((ts - lastTs) / 1000, 0), 0.25); lastTs = ts;
  loopAcc += frameDt;
  try {
    while (loopAcc >= STEP && running && !paused) { update(STEP); loopAcc -= STEP; }
  } catch (e) {} // update 异常不许连带跳过本帧 draw（Q7）
  try { draw(); } catch (e) {}
  if (running && !paused) scheduleLoop(); // 单帧异常不许杀死主循环
}

function update(dt) {
  // 竖屏速度封顶 640（R4-2）：W560 前方视野只有横屏六成，封顶补预警时间；
  // 只压有效速度不改 speed 成长值，切回横屏即恢复。爆发/轮滑倍率照常叠加，
  // 爆发预警靠生成点外推 + 画外障碍边缘标记（draw）补。
  const effSpeed = W === 560 ? Math.min(speed, 640) : speed;
  const curSpeed = effSpeed * (burstT > 0 ? 1.55 : skateT > 0 ? 1.35 : 1);
  curSpeedNow = curSpeed;
  runTime += dt;
  dist += (curSpeed * dt) / 14; // 像素换算成米
  speed = Math.min(720, speed + dt * (dist > 3000 ? 2.0 : 4.2)); // 越跑越快，3000m 后放缓、封顶 720
  // 耐力消耗 1.15 + dist/1500（校准见 balance-sim）；无尽段（4219 后）额外 +(dist-4219)/3000，
  // 难度随无尽距离爬升、不是纯耐力倒计时（T1）；速度升级减耗 -3%/级（上限 -24%，
  // Lv.6–8 每级仍有收益，不再 Lv.5 封顶后白买）；蹲伏 ×1.4
  const endlessExtra = dist > 4219 ? (dist - 4219) / 3000 : 0;
  stamina -= dt * (1.15 + dist / 1500 + endlessExtra) * (1 - Math.min(0.24, save.up.speed * 0.03)) * (player.ducking ? 1.4 : 1);
  if (magnetT > 0) magnetT -= dt;
  if (burstT > 0) burstT -= dt;
  if (skateT > 0) skateT -= dt;
  if (hatT > 0) hatT -= dt;
  if (comboT > 0) { comboT -= dt; if (comboT <= 0) combo = 0; }
  if (jumpBufferT > 0) jumpBufferT -= dt;
  if (flashT > 0) {
    flashT -= dt;
    if (flashT <= 0) {
      pruneFlashQueue(); // 过期条目不重播（U8）
      if (flashQueue.length) { const q = flashQueue.shift(); showFlash(q.text, q.kind, q.prio || FLASH_PRIO[q.kind] || 1); }
      else flashPrio = 0;
    }
  }
  if (shake > 0) shake -= dt;
  if (invulnT > 0) invulnT -= dt;
  if (hitFlashT > 0) hitFlashT -= dt;
  floaters = floaters.filter((f) => (f.t -= dt) > 0);
  floaters.forEach((f) => { f.y -= 42 * dt; });

  // 里程碑宝箱
  CHESTS.forEach((c) => {
    if (dist >= c.m && !milestonesHit.has(c.m)) {
      milestonesHit.add(c.m);
      stamina = Math.min(maxStamina(), stamina + c.st);
      coins += c.coins;
      flash("🎁 " + c.m + " 米宝箱！" + (c.st ? "耐力 +" + c.st + "，" : "") + "金币 +" + c.coins, "milestone");
      announce(c.m + " 米里程碑达成"); beep(784,0.2,"triangle",0.08); setTimeout(()=>beep(1047,0.25,"triangle",0.08),140);
    }
  });

  // 玩家物理
  const wasAirborne = player.y < GROUND - 1;
  player.vy += 2400 * dt;
  player.y += player.vy * dt;
  if (player.y >= GROUND) {
    player.y = GROUND; player.vy = 0; player.jumps = 0;
    if (duckHeld) { // 按住 ↓/下滑落地：蹲下且不起跳，残留缓冲一并清掉（M12）
      jumpBufferT = 0;
      if (!player.ducking) { player.ducking = true; teachDuckCost(); egg("onDuck", true); }
    } else if (wasAirborne && jumpBufferT > 0) { jumpBufferT = 0; doJump(); } // 跳跃缓冲：落地即跳
  }
  player.runPhase += dt * (curSpeed / 34);

  // 生成：间隔按到达时间算（雪球迎面补差）；爆发/轮滑时生成点外推，保证预警时间 ≥0.95s
  spawnT -= dt;
  if (spawnT <= 0) {
    // 雪球 roll 算进生成点（R4-2）：迎面速度 = curSpeed + roll，预警时间按真实迎面算
    const spawnX = Math.max(W + 50, player.x + (curSpeed + (nextKind === "snow" ? (nextRoll || 0) : 0)) * 0.95);
    spawnObstacle(nextKind || rollKind(), spawnX, nextRoll);
    rollNextKind();
    const base = Math.max(0.62, 600 / curSpeed, 1.35 - dist / 4200) * (0.85 + Math.random() * 0.5);
    spawnT = spawnInterval(lastKind, nextKind, curSpeed, base, lastRoll, nextRoll, lastSpawnTravel);
  }
  itemT -= dt;
  if (itemT <= 0) { spawnItemCheck(); itemT = 2.6; }
  coinT -= dt;
  if (coinT <= 0) { spawnCoins(); coinT = 2.2 + Math.random() * 2; }

  const px = player.x, pTop = player.y - (player.ducking ? 34 : 62), pBot = player.y;
  // 障碍
  obstacles = obstacles.filter((o) => o.x > -70);
  obstacles.forEach((o) => {
    o.x -= (curSpeed + (o.roll || 0)) * dt;
    if (o.snowball) o.spin -= ((curSpeed + o.roll) * dt) / 30;
    const oTop = o.y - o.h, oBot = o.y;
    const hitW = o.snowball ? 40 : o.flying ? 36 : 34;
    if (!o.hit && Math.abs(o.x - px) < hitW && pBot > oTop + 8 && pTop < oBot - 6) {
      o.hit = true;
      // 爆发/轮滑击碎优先于无敌帧：无敌帧内撞碎照常发奖；无敌帧只挡真撞判定
      if (burstT > 0) { o.smashed = true; flash("⚡ 极速爆发，撞碎它！"); coins += 2; }
      else if (skateT > 0 && !o.flying) { o.smashed = true; skateSmashesRun++; coins += 3; flash("🛼 轮滑鞋碾碎障碍！金币 +3"); beep(660,0.14,"triangle",0.07); }
      else if (invulnT > 0) { /* 无敌帧内穿过：不计 hit、不计连击、不耗护盾 */ }
      else if (shield) { // 护盾挡下：不计 hits、不清连击，+6 耐力，0.5s 无敌防连环
        shield = false; o.smashed = true; invulnT = 0.5;
        stamina = Math.min(maxStamina(), stamina + 6); floater("+6", "#9fd8ff");
        flash("🛡️ 绝对防御挡下撞击！耐力 +6");
      } else { // 真撞：只有这里计 hits，0.7s 无敌帧防连撞（不再罩住下一个障碍白送通行）
        hits++; stamina -= HIT_DAMAGE; shake = 0.35; combo = 0; invulnT = 0.7; hitFlashT = 0.25;
        floater("-" + HIT_DAMAGE, "#ff6b6b");
        if (!REDUCED_MOTION && typeof navigator !== "undefined" && navigator.vibrate) { try { navigator.vibrate(60); } catch (e) {} }
        flash("💥 撞上了！耐力 -" + HIT_DAMAGE, "bad"); beep(160,0.25,"sawtooth",0.06);
      }
    }
    // 擦身而过：完全离开判定宽（px-hitW-2）才发奖，雪球不再躲过去之前先发连击
    if (!o.hit && !o.passed && o.x < px - hitW - 2) {
      o.passed = true;
      const gap = o.flying ? pTop - oBot : oTop - pBot;
      if (gap >= 0 && gap < 64 && !(o.flying && player.ducking)) {
        combo++; comboT = 4;
        if (combo > bestCombo) bestCombo = combo;
        coins += (1 + Math.floor(combo / 5)) * (hatT > 0 ? 2 : 1); // 奖励随连击涨
        beep(740 + combo * 60, 0.1, "triangle", 0.05);
        if (combo % 3 === 0) { stamina = Math.min(maxStamina(), stamina + 2); floater("🔥x" + combo + " +2", "#7dffc4"); }
        else if (combo >= 3) floater("🔥x" + combo, "#ffd94d"); // 连击只飘字，不占 flash 横幅
      }
    }
  });
  // 道具
  items = items.filter((it) => it.x > -60 && !it.got);
  items.forEach((it) => {
    it.x -= curSpeed * dt;
    if (Math.abs(it.x - px) < 42 && Math.abs(it.y - (player.y - 34)) < 58) {
      it.got = true; beep(880,0.16,"triangle",0.07);
      if (it.emoji === "🥤") { drinksRun++; itemsSinceDrink = 0; // 保底计数喝到才清零（U5）；饮料回耐，溢出 2:1 转金币
        const gain = Math.max(0, Math.min(DRINK_STAMINA, maxStamina() - stamina)); // 钳制：stamina 超上限时 gain 不为负、溢出不反向印钞（T15）
        const bonus = Math.floor((DRINK_STAMINA - gain) / 2);
        stamina += gain; coins += bonus;
        floater("+" + Math.round(gain), "#7dffc4");
        flash("🥤 能量饮料，耐力 +" + Math.round(gain) + (bonus ? "，溢出转金币 +" + bonus : ""));
      }
      // 计时道具重复拾取延长 50% 时长，不再覆盖浪费
      if (it.emoji === "🧲") { const ext = magnetT > 0; magnetT += ext ? 4 : 8; flash("🧲 魔法磁铁" + (ext ? "延长！" : "，金币都过来！每吸 6 币耐力 +1")); }
      if (it.emoji === "🛡️") { if (shield) { stamina = Math.min(maxStamina(), stamina + 10); flash("🛡️ 已有护盾，转化为耐力 +10"); } else { shield = true; flash("🛡️ 绝对防御已就绪"); } }
      if (it.emoji === "⚡") { const ext = burstT > 0; burstT += ext ? 1.6 : 3.2; flash("⚡ 极速爆发" + (ext ? "延长！" : "！")); }
      if (it.emoji === "🛼") { const ext = skateT > 0; skateT += ext ? 2.5 : 5; flash("🛼 轮滑鞋" + (ext ? "延长！" : "！加速并碾碎地面障碍")); }
      if (it.emoji === "🎅") { const ext = hatT > 0; hatT += ext ? 5 : 10; flash("🎅 圣诞帽！金币双倍" + (ext ? "延长" : " 10 秒")); }
    }
  });
  // 金币
  coinList = coinList.filter((c) => c.x > -50 && !c.got);
  coinList.forEach((c) => {
    c.x -= curSpeed * dt;
    if (magnetT > 0 && Math.abs(c.x - px) < 260) {
      c.x += (px - c.x) * dt * 6;
      c.y += ((player.y - 34) - c.y) * dt * 6;
    }
    if (Math.abs(c.x - px) < 40 && Math.abs(c.y - (player.y - 34)) < 56) {
      c.got = true;
      const gain = hatT > 0 ? 2 : 1;
      coins += gain;
      const nowMs = performance.now();
      if (nowMs - lastCoinFloaterAt > 250) { lastCoinFloaterAt = nowMs; floater("+" + gain, "#ffd94d", c.x, c.y - 18); } // 金币飘字限频
      if (magnetT > 0) { // 磁铁每吸 6 币 +1 耐力（T11 做实）；按枚数计，帽子双倍面值不计入
        magnetCoins += 1;
        if (magnetCoins >= 6) { magnetCoins -= 6; stamina = Math.min(maxStamina(), stamina + 1); floater("🧲+1", "#9fd8ff"); }
      }
      if (nowMs - lastCoinBeep > 70) { lastCoinBeep = nowMs; beep(990,0.06,"sine",0.02); }
    }
  });

  egg("update", dt, { dist, coins, running, paused, player });
  if (!finished4219 && dist >= 4219) { dist = 4219; draw(); finishLine(); return; } // 冲线先结算，可继续无尽
  if (stamina <= 0) { stamina = 0; draw(); gameOver(); return; }
  updateHud();
}

const hudCache = {};
// setText 逐个守卫（Q7）：单个 DOM setter 抛错只丢这一项，缓存成功后才记、下帧重试
function setText(id, v) {
  if (hudCache[id] === v) return;
  try { $(id).textContent = v; hudCache[id] = v; } catch (e) {}
}
function updateHud() {
  setText("hud-dist", Math.floor(dist));
  setText("hud-coins", coins);
  setText("hud-best", Math.max(save.best, Math.floor(dist || 0)));
  const pct = Math.round(Math.max(0, (stamina / maxStamina()) * 100));
  try { updateStaminaHud(pct); } catch (e) {} // 耐力段抛错不拖死 buffs 更新（Q7）
  const secs = (t) => Math.ceil(t) + "s";
  const buffText = (shield ? "🛡️" : "") + (magnetT > 0 ? "🧲" + secs(magnetT) : "") + (burstT > 0 ? "⚡" + secs(burstT) : "") +
    (skateT > 0 ? "🛼" + secs(skateT) : "") + (hatT > 0 ? "🎅" + secs(hatT) : "") + (combo >= 2 ? "🔥x" + combo : "");
  setText("buffs", buffText);
}
function updateStaminaHud(pct) {
  if (hudCache.stamina !== pct) {
    hudCache.stamina = pct;
    const fill = $("stamina-fill");
    fill.style.transform = "none"; // 不用 scaleX，避免渐变随缩放压缩、颜色语义失真
    fill.style.width = pct + "%";
    fill.style.background = pct < 25 ? "linear-gradient(90deg,#ff5a5a,#ff8a5a)"
      : pct < 50 ? "linear-gradient(90deg,#ffb35a,var(--gold,#ffd94d))"
      : "linear-gradient(90deg,#7dd8a8,var(--mint,#a8e6b0))";
    setText("stamina-pct", pct + "%");
    const pctEl = $("stamina-pct");
    pctEl.style.color = pct < 25 ? "#ff6b6b" : "";
    pctEl.style.fontWeight = pct < 25 ? "bold" : "";
    const bar = $("stamina-bar"); if (bar) bar.setAttribute("aria-valuenow", pct);
  }
  if (pct < 25 && !REDUCED_MOTION) { // 低耐力红色脉冲警告
    const glow = 0.45 + 0.4 * Math.sin(performance.now() / 160);
    $("stamina-fill").style.boxShadow = "0 0 16px rgba(255,80,80," + glow.toFixed(2) + ")";
  } else if (hudCache.staminaGlow) { $("stamina-fill").style.boxShadow = ""; }
  hudCache.staminaGlow = pct < 25 && !REDUCED_MOTION;
}

// draw 整体异常隔离（M6）：单帧绘制失败跳过本帧，不许每帧抛错盲跑；ellipse 缺失走 arc 回退
function draw() {
  try { drawInner(); }
  catch (e) {
    try { ctx.restore(); } catch (e2) {}
    try { ctx.globalAlpha = 1; ctx.textAlign = "left"; ctx.shadowBlur = 0; } catch (e3) {} // 状态泄漏兜底（Q8 app 侧）
  }
}
function drawInner() {
  // theme 三件套逐个守卫：版本混搭缺 aurora 时只少极光，不许整帧抛错盲跑
  try {
    if (typeof skyGradient === "function") {
      skyGradient(ctx, dist, W, H);
      if (dist > 1400 && dist < 3300 && typeof aurora === "function" && typeof auroraAlpha === "function")
        aurora(ctx, performance.now() / 1000, W, auroraAlpha(dist));
    } else ctx.clearRect(0, 0, W, H);
  } catch (e) { try { ctx.clearRect(0, 0, W, H); } catch (e2) {} }
  ctx.save();
  if (shake > 0 && !REDUCED_MOTION) ctx.translate((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 8);
  // 雪地地面层（skyGradient 铺满全画布，必须在它之后补地面，否则下 28% 是天空色）
  const groundGrad = ctx.createLinearGradient(0, GROUND, 0, H);
  groundGrad.addColorStop(0, "#eef5fc"); groundGrad.addColorStop(1, "#cfdff0");
  ctx.fillStyle = groundGrad;
  ctx.fillRect(-20, GROUND, W + 40, H - GROUND + 20);
  ctx.fillStyle = "rgba(120,160,200,.6)";
  ctx.fillRect(-20, GROUND, W + 40, 2); // 地面高光边，标定落点
  // 月亮与远山
  ctx.font = "40px \"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",serif"; ctx.fillText("🌕", W - 90, 58);
  ctx.font = "30px \"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",serif";
  for (let i = 0; i < 7; i++) {
    const x = ((i * 190 - (dist * 6) % 190) + W) % (W + 60) - 30;
    ctx.fillStyle = "rgba(24,48,78,.32)"; ctx.beginPath();
    ctx.moveTo(x, GROUND - 34); ctx.lineTo(x - 11, GROUND - 2); ctx.lineTo(x + 11, GROUND - 2); ctx.closePath(); ctx.fill();
  }
  // 跑道（深色虚线压在雪面上，黎明底色下也看得见）
  ctx.fillStyle = "rgba(70,110,150,.45)";
  for (let i = 0; i < 12; i++) {
    const x = ((i * 110 - (dist * 14) % 110) + W) % (W + 60) - 30;
    ctx.fillRect(x, GROUND + 16, 52, 5);
  }
  // 里程碑牌
  MILESTONES.forEach((m) => {
    const ahead = (m - dist) * 14;
    if (ahead > -80 && ahead < W) {
      ctx.font = "34px \"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",serif"; ctx.fillText("🏁", player.x + ahead, GROUND - 4);
      const mfs = Math.min(36, Math.max(15, 15 * W / Math.max(320, canvas.clientWidth || W))); ctx.font = "bold " + mfs + "px sans-serif";
      ctx.lineJoin = "round"; ctx.strokeStyle = "rgba(8,18,32,.85)"; ctx.lineWidth = 4;
      ctx.strokeText(m + "m", player.x + ahead - 8, GROUND - 46); // 白字深描边，夜晚/黎明都可读
      ctx.fillStyle = "#fff"; ctx.fillText(m + "m", player.x + ahead - 8, GROUND - 46);
    }
  });
  // 金币与道具
  ctx.font = "26px \"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",serif";
  coinList.forEach((c) => ctx.fillText("🪙", c.x - 13, c.y + 9));
  ctx.font = "34px \"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",serif";
  items.forEach((it) => ctx.fillText(it.emoji, it.x - 17, it.y + 12));
  // 障碍（先画地面投影标定落点 R4-9：飞鸟投影更淡更小，雪球/地面障碍贴地椭圆）
  obstacles.forEach((o) => {
    if (o.smashed) return;
    if (o.x > -60 && o.x < W + 80) {
      ctx.save();
      ctx.fillStyle = o.flying ? "rgba(40,70,110,.18)" : "rgba(40,70,110,.30)";
      ctx.translate(o.x, GROUND + 4);
      ctx.scale(1, 0.22);
      ctx.beginPath(); ctx.arc(0, 0, o.flying ? 20 : 28, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    if (o.snowball) {
      ctx.save();
      ctx.translate(o.x, GROUND - 30);
      ctx.fillStyle = "#f4f9ff"; ctx.strokeStyle = "#7fa8cc"; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(0, 0, 30, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.rotate(o.spin);
      ctx.fillStyle = "#cfe3f5";
      [[-14, -8], [12, -16], [16, 12], [-10, 16]].forEach(([dx, dy]) => {
        ctx.beginPath(); ctx.arc(dx, dy, 5, 0, Math.PI * 2); ctx.fill();
      });
      ctx.restore();
      return;
    }
    ctx.font = (o.flying ? 38 : 54) + "px \"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",serif";
    ctx.fillText(o.emoji, o.x - (o.flying ? 19 : 24), o.y); // 飞鸟字形 38px，中心对齐判定 x（R4-9）
  });
  // 画外障碍边缘预警（R4-2 爆发/雪球预警）：生成点外推后障碍在画外，
  // 右边缘按障碍高度闪烁标记，入画前就给决策时间（竖屏/爆发时尤其重要）
  if (running && !paused) {
    const off = obstacles.filter((o) => !o.smashed && o.x > W + 10).sort((a, b) => a.x - b.x)[0];
    if (off && Math.floor(performance.now() / 220) % 2 === 0) {
      ctx.font = "bold 26px sans-serif"; ctx.textAlign = "right";
      ctx.fillStyle = "rgba(255,107,107,.92)";
      ctx.fillText(off.flying ? "🦉◀" : "⚠️◀", W - 6, Math.max(34, off.y - off.h / 2));
      ctx.textAlign = "left";
    }
  }
  // 玩家：光环 + 跑者（无敌帧闪烁；光环/护盾先画深色衬边，黎明底色下不被洗掉）
  const bob = !REDUCED_MOTION && player.y >= GROUND && !player.ducking ? Math.abs(Math.sin(player.runPhase)) * 7 : 0;
  if (invulnT > 0 && Math.floor(invulnT * 12) % 2 === 0) ctx.globalAlpha = 0.35;
  const halo = () => { // 老浏览器无 ellipse 时用圆回退，光环不许拖死整帧
    ctx.beginPath();
    if (typeof ctx.ellipse === "function") ctx.ellipse(player.x, player.y - 76 - bob, 17, 6, 0, 0, Math.PI * 2);
    else ctx.arc(player.x, player.y - 76 - bob, 14, 0, Math.PI * 2);
    ctx.stroke();
  };
  ctx.strokeStyle = "rgba(10,30,20,.55)"; ctx.lineWidth = 7; halo();
  ctx.strokeStyle = "#a8e6b0"; ctx.lineWidth = 4; halo();
  ctx.font = "52px \"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",serif";
  ctx.fillText(player.ducking ? "🧎‍♀️" : "🏃‍♀️", player.x - 26, player.y - bob);
  if (skateT > 0) { ctx.font = "26px \"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",serif"; ctx.fillText("🛼", player.x - 8, player.y - bob + 8); }
  if (hatT > 0) { ctx.font = "28px \"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",serif"; ctx.fillText("🎅", player.x - 24, player.y - bob - 52); }
  ctx.globalAlpha = 1;
  if (shield) {
    ctx.strokeStyle = "rgba(8,24,40,.5)"; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(player.x, player.y - 32, 42, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = "rgba(90,169,230,.85)"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(player.x, player.y - 32, 42, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.restore();
  // 彩蛋 draw 状态兜底（Q8 app 侧）：save/restore 配对 + 显式重置，
  // 彩蛋内部抛错/漏 restore 时 shadowBlur/alpha 不泄漏进后续雪花/flash
  ctx.save();
  egg("draw", ctx, { dist, player, running, W, H, GROUND });
  try { ctx.restore(); } catch (e) {}
  ctx.globalAlpha = 1; ctx.shadowBlur = 0; ctx.textAlign = "left";
  // canvas 按下涟漪（R4-13）：350ms 扩散淡出
  if (tapRipples.length) {
    const nowMs = performance.now();
    tapRipples = tapRipples.filter((r) => nowMs - r.t < 350);
    tapRipples.forEach((r) => {
      const k = (nowMs - r.t) / 350;
      ctx.save();
      ctx.globalAlpha = 0.55 * (1 - k);
      ctx.strokeStyle = "#ffd94d"; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(r.x, r.y, 8 + k * 30, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    });
    ctx.globalAlpha = 1;
  }
  // 雪花
  ctx.fillStyle = "rgba(255,255,255,.85)";
  const snowT = performance.now() / 1000;
  for (let i = 0; i < (REDUCED_MOTION ? 12 : 45); i++) {
    const sx = (i * 137 + Math.sin(snowT + i) * 22) % W;
    const sy = (i * 89 + snowT * (26 + (i % 5) * 9)) % H;
    ctx.beginPath(); ctx.arc(sx, sy, Math.min(2.2, (1.4 + (i % 3)) * Math.min(1, 900 / Math.max(320, canvas.clientWidth || 900))), 0, Math.PI * 2); ctx.fill();
  }
  if (hitFlashT > 0) { // 碰撞红色 vignette，0.25s 淡出
    const a = Math.min(1, hitFlashT / 0.25) * 0.38;
    const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, W * 0.62);
    vg.addColorStop(0, "rgba(255,60,60,0)");
    vg.addColorStop(1, "rgba(255,60,60," + a.toFixed(3) + ")");
    ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
  }
  // 事件飘字（跟玩家走）：字号按实际像素反算，目标实际约 15px（竖屏不再 8px、桌面不再 31px）
  const ffs = Math.min(36, Math.max(12, 15 * W / Math.max(320, canvas.clientWidth || W)));
  ctx.font = "bold " + ffs + "px sans-serif"; ctx.textAlign = "center"; ctx.lineJoin = "round";
  floaters.forEach((f) => {
    ctx.globalAlpha = Math.min(1, f.t / 0.3);
    ctx.strokeStyle = "rgba(8,18,32,.85)"; ctx.lineWidth = 4;
    ctx.strokeText(f.text, f.x, f.y);
    ctx.fillStyle = f.color; ctx.fillText(f.text, f.x, f.y);
  });
  ctx.globalAlpha = 1; ctx.textAlign = "left";
  const cssWNow = Math.max(320, canvas.clientWidth || W);
  if (paused) {
    ctx.fillStyle = "rgba(8,18,32,.5)"; ctx.fillRect(0, 0, W, H);
    // 暂停字号按实际像素封顶 28px（桌面不再 66px，R2-13）
    const pfs = Math.min(42, 28 * W / cssWNow);
    ctx.fillStyle = "#fff"; ctx.font = "bold " + pfs + "px sans-serif"; ctx.textAlign = "center";
    ctx.fillText("⏸ 暂停中，喘口气", W / 2, H / 2); ctx.textAlign = "left";
  }
  if (flashT > 0) {
    // flash 字号目标实际约 15px、封顶实际 20px（桌面不再 33px，R2-13）；
    // 横幅 y 下移避开左上 buffs pill：顶部实际恒约 40px（pill 底部约 32–38px，R3-2）
    const fs = Math.min(34, 20 * W / cssWNow, Math.max(12, 15 * W / cssWNow));
    const flashY = Math.max(12, 40 * W / cssWNow);
    ctx.font = "bold " + fs + "px sans-serif"; ctx.textAlign = "center";
    const tw = Math.min(W - 24, ctx.measureText(flashText).width + 44);
    const flashColors = { bad: "#ff6b6b", good: "#ffd94d", milestone: "#7dffc4", info: "#9fd8ff" };
    const fc = flashColors[flashKind] || flashColors.good;
    ctx.fillStyle = "rgba(8,18,32,.62)";
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(W / 2 - tw / 2, flashY, tw, fs + 26, 14); else ctx.rect(W / 2 - tw / 2, flashY, tw, fs + 26);
    ctx.fill();
    ctx.strokeStyle = fc; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = fc;
    ctx.fillText(flashText, W / 2, flashY + fs + 8, W - 48);
    ctx.textAlign = "left";
  }
}

// ---- 升级面板 ----
const UPGRADES = [
  { key: "stamina", el: "up-stamina", name: "💪 耐力", desc: "上限 +15" },
  { key: "speed", el: "up-speed", name: "👟 速度", desc: "更快·耐力消耗-3%/级" },
  { key: "luck", el: "up-luck", name: "🍀 幸运", desc: "道具更常出现" },
];
function upgradeCost(lv) { return 30 + lv * 35 + lv * lv * 10; } // 二次增长，拉长毕业周期
function renderUpgrades() {
  $("points").textContent = save.points;
  $("hud-best").textContent = save.best;
  UPGRADES.forEach((u) => {
    const lv = save.up[u.key], cost = upgradeCost(lv);
    const btn = $(u.el);
    const maxed = lv >= UP_MAX[u.key];
    const desc = u.key === "speed" && lv >= 8 ? "更快（减耗已满）" : u.desc; // 减耗 -3%/级、Lv.8 触顶 -24%，6–8 级仍有收益
    btn.innerHTML = u.name + " Lv." + lv + "<br>" + desc + " · " + (maxed ? "已满级" : cost + " 分" + (save.points < cost ? "（还差 " + (cost - save.points) + "）" : "")) +
      ((running || pendingFinish) && !maxed ? "（本局结束后可升级）" : "");
    btn.disabled = maxed || save.points < cost || running || pendingFinish; // 局中/暂停/完赛待无尽禁买（T3）
  });
  $("medals").textContent = (save.best >= 4219 ? "🥇 已完赛全程马拉松，传说中的冒险者！"
    : save.best >= 3000 ? "🥈 最佳成绩银牌，冲金牌吧。"
    : save.best >= 2000 ? "🥉 最佳成绩铜牌。"
    : save.best > 0 ? "最佳 " + save.best + " 米，2000 米拿铜牌。" : "") +
    (save.bestEndless > 4219 ? " 无尽最佳 " + save.bestEndless + " 米。" : "") +
    (save.bestTime > 0 ? " 最佳完赛用时 " + formatTime(save.bestTime) + "。" : "");
}
UPGRADES.forEach((u) => {
  $(u.el).addEventListener("click", () => {
    if (running || pendingFinish) return; // 局中/暂停/完赛待无尽禁买（handler 自查，不只靠 disabled，T3）
    if (save.up[u.key] >= UP_MAX[u.key]) return; // handler 自查满级
    const cost = upgradeCost(save.up[u.key]);
    if (save.points < cost) return;
    save.points -= cost; save.up[u.key]++; // 只升等级，下局 reset 时生效
    if (!persist()) flash("⚠️ 存档失败，升级可能没保存，别刷新", "bad"); // Q2：返回值不许无视
    renderUpgrades();
  });
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) { clearDuck(); if (running && !paused) togglePause(); } // 切后台清下蹲源 + 自动暂停
});
addEventListener("blur", () => { clearDuck(); if (running && !paused) togglePause(); });
reset(); viewportReady = true; updateHud(); renderUpgrades(); syncToolButtons(); draw(); // 初始化刷 sound/pause 按钮 DOM+aria
{ const sb = $("start-btn"); if (sb) { sb.disabled = false; if (sb.textContent.includes("加载")) sb.textContent = "开始跑！"; } } // 加载态结束
try {
  if (typeof renderAchievements === "function") renderAchievements(document.getElementById("achievements"));
} catch (e) {}
