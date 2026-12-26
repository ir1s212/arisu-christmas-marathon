"use strict";
// 爱丽丝的圣诞马拉松：跑酷 + 耐力 + 道具 + 里程碑宝箱 + 积分升级，零依赖。
const $ = (id) => document.getElementById(id);
// 减动效实时接线（S2/R6-1）：不再是加载时快照——监听 matchMedia change，
// 同步 sprites/scenery 的 setReducedMotion，effects 与逐调用 opts 每帧传
// 当前值（drawInner/loop），系统中途切换即时生效，三模块口径一致。
let REDUCED_MOTION = false;
function syncReducedMotion() {
  try {
    if (typeof ArisuSprites !== "undefined" && ArisuSprites && typeof ArisuSprites.setReducedMotion === "function")
      ArisuSprites.setReducedMotion(REDUCED_MOTION);
  } catch (e) {}
  try {
    if (typeof ArisuScenery !== "undefined" && ArisuScenery && typeof ArisuScenery.setReducedMotion === "function")
      ArisuScenery.setReducedMotion(REDUCED_MOTION);
  } catch (e) {}
  // effects 的 reduced 只在 update 里更新（S2 残留）：首帧 draw 与暂停中
  // 切换偏好后的手动 draw 都用旧值。update(0) 只同步 reduced、不推进
  // 时间（effects dt<=0 早退），初始化与每次切换都先同步再画。
  // easter 无 setReducedMotion，靠 draw state.reducedMotion 逐帧传（R7-1）。
  try {
    if (typeof ArisuEffects !== "undefined" && ArisuEffects && typeof ArisuEffects.update === "function")
      ArisuEffects.update(0, { reducedMotion: REDUCED_MOTION, running: false });
  } catch (e) {}
}
try {
  if (typeof matchMedia === "function") {
    const reducedMq = matchMedia("(prefers-reduced-motion: reduce)");
    REDUCED_MOTION = !!(reducedMq && reducedMq.matches);
    const onReducedChange = (e) => {
      REDUCED_MOTION = !!(e && e.matches);
      syncReducedMotion();
      // 非跑动时没有循环重绘，手动刷一帧让静态画面立刻按新偏好呈现
      try { if (viewportReady && player && (!running || paused)) draw(); } catch (err) {}
    };
    if (reducedMq && typeof reducedMq.addEventListener === "function") reducedMq.addEventListener("change", onReducedChange);
    else if (reducedMq && typeof reducedMq.addListener === "function") reducedMq.addListener(onReducedChange);
  }
} catch (e) {}
syncReducedMotion(); // 模块在 app.js 之前加载（index.html 顺序），初始化即同步
const canvas = $("game"), ctx = canvas.getContext("2d");
// 竖屏裁视野（W560）：窄竖屏逻辑宽 900→560 换缩放，玩家 21.8px→35px；横屏/桌面仍 900。
// 与 style.css 的约定（伙伴配 CSS 时按此）：
//   · <html>、#game-shell、#stage-wrap 上切换 class "portrait-narrow"（W=560 时有，W=900 时无）
//   · <html> 内联 CSS 变量 --game-w / --game-h（无单位数 560|900 / 360），CSS 可写 aspect-ratio: var(--game-w) / var(--game-h)
//   · canvas.dataset.logicalWidth = "560" | "900"
let W = 900;
const H = 360, GROUND = H * 0.72;
let cachedCssW = 0; // canvas.clientWidth 缓存（T10）：fitCanvas 时更新，draw 不再每帧读布局
function cssWidth() { return cachedCssW || canvas.clientWidth || W; }
let viewportReady = false; // 游戏状态声明初始化前不碰 player/invulnT（TDZ）
function isPortraitNarrow() {
  return typeof matchMedia === "function" && matchMedia("(orientation: portrait) and (max-width: 600px)").matches;
}
function toggleClass(el, name, on) {
  try { if (el && el.classList && el.classList.toggle) el.classList.toggle(name, !!on); } catch (e) {}
}
// 跑动锁滚动（R5-14）：running（含暂停）时给 html/body/#game-shell 加
// class "is-running"，CSS 伙伴据此 overscroll-behavior:none + overflow
// hidden + touch-action:none；结算/完赛待选时移除解锁，升级区可正常滚。
function setRunningLock(on) {
  try { toggleClass(document.documentElement, "is-running", on); } catch (e) {}
  try { toggleClass(document.body, "is-running", on); } catch (e) {}
  // $("game-shell") 本身可抛（S6）：逐项隔离，不许拖死 start/continueEndless
  try { toggleClass($("game-shell"), "is-running", on); } catch (e) {}
}
// DOM/提示段单项隔离（S6）：任一项抛错只丢该项，scheduleLoop 靠 finally 必达
function tryDom(fn) { try { fn(); } catch (e) {} }
// 音频等装饰性全局函数同口径隔离（T3）：版本混搭时 stopMusic/setMuted/
// isMuted 抛错只丢这一声，不许吃结算/冻屏/杀启动。音频是装饰，不许吃账。
function safeCall(fn) { try { return fn(); } catch (e) { return undefined; } }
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
  // game-shell/stage-wrap 逐项隔离（T5）：getElementById 抛错不许断掉
  // onViewportResize 后面的 fitCanvas/draw，画面拉伸不自愈
  tryDom(() => toggleClass($("game-shell"), "portrait-narrow", narrow));
  tryDom(() => toggleClass($("stage-wrap"), "portrait-narrow", narrow));
  try { canvas.dataset = canvas.dataset || {}; canvas.dataset.logicalWidth = String(W); } catch (e) {}
  if (changed && viewportReady) {
    if (player) player.x = narrow ? 100 : 130; // 竖屏玩家左移，前方视野 430→460px 补预警
    // 实体重排保到达时间（R5 code R5）：旧版按逻辑宽比例缩放距离，但速度
    // 720→640 不是 ×560/900，横→竖预警被砍 30%。改按迎面速度比缩放距玩家
    // 距离：d_new = d_old × v_new/v_old，到达时刻不变（雪球 roll 一并算）。
    const mult = (typeof burstT !== "undefined" && burstT > 0) ? 1.55
      : (typeof skateT !== "undefined" && skateT > 0) ? 1.35 : 1;
    const baseSpd = (typeof speed !== "undefined" && speed) ? speed : 330;
    const effFor = (w) => (w === 560 ? Math.min(baseSpd, 640) : baseSpd) * mult;
    const vOld = effFor(oldW), vNew = effFor(newW), anchor = player ? player.x : oldPlayerX;
    const remap = (list, withRoll) => {
      if (list) list.forEach((e) => {
        const roll = withRoll ? (e.roll || 0) : 0;
        e.x = anchor + (e.x - oldPlayerX) * ((vNew + roll) / (vOld + roll));
      });
    };
    remap(obstacles, true); remap(items, false); remap(coinList, false);
    if (floaters) floaters.forEach((e) => { e.x = anchor + (e.x - oldPlayerX) * (newW / oldW); }); // 飘字纯视觉，比例即可
    // lastSpawnTravel 与雪球实体同口径（含 roll 的迎面速度比，S14）：
    // 只按 vNew/vOld 缩放时雪球到达节奏不守恒
    if (lastSpawnTravel) {
      const lastRollV = (typeof lastKind !== "undefined" && lastKind === "snow") ? (lastRoll || 0) : 0;
      lastSpawnTravel *= (vNew + lastRollV) / (vOld + lastRollV);
    }
    // 生成计时补偿（R5）：下一个实体的旅行时间随新宽/新速变化，
    // spawnT/itemT/coinT 按旅行时间差平移，保到达节奏、不被新生成实体超车。
    const travelFor = (w, warn, roll) => {
      const px = w === 560 ? 100 : 130, v = effFor(w) + (roll || 0);
      return (Math.max(w + 50, px + v * warn) - px) / v; // 外推 spawnX 的旅行时间
    };
    if (typeof spawnT !== "undefined") {
      const roll = (typeof nextKind !== "undefined" && nextKind === "snow") ? (nextRoll || 0) : 0;
      spawnT = Math.max(0, spawnT + travelFor(oldW, 0.95, roll) - travelFor(newW, 0.95, roll));
    }
    if (typeof itemT !== "undefined") itemT = Math.max(0, itemT + travelFor(oldW, 1.1, 0) - travelFor(newW, 1.1, 0));
    if (typeof coinT !== "undefined") coinT = Math.max(0, coinT + travelFor(oldW, 1.1, 0) - travelFor(newW, 1.1, 0));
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
  cachedCssW = cssW;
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
// 双标签存档合并（T7）：save 只在启动时读入、全量写回，另一标签结算的
// 积分/最佳会被本标签陈旧副本整段覆盖。persist 前若 storage 已被别人
// 改过（与上次自己写的不一致），先把外部增量并进来再写：points 按
// 增量（外部赚/花都算，避免 max 把本标签刚花的升级分顶回来）、
// best/bestEndless/runs/升级取 max、bestTime 取最小正数。
// lastKnown = 上次与 storage 对齐的基线，外部增量只消费一次。
function snapshotSave() {
  return { points: save.points, best: save.best, runs: save.runs,
    bestEndless: save.bestEndless, bestTime: save.bestTime, up: Object.assign({}, save.up) };
}
let lastKnownSave = snapshotSave(), lastPersistedRaw = null;
function mergeExternalSave(rawText) {
  let ext;
  try { ext = JSON.parse(rawText || "{}"); } catch (e) { return; }
  if (!ext || typeof ext !== "object") return;
  const num = (v, max) => Math.min(max, Math.max(0, Math.floor(Number(v) || 0)));
  const extPoints = num(ext.points, 999999);
  save.points = Math.max(0, save.points + (extPoints - lastKnownSave.points));
  lastKnownSave.points = extPoints; // 基线先消费，写盘失败也不重复并增量
  [["best", 4219], ["runs", 999999], ["bestEndless", 999999]].forEach(([k, max]) => {
    const v = num(ext[k], max);
    if (v > save[k]) save[k] = v;
    if (v > lastKnownSave[k]) lastKnownSave[k] = v;
  });
  const bt = Number(ext.bestTime);
  if (isFinite(bt) && bt > 0) {
    if (!(save.bestTime > 0) || bt < save.bestTime) save.bestTime = Math.min(99999, bt);
    if (!(lastKnownSave.bestTime > 0) || bt < lastKnownSave.bestTime) lastKnownSave.bestTime = Math.min(99999, bt);
  }
  if (ext.up && typeof ext.up === "object") ["stamina", "speed", "luck"].forEach((k) => {
    const v = num(ext.up[k], UP_MAX[k]);
    if (v > save.up[k]) save.up[k] = v;
    if (v > lastKnownSave.up[k]) lastKnownSave.up[k] = v;
  });
}
function persist() {
  try {
    const raw = localStorage.getItem("arisu-marathon");
    if (raw && raw !== lastPersistedRaw) mergeExternalSave(raw);
    const text = JSON.stringify(save);
    localStorage.setItem("arisu-marathon", text);
    lastPersistedRaw = text; lastKnownSave = snapshotSave();
    return true;
  } catch (e) { return false; }
}
// 另一标签写档时即时并入（storage 事件只在其他标签触发），面板/HUD
// 跟着刷新，本标签下一次结算不再拿陈旧副本覆盖
if (typeof addEventListener === "function") addEventListener("storage", (e) => {
  if (!e || e.key !== "arisu-marathon" || !e.newValue) return;
  mergeExternalSave(e.newValue);
  lastPersistedRaw = e.newValue;
  tryDom(() => { if (viewportReady) { renderUpgrades(); updateHud(); } });
});

// ---- 游戏状态 ----
let running = false, paused = false, lastTs = 0, rafId = 0, lastScore = null;
// ---- 音效（WebAudio 合成，无音频文件）----
let audioCtx = null, soundOn = !safeCall(() => typeof ArisuMusic !== "undefined" && ArisuMusic && typeof ArisuMusic.isMuted === "function" && ArisuMusic.isMuted()), lastCoinBeep = 0;
function beep(freq, dur, type, vol) {
  if (!soundOn) return;
  try {
    if (audioCtx && audioCtx.state === "closed") audioCtx = null; // 共享 ctx 被系统关闭后自愈重取，不永久哑火
    if (!audioCtx && typeof ArisuMusic !== "undefined" && ArisuMusic && typeof ArisuMusic.getContext === "function")
      audioCtx = ArisuMusic.getContext();
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)(); // getContext 返回 null 时回退自建（S13）
    if (!audioCtx || audioCtx.state === "closed") { audioCtx = null; return; }
    // suspended 的冻结时钟上不排音（S4，与 fanfare 同口径）：排了会在 ctx
    // 恢复时延迟补响一声过时的 beep。尝试 resume 后放弃本声，下一声再响。
    if (audioCtx.state !== "running") { try { audioCtx.resume(); } catch (e) {} return; }
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type || "sine"; o.frequency.value = freq;
    g.gain.setValueAtTime(vol || 0.08, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
    o.connect(g).connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + dur);
  } catch (e) { audioCtx = null; } // 出错丢弃缓存，下次 beep 重新取 ctx
}
// ---- 画面重构模块守卫（scenery/sprites/effects + music 新音效）----
// 全部 typeof 守卫 + try：模块缺失/版本混搭/内部抛错只少特效，不许拖死游戏；
// 绘制类在 drawInner 里各自回退旧绘制，这里只管事件粒子与一次性音效。
let fxAnimUntil = 0; // 里程碑烟花续播截止（performance.now ms）：完赛后 loop 已停，靠它多跑几帧
function fxBurst(x, y, color, n) {
  try {
    if (typeof ArisuEffects !== "undefined" && ArisuEffects && typeof ArisuEffects.burst === "function") {
      ArisuEffects.burst(x, y, color, n);
      return true; // 真放了粒子才值得武装 fxAnimUntil 续播（S11）
    }
  } catch (e) {}
  return false;
}
function fxPresent() {
  return typeof ArisuEffects !== "undefined" && ArisuEffects && typeof ArisuEffects.update === "function";
}
function fxTrail(x, y, color) {
  try {
    if (typeof ArisuEffects !== "undefined" && ArisuEffects && typeof ArisuEffects.trail === "function")
      ArisuEffects.trail(x, y, color);
  } catch (e) {}
}
function fxReset() {
  fxAnimUntil = 0;
  try {
    if (typeof ArisuEffects !== "undefined" && ArisuEffects && typeof ArisuEffects.reset === "function")
      ArisuEffects.reset();
  } catch (e) {}
}
// 返回 true=已排程（调用方跳过旧 beep 防双响）；false=静音/节流/模块缺失（回退 beep）
function musicFanfare(kind) {
  try {
    if (typeof ArisuMusic !== "undefined" && ArisuMusic && typeof ArisuMusic.fanfare === "function")
      return !!ArisuMusic.fanfare(kind);
  } catch (e) {}
  return false;
}
function musicArpeggio(step) {
  try {
    if (typeof ArisuMusic !== "undefined" && ArisuMusic && typeof ArisuMusic.arpeggio === "function")
      return !!ArisuMusic.arpeggio(step);
  } catch (e) {}
  return false;
}
let dist, coins, stamina, speed, player, obstacles, items, coinList, spawnT, itemT, coinT;
let shield, magnetT, burstT, skateT, hatT, combo, comboT, bestCombo, hits, milestonesHit, shake, flashText, flashT, flashKind;
let invulnT, hitFlashT, floaters, duckHeld, nextKind, nextRoll, lastKind, lastRoll, lastSpawnTravel, seenBird, seenSnow;
let runTime, finishTime, finished4219, endless, pendingFinish, itemsSinceDrink, magnetCoins, drinksRun, skateSmashesRun;
let jumpBufferT, flashQueue, flashPrio, showTutorial, curSpeedNow, lastCoinFloaterAt, lastAnnounceAt;
// 分段落账：冲线即结 4219 段（finishSnapshot 为判定快照，finishSettlement 为已落账明细），
// 无尽段死亡时只结增量；finalized 防整局重复落账。
let finishSnapshot, finishSettlement, finalized;
let runCounted = false; // 本局是否已计入 save.runs（X8 单账：结算时计一次）
let duckCostTaught = false; // 蹲伏 ×1.4 代价教学：每页会话首次蹲下 flash 告知一次
const DRINK_STAMINA = 15, DRINK_PITY = 5, HIT_DAMAGE = 19; // V1 校准：保底 4→5（U5 喝到才清零后供给过冲，完美 99.9%/0.10 16.7% 双超带；保底 5+V6 满耐力待命实测完美 94.2%/0.10 12.0% 双进带，见 balance-sim，改这里必须同步 sim）
// V4 速度线堵掉分：金币串/道具判定按时间刷，跑得快判定次数少、收入少，
// 完赛率触顶后买速度曾平均掉 ~7 分。完赛用时奖励分补回：112s 起每快 1s
// +1 分、封顶 +30（无升级完赛中位 ~101s 得 ~10 分，速度满级 ~93s 得 ~19 分）。
const finishTimeBonus = (sec) => Math.max(0, Math.min(30, Math.floor(112 - sec)));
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
  fxReset(); // 新局清粒子/速度线（雪花保留不跳变）；模块缺失时无-op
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
  finishSnapshot = null; finishSettlement = null; finalized = false; runCounted = false;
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
// 月亮位置单一真相（R6-2）：优先用 scenery 导出的 moonCenter/isMoonTap
// （固定圆心 (W-70,56)、判定圆 r28、月面 alpha<0.3 时判定失效），画在
// 哪判定就在哪，不再用钉死旧坐标的 110 宽矩形死区。旧版 scenery 无
// 导出时按其漂移公式镜像；scenery 缺失时回退旧 emoji 月亮位置。
function moonAlphaAt(d) {
  const keys = [[0, 0.35], [800, 1], [1800, 0.85], [3000, 0.5], [4219, 0.12]];
  d = Math.max(0, Math.min(4219, Number(d) || 0));
  let i = 0;
  while (i < keys.length - 2 && d > keys[i + 1][0]) i++;
  const t0 = (d - keys[i][0]) / (keys[i + 1][0] - keys[i][0]);
  const t = t0 * t0 * (3 - 2 * t0); // 与 scenery samplePalette 同 smoothstep
  return keys[i][1] + (keys[i + 1][1] - keys[i][1]) * t;
}
function moonPosition() {
  const d = (typeof dist === "number" && isFinite(dist)) ? dist : 0;
  // 无尽段月亮判定不随黎明 alpha 失效（X9）：scenery 调色板 dist 钳在
  // 4219、月面 alpha 恒 0.12，旧口径无尽里月亮永久点不动、点上去变
  // 跳跃。淡月面仍在画（alpha>0.02），判定照常认；judgeDist 传夜晚
  // 距离给 easter 复核（它按 extra.dist 调 isMoonTap 查 alpha）。
  const inEndless = d > 4219 || (typeof endless !== "undefined" && endless);
  const judgeDist = inEndless ? 1200 : d;
  const s = (typeof ArisuScenery !== "undefined" && ArisuScenery) ? ArisuScenery : null;
  if (s && typeof s.moonCenter === "function") {
    try {
      const c = s.moonCenter(W);
      if (c && isFinite(c.x) && isFinite(c.y)) {
        const visible = inEndless ? true : typeof s.isMoonTap === "function"
          ? !!s.isMoonTap(W, c.x, c.y, d) : moonAlphaAt(d) >= 0.3;
        return { x: c.x, y: c.y, r: c.hitR || 28, visible, judgeDist };
      }
    } catch (e) {}
  }
  if (s && typeof s.drawBackground === "function") {
    // 旧版 scenery 月亮随距离漂移（mx = W*0.84 - mod(dist*14*0.01, 70)）
    return { x: W * 0.84 - ((d * 14 * 0.01) % 70), y: 56, r: 28, visible: inEndless || moonAlphaAt(d) >= 0.3, judgeDist };
  }
  return { x: W - 70, y: 48, r: 28, visible: true, judgeDist }; // 旧 emoji 月亮（W-90,58 字形中心附近）
}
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
  const moon = moonPosition();
  const onMoon = moon.visible && Math.hypot(cx - moon.x, cy - moon.y) <= moon.r;
  // 只转发真点中月面的 tap（旧死区点按正常跳跃、不计数）；坐标归一到
  // easter.js 现行判定区中心 (W-70,55)，月亮漂到哪都计数，真实月面
  // 位置随第 5 参传给彩蛋侧将来直接用。暂停/未开局不给奖励。
  if (running && !paused && onMoon)
    egg("onCanvasTap", W - 70, 55, W, { moonX: moon.x, moonY: moon.y, tapX: cx, tapY: cy, dist: moon.judgeDist });
  activePointer = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), jumpsBefore: player ? player.jumps : 0, jumped: false, swiped: false };
  if (!running || paused || onMoon) return;
  activePointer.jumped = player.jumps < 2;
  jump(); // 立即起跳，无人为延迟；双击即二段跳
});
canvas.addEventListener("pointermove", (e) => {
  if (!activePointer || e.pointerId !== activePointer.id || activePointer.swiped) return;
  const dx = e.clientX - activePointer.x, dy = e.clientY - activePointer.y;
  // 下滑判定（R4-13 + R5-11 防误触）：dy>16px、纵向强主导（dy>1.8|dx|），
  // 且是真手势——150ms 内滑出（快滑）或位移已 >32px（慢滑到底也算）。
  // 旧版 12px+1.5 倍：点按时手指自然滚动 13px 就误判下滑、跳跃被取消下砸；
  // 慢漂移（>150ms 才挪 16px）不再算手势。真快滑仍在 ~16px 处判定，
  // 取消误触跳上升的时机只比 12px 晚几毫秒。
  const elapsed = performance.now() - activePointer.t;
  if (dy > 16 && dy > Math.abs(dx) * 1.8 && (elapsed <= 150 || dy > 32)) {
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
  updateErrorStreak = 0; // 暂停/恢复清抛错 streak（S7 残留）：29 次后暂停再恢复，一次偶发异常不许直接强制结算
  if (paused) clearDuck(); // 进暂停清全部下蹲源，防后台松手后 duckHeld 卡死
  egg("onPause", paused);
  tryDom(syncToolButtons); // DOM 抛错不许让恢复后的循环永不启动（S6）
  if (!paused) {
    lastTs = performance.now(); loopAcc = 0;
    try { if (typeof startMusic === "function") startMusic(); } catch (e) {}
    finally { scheduleLoop(); } // 循环必达
  } else { try { if (typeof stopMusic === "function") stopMusic(); } catch (e) {} draw(); }
}
$("pause-btn").addEventListener("click", togglePause);
$("sound-btn").addEventListener("click", () => {
  soundOn = !soundOn;
  safeCall(() => { if (typeof setMuted === "function") setMuted(!soundOn); }); // T3：抛错不许让按钮文案停在旧状态
  tryDom(syncToolButtons);
  if (soundOn && running && !paused) safeCall(() => { if (typeof startMusic === "function") startMusic(); });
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
  if (domHintTimer && domHintTimer.unref) domHintTimer.unref(); // Node 测试环境不被提示定时器拖住退出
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
  // 局数不在开局计（X8 单账）：save.runs 与成就 totals.runs 同口径，
  // 都在结算时计一次（countRunOnce）；短局关页/进程被杀两边都不涨，
  // records 累计局数与 runs-10 不再对不上。persist 只做双标签合并
  // 与落盘探活，失败提前警告（R2 不许静默）。
  if (!persist()) flash("⚠️ 存档失败，本局成绩可能没保存，别刷新", "bad");
  running = true; paused = false; lastTs = performance.now(); loopAcc = 0; updateErrorStreak = 0;
  // DOM 段异常隔离（Q7/R6/S6）：overlay.hidden 最先且单独 try，之后每项
  // 各自 try——一个按钮的 DOM 故障不许让结算页盖着游戏跑；非 DOM 段
  // （setRunningLock 等）同样隔离，scheduleLoop 在 finally 必达，绝不
  // 留下 running=true、rafId=0 的死局。
  try {
    setRunningLock(true); // R5-14 跑动锁滚动
    tryDom(() => { $("overlay").hidden = true; });
    tryDom(() => setRotateHint(false));
    tryDom(() => { const cb = continueBtn(); if (cb) cb.hidden = true; });
    tryDom(syncToolButtons);
    tryDom(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); }); // 防空格误触残留焦点按钮
    tryDom(renderUpgrades); // 局中禁用升级购买
    tryDom(() => beep(659, 0.15, "triangle", 0.07));
    tryDom(() => { if (typeof startMusic === "function") startMusic(); });
  } finally { scheduleLoop(); }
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
  running = true; paused = false; lastTs = performance.now(); loopAcc = 0; updateErrorStreak = 0;
  egg("onPause", false); egg("onResume"); // 冲线时通知过彩蛋暂停/结束，进无尽通知恢复（Q9）
  // DOM 段异常隔离（Q7/R6/S6）：overlay.hidden 最先单独 try，每项各自隔离，
  // flash/announce 等非 DOM 段同样隔离，scheduleLoop 在 finally 必达——
  // 抛错不许消费掉无尽选择却不启循环、更不许结算页盖住无尽段。
  try {
    setRunningLock(true); // R5-14 无尽段同样锁滚动
    tryDom(() => { $("overlay").hidden = true; });
    tryDom(() => setRotateHint(false));
    tryDom(() => { const cb = continueBtn(); if (cb) cb.hidden = true; });
    tryDom(syncToolButtons);
    tryDom(renderUpgrades);
    tryDom(clearFlashState); // 清冲线前排队的旧 flash，无尽开场第一条必须是无尽宣告（R3-3）
    tryDom(() => flash("♾️ 无尽模式！能跑多远算多远", "milestone"));
    tryDom(() => { if (typeof startMusic === "function") startMusic(); });
  } finally { scheduleLoop(); }
}
// 纪录文案：无尽最佳 / 最佳完赛用时（结算页统一展示，T1）
function recordsText() {
  let s = "";
  if (save.bestEndless > 4219) s += "，无尽最佳 " + save.bestEndless + " 米";
  if (save.bestTime > 0) s += "，最佳完赛用时 " + formatTime(save.bestTime);
  return s;
}
// 成就落账（异常隔离）：按传入 stats 判定，奖励分入账并 persist，返回展示文案。
// persist 文案时机统一（R2）：本函数只报奖励金额、不下「已落账/存档失败」
// 结论——中间 persist 失败而调用方最后一次 persist 成功时，storage 里其实
// 全在，旧文案会同屏自相矛盾。调用方在全部入账后做最后一次 persist，
// 以那一次结果统一写文案（finishLine/finalizeRun 均如此）。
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
        persist(); // 尽快落盘缩窗口；成败结论由调用方最后一次 persist 统一报（R2）
        achText += "（成就奖励 +" + newly.pointsTotal + " 分）";
      }
    }
  } catch (e) {}
  try {
    const achEl = document.getElementById("achievements");
    if (achEl && typeof renderAchievements === "function") renderAchievements(achEl);
  } catch (e) {}
  return achText;
}
// 本局局数只计一次（X8）：冲线结算（finishLine）或整局结算
// （finalizeRun）时计入 save.runs，与成就 totals.runs 同一时点；
// 无尽段 finalize 不重复计。调用方随后 persist 落盘。
function countRunOnce() {
  if (runCounted) return;
  runCounted = true;
  save.runs++;
}
// achText 拼接去重（Q3/S14）：deferred notice 只留一遍；冲线段与无尽段
// 都解锁成就时合并成一行「成就解锁：A、B（奖励 +N 分）」，不双行。
function appendAchText(base, add) {
  if (!add) return base;
  if (base.includes("成就记录失败") && add.includes("成就记录失败")) {
    add = add.replace(/<br>🏆 成就记录失败[^<]*/, "");
  }
  const m = add.match(/<br>🏆 成就解锁：([^<（]+)(?:（成就奖励 \+(\d+) 分）)?/);
  if (m && base.includes("成就解锁：")) {
    add = add.replace(m[0], "");
    const addPts = m[2] ? Number(m[2]) : 0;
    if (/（成就奖励 \+\d+ 分）/.test(base)) {
      base = base.replace(/（成就奖励 \+(\d+) 分）/, (s, p) => "、" + m[1] + "（成就奖励 +" + (Number(p) + addPts) + " 分）");
    } else {
      base = base.replace(/(<br>🏆 成就解锁：[^<（]+)/, "$1、" + m[1] + (addPts ? "（成就奖励 +" + addPts + " 分）" : ""));
    }
  }
  return base + add;
}
// 冲线 4219：当场落账 4219 段（积分/最佳/最佳用时/成就按冲线快照判定并 persist），
// 结算页刷新/关页不丢账（T2/M1）；无尽段单独记账，死亡时只结增量（finalizeRun）。
// 成就按 4219 段快照判定：无尽段撞击不没收 no-hit，金币/连击也不靠无尽拖长刷（T4）。
function finishLine() {
  running = false; pendingFinish = true; finished4219 = true; finishTime = runTime;
  setRunningLock(false); // 完赛待选解锁滚动（R5-14）
  safeCall(() => { if (typeof stopMusic === "function") stopMusic(); }); // 先停背景乐再吹号角；抛错不许吃结算（T3）
  const fanned = musicFanfare("finish");
  finishSnapshot = {
    dist: 4219, coins, hits, bestCombo, milestones: milestonesHit.size,
    finished: true, drinks: drinksRun, skateSmashes: skateSmashesRun, finishTimeSec: finishTime,
  };
  const distPts = Math.floor(4219 / 35), coinPts = Math.floor(coins * 0.7);
  const timePts = finishTimeBonus(finishTime); // V4 用时奖励，堵速度线掉分
  const earned = distPts + coinPts + timePts;
  save.points += earned;
  save.best = 4219;
  const isBestTime = !(save.bestTime > 0) || finishTime < save.bestTime;
  if (isBestTime) save.bestTime = finishTime;
  countRunOnce(); // 本局计入局数（X8，与 totals.runs 同在冲线结算计）
  const achText = settleAchievements(finishSnapshot); // 成就奖励先入账
  const persisted = persist(); // 最后一次 persist 定文案（R2）：含成就奖励的总数落盘才算已落账
  finishSettlement = { earned, distPts, coinPts, timePts, achText, isBestTime, persisted };
  egg("onEnd", 4219); egg("onPause", true); // 通知彩蛋本段结束（Q9）：runActive 清掉，pendingFinish 输 Konami 走蓄力分支
  lastScore = { d: 4219, coins, time: finishTime, endless: 0 };
  try { updateHud(); } catch (e) {}
  try { renderUpgrades(); } catch (e) {} // 积分显示刷新；按钮因 pendingFinish 保持禁用（T3）
  try {
    $("overlay-title").textContent = "🏁 4219 米完赛！用时 " + formatTime(finishTime) + (isBestTime ? "（最佳用时！）" : "");
    $("overlay-text").innerHTML = "🥇 全程马拉松完赛！传说中的冒险者！<br>金币 " + coins + " 枚，撞击 " + hits + " 次" +
      (bestCombo >= 2 ? "，最高擦身连击 x" + bestCombo : "") +
      "，获得里程积分 " + earned + " 分（距离 " + distPts + " + 金币 " + coinPts + " + 用时奖励 " + timePts + "，现有 " + save.points + " 分，" +
      (persisted ? "已落账" : "存档失败，别刷新") + "）" +
      achText + "。<br>单局成就已按冲线时成绩判定，继续无尽只累计总距离/金币与无尽成就（无尽段不补判单局成就）。" +
      "<br>当前耐力 " + Math.max(0, Math.round(stamina)) + "，继续无尽模式将带着当前耐力挑战更远" + recordsText() + "。";
    $("start-btn").textContent = "再跑一次！";
    const cb = continueBtn(); if (cb) cb.hidden = false;
    $("share-btn").hidden = false;
    $("share-btn").textContent = "复制成绩，去群里晒";
  } catch (e) {}
  if (!fanned) beep(880, 0.35, "triangle", 0.08); // 大号角已响就不叠旧 beep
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
  setRunningLock(false); // 结算解锁滚动（R5-14）
  safeCall(() => { if (typeof stopMusic === "function") stopMusic(); }); // T3：抛错不许吃结算
  countRunOnce(); // X8：未冲线整局在此计局数；已冲线时 finishLine 已计、不重复
  // 死亡粒子续播（S11）：loop 已停时靠 fxAnimUntil 多跑几帧把击碎/
  // 撞击粒子播完，不冻在结算页后；effects 缺失不武装空转
  if (fxPresent()) fxAnimUntil = Math.max(fxAnimUntil, performance.now() + 1400);
  const d = Math.floor(dist);
  const settled4219 = !!(finished4219 && finishSnapshot && finishSettlement);
  let distPts, coinPts, earned, achText = "", isBest = false, isBestEndless = false, endlessAchNote = "";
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
      drinks: Math.max(0, drinksRun - (finishSnapshot.drinks || 0)), // R8：无尽段饮料增量进 totalDrinks 累计
      runCoins: coins, // 全程金币只更新 bestCoins（achievements 约定）
      bestCombo, milestones: 0, endlessDist: d, countRun: false, // 全程 bestCombo 只更新 totals（delta 模式不判单局 combo）
    }));
    // X6 口径写明：无尽段新越过单局成就门槛时结算页解释为什么没解锁
    // （单局成就只按 4219 冲线快照判定，防无尽拖长刷；累计/无尽照常）
    const crossed = [];
    // 饮料成就已改累计口径（drinks-total-50），无单局门槛，不进 crossed 提示
    [["金币", coins, finishSnapshot.coins, [50, 100, 200]],
     ["轮滑碾碎", skateSmashesRun, finishSnapshot.skateSmashes, [5]],
     ["擦身连击", bestCombo, finishSnapshot.bestCombo, [5, 8]]].forEach(([label, now, atFinish, thresholds]) => {
      thresholds.forEach((th) => { if ((atFinish || 0) < th && now >= th) crossed.push(label + " " + th); });
    });
    if (crossed.length) endlessAchNote = "<br>无尽段新达到单局成就门槛（" + crossed.join("、") +
      "），但单局成就只按 4219 米冲线时成绩判定、无尽段不补判；累计与无尽成就已照常记账。";
  } else {
    distPts = Math.floor(d / 35); coinPts = Math.floor(coins * 0.7); earned = distPts + coinPts;
    isBest = Math.min(d, 4219) > save.best;
    if (isBest) save.best = Math.min(d, 4219);
  }
  save.points += earned;
  if (d > 4219 && d > save.bestEndless) { save.bestEndless = d; isBestEndless = true; }
  if (!settled4219) {
    achText = settleAchievements({ dist: d, coins, hits, bestCombo, milestones: milestonesHit.size, finished: finished4219 || d >= 4219, drinks: drinksRun, skateSmashes: skateSmashesRun, endlessDist: d, finishTimeSec: finished4219 ? finishTime : 0 });
  }
  const persisted = persist(); // 最后一次 persist 定文案（R2）：成就奖励入账后再判落盘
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
          (finishSettlement.persisted ? "已在冲线时落账" : persisted ? "冲线时存档失败、本次已一并落账" : "冲线时存档失败") + "，现有 " + save.points + " 分" +
          (persisted ? "" : "，本次存档失败，别刷新") + "）"
        : "获得里程积分 " + earned + " 分（距离 " + distPts + " + 金币 " + coinPts + "，现有 " + save.points + " 分" +
          (persisted ? "" : "，存档失败，别刷新") + "）") +
      (bestCombo >= 2 ? "，最高擦身连击 x" + bestCombo : "") +
      achText + "。" + endlessAchNote;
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
  const px = player ? player.x : 130;
  // 旅行距离按外推后实际 spawnX 算（R5-12）：spawnX = max(W+50, px+迎面速×0.95)，
  // 爆发/雪球时障碍生成得更远、到达更晚，旧版按名义 W+50 算会把空档拉长。
  const travelDistFor = (k, rollV) => Math.max(W + 50, px + (cur + (k === "snow" ? (rollV || 130) : 0)) * 0.95) - px;
  const travel = (k, rollV, distV) => (distV || travelDistFor(k, rollV)) / (cur + (k === "snow" ? (rollV || 130) : 0));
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
function spawnItem(forced, excludeDrink) {
  // 保底饮料（T5/U5）：旱期到阈值强制生成，且固定站立可吃高度（GROUND-50，站立判定中心
  // GROUND-34、容差 58，不用跳）。计数喝到才清零（拾取处清），生成不清零——
  // 生成了没喝到（跳障碍错过/高空跳过）旱期继续累计，下一次判定还会补。
  // excludeDrink（V6）：保底在途/满耐力待命时判定照常出非饮料道具，只禁第二瓶。
  const pity = !excludeDrink && (forced || itemsSinceDrink >= DRINK_PITY);
  let emoji;
  if (pity) emoji = "🥤";
  else {
    // 低耐力保命池阈值按上限比例 30%（U11）：满级上限 250 时不再等到 12% 才触发
    let pool = stamina < maxStamina() * 0.3 ? ["🥤","🥤","🥤","🥤","🧲","🛡️","⚡","🛼"] : ["🥤", "🥤", "🥤", "🧲", "🛡️", "⚡", "🛼", "🎅"];
    if (excludeDrink) pool = pool.filter((e) => e !== "🥤");
    emoji = pool[Math.floor(Math.random() * pool.length)];
  }
  if (emoji !== "🥤") itemsSinceDrink = Math.min(DRINK_PITY, itemsSinceDrink + 1); // 非饮料生成算旱一格，封顶防溢出
  // 生成点速度外推（R4-7/U12）：与障碍同口径保预警，竖屏/爆发时道具不再一闪而过
  const sx = Math.max(W + 50, player.x + (curSpeedNow || speed || 330) * 1.1);
  items.push({ x: sx, y: pity ? GROUND - 50 : GROUND - 46 - Math.random() * 90, emoji });
}
// 道具判定（每 2.6s 一次）：生成门没过（旱期）也计入保底计数（T5），
// 连续 DRINK_PITY 次判定没喝到饮料后，下一次判定绕过生成门必出低空保底饮料（U5）。
// V6：保底在途时判定不堵门——照常过生成门出非饮料道具（只禁第二瓶）；
// 耐力 >80% 上限时保底不发、计数封顶待命（开局满格发保底大半溢出浪费），
// 同样照常出非饮料道具；耐力降到 80% 以下的下一次判定保底立即补发。
function spawnItemCheck() {
  const drinkOnScreen = items.some((it) => it.emoji === "🥤" && !it.got);
  if (itemsSinceDrink >= DRINK_PITY) {
    if (!drinkOnScreen && stamina <= maxStamina() * 0.8) { spawnItem(true); return; }
    if (Math.random() < itemChance() * 4) spawnItem(false, true); // 在途/满耐力：非饮料照常
    return; // 计数封顶待命，不因判定无道具溢出
  }
  if (Math.random() < itemChance() * 4) spawnItem();
  else itemsSinceDrink = Math.min(DRINK_PITY, itemsSinceDrink + 1); // 判定无道具同样算旱一格
}
function spawnCoins() {
  const n = 4 + Math.floor(Math.random() * 4), y = GROUND - 40 - Math.random() * 110;
  const sx = Math.max(W + 50, player.x + (curSpeedNow || speed || 330) * 1.1); // 金币串同样外推保预警（R4-7）
  for (let i = 0; i < n; i++) coinList.push({ x: sx + i * 42, y });
}

// flash 优先级队列（R3-3/U8/V11）：bad/milestone(3) > info 教学(2) > good(1)。
// · info 被高优先级挡住时入队重播；抢占只清 good，info/milestone 不被 bad 清掉
// · info 不设过期（V11）：旧版排队超 6s 静默丢弃，首见飞鸟教学就这么过期了；
//   队列上限 3 条、每条 1.6s，正常等待本就 <5s，过期只发生在连环抢占时，
//   那时更不该丢教学。其余条目 3.2s 过期（迟到里程碑重播串话）。
// · 队列满全是 info 时合并播报（新旧拼一条），不挤掉最旧教学（V11）。
// · good 低优先级被挡直接丢弃（道具提示过期无意义）
const FLASH_PRIO = { bad: 3, milestone: 3, info: 2, good: 1 };
function clearFlashState() { flashText = ""; flashT = 0; flashKind = "good"; flashPrio = 0; flashQueue = []; }
function pruneFlashQueue() {
  const now = performance.now();
  flashQueue = flashQueue.filter((q) => q.prio === 2 || now - (q.at || 0) < 3200);
}
// 合并播报长度上限（T8）：info 不过期 + 合并无上限曾拼出 572 字横幅，
// fillText 硬压不可读、aria-live 整串读。合并结果封顶 72 字并以 …
// 明示截断，不假装全播了。
const FLASH_MERGE_MAX = 72;
function capMergedFlash(text) {
  return text.length > FLASH_MERGE_MAX ? text.slice(0, FLASH_MERGE_MAX - 1) + "…" : text;
}
// flash 衰减/排队重播：update 子步进与 loop 特效续播共用（S11：结算后
// loop 只续播粒子时 flash 不许冻住）
function decayFlash(dt) {
  if (flashT <= 0) return;
  flashT -= dt;
  if (flashT <= 0) {
    pruneFlashQueue(); // 过期条目不重播（U8）
    if (flashQueue.length) { const q = flashQueue.shift(); showFlash(q.text, q.kind, q.prio || FLASH_PRIO[q.kind] || 1); }
    else flashPrio = 0;
  }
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
    // 队列满：先挤 good、其次 milestone/bad，info 不挤（U8/V11）
    let gi = flashQueue.findIndex((q) => q.prio < 2);
    if (gi < 0) gi = flashQueue.findIndex((q) => q.prio > 2);
    if (gi >= 0) flashQueue.splice(gi, 1);
    else if (prio < 2) return; // good 丢弃无妨
    else if (prio === 2) {
      // 全是 info 且新条目也是 info：合并进最后一条一起播报，不静默丢教学（V11）
      const last = flashQueue[flashQueue.length - 1];
      if (!last.text.includes(text)) last.text = capMergedFlash(last.text + "；" + text);
      last.at = performance.now();
      return;
    } else {
      // 全是 info 且新条目是 milestone/bad：最旧 info 合并进新条目文本一起播
      const evicted = flashQueue.shift();
      text = capMergedFlash(evicted.text + "；" + text);
    }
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
function announce(text) { try { const el = $("sr-status"); if (el) el.textContent = text; } catch (e) {} }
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
let updateErrorStreak = 0; // update 连续抛错帧数（S7 僵尸局守卫）
function loop(ts) {
  rafId = 0;
  if (paused) return;
  // 非跑动一般停循环；里程碑烟花未播完（fxAnimUntil 内）时多续几帧，
  // 否则完赛帧刚 burst 的烟花会冻在结算页后面（只更新特效+重绘，不跑物理/HUD）
  if (!running && performance.now() >= fxAnimUntil) return;
  const frameDt = Math.min(Math.max((ts - lastTs) / 1000, 0), 0.25); lastTs = ts;
  if (running) {
    loopAcc = Math.min(loopAcc + frameDt, 0.25); // 累加器封顶 0.25s（R7）：异常膨胀也不许一帧追赶上千步
    try {
      let steps = 0;
      while (loopAcc >= STEP && steps < 30 && running && !paused) {
        loopAcc -= STEP; steps++; // 先扣后跑（R7）：update 抛错也不欠账膨胀
        update(STEP);
      }
      if (loopAcc >= STEP) loopAcc = 0; // 步数封顶后剩余丢弃，与 0.25 cap 同口径
      updateErrorStreak = 0;
    } catch (e) {
      loopAcc = 0; // update 异常清累加器、不连带跳过本帧 draw（Q7/R7）
      // 僵尸局守卫（S7）：同一抛错点每帧推进半步时，冲线/死亡判定永远
      // 到不了，dist/stamina 越线也不结算。连续 30 帧抛错强制结算停局，
      // 账落盘、结算页可见，不许玩家只能刷新。单帧/偶发异常照常隔离。
      if (running && ++updateErrorStreak >= 30) {
        updateErrorStreak = 0;
        running = false; paused = false;
        clearDuck();
        try { finalizeRun(true); }
        catch (e2) { try { $("overlay").hidden = false; } catch (e3) {} setRunningLock(false); }
      }
    }
  }
  if (!running) decayFlash(frameDt); // 特效续播帧 flash 照常衰减/重播，不冻在结算页（S11）
  // 特效推进每帧一次（effects 内部按 dt 积分并 clamp，子步进里调会重复推进雪尘基线）
  try {
    if (typeof ArisuEffects !== "undefined" && ArisuEffects && typeof ArisuEffects.update === "function")
      ArisuEffects.update(frameDt, {
        running: running && !paused, speed: curSpeedNow || 0,
        reducedMotion: REDUCED_MOTION,
        frameMs: frameDt * 1000, // 喂帧时给自动质量档（S3）：EMA 降档/雪花减量不再是死接线
        playerX: player ? player.x : undefined, playerY: player ? player.y : undefined,
      });
  } catch (e) {}
  if (running && player && (burstT > 0 || skateT > 0))
    fxTrail(player.x - 18, player.y - 26, burstT > 0 ? "#ffd94d" : "#bfe9ff"); // 爆发金/轮滑冰蓝拖尾，内部限流
  if (running) { try { updateHud(); } catch (e) {} } // HUD 每帧一次（R11），不再每子步进写 DOM
  try { draw(); } catch (e) {}
  if ((running && !paused) || performance.now() < fxAnimUntil) scheduleLoop(); // 单帧异常不许杀死主循环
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
  decayFlash(dt);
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
      announce(c.m + " 米里程碑达成");
      const fx1 = fxBurst(player.x + 70, GROUND - 150, ["#ffd75e", "#ff8fb2", "#8fe3ff"], 80); // 里程碑大烟花（n≥40 烟花模式）
      const fx2 = fxBurst(player.x - 30, GROUND - 195, ["#a8e6b0", "#ffd75e", "#ffffff"], 50);
      if (fx1 || fx2) fxAnimUntil = performance.now() + 2600; // 真放了烟花才续播；模块缺失不空转 2.6s（S11）
      // 4219 的号角交给 finishLine 的 fanfare("finish")（先 stopMusic 再吹），
      // 这里一声不响（S4：旧版短路不调 fanfare 却照样 beep+140ms 第二声，
      // 与大号角双响）；fanfare 失败时 finishLine 自有 beep(880) 回退。
      if (c.m < 4219 && !musicFanfare()) { beep(784,0.2,"triangle",0.08); setTimeout(()=>beep(1047,0.25,"triangle",0.08),140); }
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
      if (burstT > 0) { o.smashed = true; flash("⚡ 极速爆发，撞碎它！"); coins += 2; fxBurst(o.x, o.y - o.h / 2, ["#ffd94d", "#fff3c4", "#ffffff"], 20); }
      else if (skateT > 0 && !o.flying) { o.smashed = true; skateSmashesRun++; coins += 3; flash("🛼 轮滑鞋碾碎障碍！金币 +3"); beep(660,0.14,"triangle",0.07); fxBurst(o.x, o.y - o.h / 2, ["#bfe9ff", "#ffffff", "#8fe3ff"], 20); }
      else if (invulnT > 0) { /* 无敌帧内穿过：不计 hit、不计连击、不耗护盾 */ }
      else if (shield) { // 护盾挡下：不计 hits、不清连击，+6 耐力，0.5s 无敌防连环
        shield = false; o.smashed = true; invulnT = 0.5;
        fxBurst(o.x, o.y - o.h / 2, ["#9fd8ff", "#5aa9e6", "#ffffff"], 18);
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
      // 飞鸟下蹲擦身计连击（X7）：下蹲 pTop=GROUND-34、鸟底 GROUND-52，
      // gap=18 正进窗口——旧版明文排除下蹲，飞鸟 combo 恒不可能，
      // combo-8 先天缺 28% 机会。站立 gap=-10（撞）、跳跃更负，都不计。
      const gap = o.flying ? pTop - oBot : oTop - pBot;
      if (gap >= 0 && gap < 64) {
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
      fxBurst(it.x, it.y, { "🥤": "#7dffc4", "🧲": "#9fd8ff", "🛡️": "#5aa9e6", "⚡": "#ffd94d", "🛼": "#bfe9ff", "🎅": "#ff8fb2" }[it.emoji] || "#ffd75e", 16);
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
      fxBurst(c.x, c.y, "#ffd75e", 9);
      // 拾取琶音随连击升调；静音/节流/模块缺失时回退旧 beep（同一 70ms 限频门）
      if (nowMs - lastCoinBeep > 70) { lastCoinBeep = nowMs; if (!musicArpeggio(combo)) beep(990,0.06,"sine",0.02); }
    }
  });

  egg("update", dt, { dist, coins, running, paused, player });
  if (!finished4219 && dist >= 4219) { dist = 4219; draw(); finishLine(); return; } // 冲线先结算，可继续无尽
  if (stamina <= 0) { stamina = 0; draw(); gameOver(); return; }
  // updateHud 不在这里（R11）：固定步长 120 步/秒，每步写 DOM 太贵；
  // loop 每帧调一次，结算路径（finishLine/finalizeRun）各自显式刷。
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
  // HUD 最佳与 records/info 带同口径封顶 4219（W12）：无尽跑到 6000 时
  // HUD 不再显示「最佳 6000」与封顶口径打架（无尽最佳在结算页另显）
  setText("hud-best", Math.min(4219, Math.max(save.best, Math.floor(dist || 0))));
  const pct = Math.round(Math.max(0, (stamina / maxStamina()) * 100));
  try { updateStaminaHud(pct); } catch (e) {} // 耐力段抛错不拖死 buffs 更新（Q7）
  const secs = (t) => Math.ceil(t) + "s";
  // 连击排最前（R6-12）：buffs pill 宽度有限 ellipsis 先吃尾部，
  // 最需要看的连击不许排最后被截掉
  const buffText = (combo >= 2 ? "🔥x" + combo : "") + (shield ? "🛡️" : "") + (magnetT > 0 ? "🧲" + secs(magnetT) : "") + (burstT > 0 ? "⚡" + secs(burstT) : "") +
    (skateT > 0 ? "🛼" + secs(skateT) : "") + (hatT > 0 ? "🎅" + secs(hatT) : "");
  setText("buffs", buffText);
}
function updateStaminaHud(pct) {
  if (hudCache.stamina !== pct) {
    // 缓存成功写完 DOM 后才记（T4）：style 抛错时不记，下帧同 pct 重试，
    // 不许文案/宽度永久陈旧（与 setText 同口径）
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
    hudCache.stamina = pct; // 全部写完才记缓存（T4）
  }
  if (pct < 25 && !REDUCED_MOTION) { // 低耐力红色脉冲警告（glow 量化缓存，R11）
    const glow = Math.round((0.45 + 0.4 * Math.sin(performance.now() / 160)) * 20) / 20;
    const shadow = "0 0 16px rgba(255,80,80," + glow.toFixed(2) + ")";
    if (hudCache.staminaShadow !== shadow) { $("stamina-fill").style.boxShadow = shadow; hudCache.staminaShadow = shadow; }
  } else if (hudCache.staminaGlow) { $("stamina-fill").style.boxShadow = ""; hudCache.staminaShadow = ""; }
  hudCache.staminaGlow = pct < 25 && !REDUCED_MOTION;
}

// ctx 状态隔离（S1/T1）：模块部分抛错时 composite/shadow/alpha/虚线/
// 变换不许泄漏进后续整帧。resetCtxState 显式重置标量状态（含 filter/
// shadowOffset/fillStyle/font/lineWidth 等 T1 点名的漏项）；drawIsolated
// 包一层 save/restore、finally 用 getTransform 捕获值还原变换，并临时
// 包装 ctx.save/restore 计数深度差：模块多 save（或 clip 后 save）再
// 抛错时补 restore 弹回原深度（clip 一并弹出）；模块多 restore 把外层
// save 弹掉时补 save 恢复深度（被弹掉的 clip/状态内容找不回，变换靠
// setTransform 还原——这是 canvas 无深度查询下能做到的上限）。
function resetCtxState() {
  try {
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.shadowBlur = 0;
    ctx.shadowColor = "rgba(0,0,0,0)";
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.filter = "none";
    ctx.fillStyle = "#000";
    ctx.strokeStyle = "#000";
    ctx.font = "10px sans-serif";
    ctx.lineWidth = 1;
    ctx.lineJoin = "miter";
    ctx.lineCap = "butt";
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.lineDashOffset = 0;
    // 只在真有虚线时清（T10：免每实体 setLineDash([]) 分配）
    if (typeof ctx.setLineDash === "function") {
      const dash = typeof ctx.getLineDash === "function" ? ctx.getLineDash() : null;
      if (!dash || dash.length) ctx.setLineDash([]);
    }
  } catch (e) {}
}
function drawIsolated(fn) {
  let savedTransform = null;
  try {
    if (typeof ctx.getTransform === "function") {
      const m = ctx.getTransform();
      if (m && isFinite(m.a) && isFinite(m.b) && isFinite(m.c) && isFinite(m.d) && isFinite(m.e) && isFinite(m.f))
        savedTransform = m;
    }
  } catch (e) {}
  try { ctx.save(); } catch (e) {}
  // 深度计数包装（T1）：只在 fn 执行期间替换，finally 还原原方法
  let depthDelta = 0, origSave = null, origRestore = null, patched = false;
  try {
    if (typeof ctx.save === "function" && typeof ctx.restore === "function") {
      origSave = ctx.save; origRestore = ctx.restore;
      ctx.save = function () { depthDelta++; return origSave.apply(ctx, arguments); };
      ctx.restore = function () { depthDelta--; return origRestore.apply(ctx, arguments); };
      patched = ctx.save !== origSave; // stub ctx 赋值被吞时不假装计数
    }
  } catch (e) { patched = false; }
  try { fn(); return true; }
  catch (e) { return false; }
  finally {
    if (patched) {
      try { ctx.save = origSave; ctx.restore = origRestore; } catch (e) {}
    }
    try { ctx.restore(); } catch (e) {}
    // 深度平衡：fn 内净 save 多了补 restore，净 restore 多了补 save
    try {
      while (depthDelta > 0) { ctx.restore(); depthDelta--; }
      while (depthDelta < 0) { ctx.save(); depthDelta++; }
    } catch (e) {}
    if (savedTransform && typeof ctx.setTransform === "function") {
      try { ctx.setTransform(savedTransform.a, savedTransform.b, savedTransform.c, savedTransform.d, savedTransform.e, savedTransform.f); } catch (e) {}
    }
    resetCtxState();
  }
}
// draw 整体异常隔离（M6）：单帧绘制失败跳过本帧，不许每帧抛错盲跑；ellipse 缺失走 arc 回退
function draw() {
  try { drawInner(); }
  catch (e) {
    try { ctx.restore(); } catch (e2) {}
    resetCtxState(); // 状态泄漏兜底（Q8/S1 app 侧）
  }
}
// 里程碑牌（R7-9 回世界层）：在 shake 内、实体之前画——牌子经过玩家
// 时被玩家/障碍盖住而不是糊脸，震屏时旗杆脚与地面同抖。边缘预警是
// 真 HUD，仍留 overlay 层（drawEdgeWarning）。
function drawMilestoneSigns() {
  MILESTONES.forEach((m) => {
    const ahead = (m - dist) * 14;
    if (ahead > -80 && ahead < W) {
      ctx.font = "34px \"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",serif"; ctx.fillText("🏁", player.x + ahead, GROUND - 4);
      const mfs = Math.min(36, Math.max(15, 15 * W / Math.max(320, cssWidth()))); ctx.font = "bold " + mfs + "px sans-serif";
      ctx.lineJoin = "round"; ctx.strokeStyle = "rgba(8,18,32,.85)"; ctx.lineWidth = 4;
      ctx.strokeText(m + "m", player.x + ahead - 8, GROUND - 46); // 白字深描边，夜晚/黎明都可读
      ctx.fillStyle = "#fff"; ctx.fillText(m + "m", player.x + ahead - 8, GROUND - 46);
    }
  });
}
// 画外障碍边缘预警（R4-2 + R5-1，R6-7 后 overlay 层）：常亮不闪烁——
// 旧版 220ms 闪烁灭相位与 640 速标记寿命 0.216s 同量级，约一半概率
// 整段不出现；减动效用户同样常亮（无闪烁即合规）。按预计到达时间
// 变色（>0.6s 黄、>0.35s 橙、其余红），图标分类型（飞鸟 🦉/雪球 ⚪/
// 地面障碍本体 emoji）；eta>1.1s 不显示（R5-12：爆发结束远障碍慢慢
// 爬时不提前假警报）。
function drawEdgeWarning() {
  if (!running || paused) return;
  const off = obstacles.filter((o) => !o.smashed && o.x > W + 10).sort((a, b) => a.x - b.x)[0];
  if (!off) return;
  const eta = (off.x - player.x) / Math.max(1, (curSpeedNow || speed || 330) + (off.roll || 0));
  if (eta > 1.1) return;
  const icon = off.snowball ? "⚪" : off.flying ? "🦉" : (off.emoji || "⚠️");
  const label = icon + "◀";
  ctx.font = "bold 26px sans-serif"; ctx.textAlign = "right";
  const my = Math.max(34, off.y - off.h / 2);
  const tw = ctx.measureText(label).width;
  ctx.fillStyle = "rgba(8,18,32,.55)";
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(W - tw - 18, my - 26, tw + 12, 34, 10); else ctx.rect(W - tw - 18, my - 26, tw + 12, 34);
  ctx.fill();
  ctx.fillStyle = eta > 0.6 ? "rgba(255,217,77,.95)" : eta > 0.35 ? "rgba(255,160,80,.95)" : "rgba(255,107,107,.95)";
  ctx.fillText(label, W - 6, my);
  ctx.textAlign = "left";
}
function drawInner() {
  const tSec = performance.now() / 1000;
  const stage = (typeof themeStage === "function") ? themeStage(dist) : undefined; // scenery 缺 stage 时按 dist 推导
  // 远景：scenery 分层视差（天空/星月/极光/远山/松林/小屋/栅栏路灯）；
  // 模块缺失或抛错回退 theme 天空 + 旧月亮小树（下方 shake 内补画），不双画
  // 部分抛错隔离（S1）：drawIsolated 包裹，状态不泄漏；回退天空是不透明
  // 满幅填充，盖住已画出的部分背景，不双画。reducedMotion 逐帧传当前值（S2）。
  // 近景震屏接线（R6-11）：scenery 提供 drawNearLayer + skipNearLayer，
  // 背景跳过近景（雪堆/栅栏/路灯），shake 内补画，与地面光池同抖对齐。
  // 旧版 scenery 无 drawNearLayer 时不跳过，近景仍在背景里画（不丢层）。
  const hasNearLayer = typeof ArisuScenery !== "undefined" && ArisuScenery && typeof ArisuScenery.drawNearLayer === "function";
  let sceneryBg = false;
  if (typeof ArisuScenery !== "undefined" && ArisuScenery && typeof ArisuScenery.drawBackground === "function")
    sceneryBg = drawIsolated(() => ArisuScenery.drawBackground(ctx, W, H, GROUND, dist, tSec, stage, { reducedMotion: REDUCED_MOTION, skipNearLayer: hasNearLayer }));
  if (!sceneryBg) {
    // theme 三件套逐个守卫：版本混搭缺 aurora 时只少极光，不许整帧抛错盲跑
    const skyOk = drawIsolated(() => {
      if (typeof skyGradient === "function") {
        skyGradient(ctx, dist, W, H);
        if (dist > 1400 && dist < 3300 && typeof aurora === "function" && typeof auroraAlpha === "function")
          aurora(ctx, tSec, W, auroraAlpha(dist));
      } else ctx.clearRect(0, 0, W, H);
    });
    if (!skyOk) { try { ctx.clearRect(0, 0, W, H); } catch (e) {} }
  }
  ctx.save();
  if (shake > 0 && !REDUCED_MOTION) ctx.translate((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 8);
  // 近景层在 shake 内补画（R6-11）：灯体与下方 drawGround 的光池同抖，
  // 栅栏脚不离地。背景抛错回退时近景照常补（盖在回退天空上）。
  if (hasNearLayer)
    drawIsolated(() => ArisuScenery.drawNearLayer(ctx, W, H, GROUND, dist, tSec, stage, { reducedMotion: REDUCED_MOTION }));
  // 地面：scenery 雪地/跑道压痕/路灯光池（在 shake 内与实体对齐）；
  // 失败回退旧雪地渐变 + 高光边 + 跑道虚线
  let sceneryGround = false;
  if (typeof ArisuScenery !== "undefined" && ArisuScenery && typeof ArisuScenery.drawGround === "function")
    sceneryGround = drawIsolated(() => ArisuScenery.drawGround(ctx, W, H, GROUND, dist, tSec, { reducedMotion: REDUCED_MOTION }));
  if (!sceneryGround) {
    // 雪地地面层（天空铺满全画布，必须在它之后补地面，否则下 28% 是天空色）
    const groundGrad = ctx.createLinearGradient(0, GROUND, 0, H);
    groundGrad.addColorStop(0, "#eef5fc"); groundGrad.addColorStop(1, "#cfdff0");
    ctx.fillStyle = groundGrad;
    ctx.fillRect(-20, GROUND, W + 40, H - GROUND + 20);
    ctx.fillStyle = "rgba(120,160,200,.6)";
    ctx.fillRect(-20, GROUND, W + 40, 2); // 地面高光边，标定落点
  }
  if (!sceneryBg) {
    // 旧月亮与远山小树（scenery 在场时它已画，不重复）
    ctx.font = "40px \"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",serif"; ctx.fillText("🌕", W - 90, 58);
    ctx.font = "30px \"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",serif";
    for (let i = 0; i < 7; i++) {
      const x = ((i * 190 - (dist * 6) % 190) + W) % (W + 60) - 30;
      ctx.fillStyle = "rgba(24,48,78,.32)"; ctx.beginPath();
      ctx.moveTo(x, GROUND - 34); ctx.lineTo(x - 11, GROUND - 2); ctx.lineTo(x + 11, GROUND - 2); ctx.closePath(); ctx.fill();
    }
  }
  if (!sceneryGround) {
    // 跑道（深色虚线压在雪面上，黎明底色下也看得见）
    ctx.fillStyle = "rgba(70,110,150,.45)";
    for (let i = 0; i < 12; i++) {
      const x = ((i * 110 - (dist * 14) % 110) + W) % (W + 60) - 30;
      ctx.fillRect(x, GROUND + 16, 52, 5);
    }
  }
  // 里程碑牌在世界层画（R7-9）：shake 内、实体之前，不糊玩家脸、
  // 旗杆脚跟地面同抖；overlay 色调/近层雪压它一档是世界一致性。
  drawIsolated(drawMilestoneSigns);
  // 特效层（远/中层雪 + 脚下雪尘 + 粒子 + 地面反光）：地面之后、实体之前；
  // 部分抛错只丢剩余粒子（已画的不重画），状态隔离不泄漏（S1）
  let effectsDrawn = false;
  if (typeof ArisuEffects !== "undefined" && ArisuEffects && typeof ArisuEffects.draw === "function")
    effectsDrawn = drawIsolated(() => ArisuEffects.draw(ctx, W, H, GROUND, tSec));
  // 金币与道具：矢量精灵优先，逐实体隔离+回退（S1）——第 2 枚抛错只回退
  // 第 2 枚的 emoji，已矢量画出的不整类重画双画。reducedMotion 逐调用传（S2）。
  const sprites = (typeof ArisuSprites !== "undefined" && ArisuSprites) ? ArisuSprites : null;
  coinList.forEach((c) => {
    const ok = sprites && typeof sprites.drawCoin === "function" &&
      drawIsolated(() => sprites.drawCoin(ctx, c, tSec, { reducedMotion: REDUCED_MOTION }));
    if (!ok) drawIsolated(() => {
      ctx.font = "26px \"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",serif";
      ctx.fillText("🪙", c.x - 13, c.y + 9);
    });
  });
  items.forEach((it) => {
    const ok = sprites && typeof sprites.drawItem === "function" &&
      drawIsolated(() => sprites.drawItem(ctx, it, tSec, { reducedMotion: REDUCED_MOTION }));
    if (!ok) drawIsolated(() => {
      ctx.font = "34px \"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",serif";
      ctx.fillText(it.emoji, it.x - 17, it.y + 12);
    });
  });
  // 障碍：矢量精灵（含地面投影/雪球滚动，模块内已画，旧投影不叠加）；
  // 逐实体隔离+回退（S1）：单个障碍抛错只回退它自己的旧 emoji + 投影
  // + 雪球手绘，其余照常矢量，不整类双画。
  obstacles.forEach((o) => {
    if (o.smashed) return;
    const ok = sprites && typeof sprites.drawObstacle === "function" &&
      drawIsolated(() => sprites.drawObstacle(ctx, o, GROUND, tSec, { reducedMotion: REDUCED_MOTION }));
    if (ok) return;
    drawIsolated(() => {
    // 地面警示盘标定判定范围（与 sprites 主绘制同语言）：地面/雪球红黄盘
    // 半径=判定半宽，飞鸟只留投影；障碍不明显时回退路径也不许糊
    if (o.smashed) return;
    if (o.x > -60 && o.x < W + 80) {
      ctx.save();
      ctx.translate(o.x, GROUND + 4);
      ctx.scale(1, 0.22);
      const pr = o.flying ? 24 : o.snowball ? 40 : 34;
      ctx.beginPath(); ctx.arc(0, 0, pr + 3, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255,255,255,.8)"; ctx.fill();
      ctx.beginPath(); ctx.arc(0, 0, pr, 0, Math.PI * 2);
      ctx.fillStyle = o.flying ? "rgba(40,70,110,.35)" : "#ffd94d"; ctx.fill();
      if (!o.flying) {
        ctx.clip();
        ctx.fillStyle = "#e03a4a";
        for (let i = -3; i <= 3; i++) ctx.fillRect(i * 15, -pr, 8, pr * 2);
      }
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
    ctx.lineJoin = "round";
    ctx.strokeStyle = "rgba(255,255,255,.9)"; ctx.lineWidth = 7; // 白描边：暗松林前先跳出来
    ctx.strokeText(o.emoji, o.x - (o.flying ? 19 : 24), o.y);
    ctx.strokeStyle = "rgba(10,20,38,.85)"; ctx.lineWidth = 3;
    ctx.strokeText(o.emoji, o.x - (o.flying ? 19 : 24), o.y);
    ctx.fillText(o.emoji, o.x - (o.flying ? 19 : 24), o.y); // 飞鸟字形 38px，中心对齐判定 x（R4-9）
    });
  });
  // 画外障碍边缘预警不在实体层画（R6-7）：挪到 effects overlay 之后
  // （见下方 drawEdgeWarning），不被色调/暗角/近层雪盖住。
  // 玩家：矢量精灵（光环/护盾圈/轮滑/圣诞帽/无敌闪烁/投影全在模块内，旧的不叠加）；
  // 隔离包裹（S1）：部分抛错状态不泄漏，回退旧光环 + emoji 跑者。
  // reducedMotion 逐调用传当前值（S2：护盾环/星芒/扇翅/无敌闪烁都归它管）。
  let playerDrawn = false;
  if (sprites && typeof sprites.drawPlayer === "function") {
    playerDrawn = drawIsolated(() => sprites.drawPlayer(ctx, player, {
      t: tSec, shield: shield, burst: burstT > 0, skate: skateT > 0,
      hat: hatT > 0, invuln: invulnT, combo: combo, reducedMotion: REDUCED_MOTION,
    }));
  }
  if (!playerDrawn) drawIsolated(() => {
  const bob = !REDUCED_MOTION && player.y >= GROUND && !player.ducking ? Math.abs(Math.sin(player.runPhase)) * 7 : 0;
  // 无敌闪烁减动效改常亮半透明（R6-1：6Hz 闪烁不许给减动效用户）
  if (invulnT > 0) ctx.globalAlpha = REDUCED_MOTION ? 0.55 : (Math.floor(invulnT * 12) % 2 === 0 ? 0.35 : 1);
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
  }); // !playerDrawn 旧玩家绘制结束
  ctx.restore();
  // 彩蛋 draw 状态兜底（Q8/S1 app 侧）：隔离包裹，彩蛋内部抛错/漏
  // restore 时 shadowBlur/alpha/composite 不泄漏进后续雪花/flash。
  // 彩虹光环对位（R6-7 双环）：easter 按旧 emoji 坐标把彩虹椭圆画在
  // player.y-76-bob，矢量精灵光环在约 player.y-54（蹲 -37.4），两环
  // 上下相距约 22px。app 传给彩蛋一个 y 平移过的 player
  // 副本（陪跑队只用 player.x，不受影响），使彩虹椭圆正落在精灵光环
  // 同位、盖住绿环读作同一光环换色；真实光环锚点随 halo 字段传出，
  // 彩蛋侧将来可直接按锚点画。emoji 回退时旧光环本就在 y-76，不平移。
  const haloOffset = !playerDrawn ? -76 : player.ducking ? -37.4 : -54;
  const eggBob = player.y >= GROUND && !player.ducking ? Math.abs(Math.sin(player.runPhase || 0)) * 7 : 0;
  // 空中时副本 y 可能越过 GROUND 让彩蛋误算 bob，runPhase 置 0 使其 bob=0
  const eggPlayer = Object.assign({}, player, {
    y: player.y + haloOffset + 76 + eggBob,
    runPhase: player.y >= GROUND ? player.runPhase : 0,
  });
  drawIsolated(() => egg("draw", ctx, {
    dist, player: eggPlayer, running, W, H, GROUND,
    // reducedMotion 逐帧传（R7-1，easter 据此静态彩虹/停星尘/驯鹿不蹦）；
    // haloShape 与实际光环同形（矢量矩形环/emoji 椭圆环，R7-2）；
    // cssW 供 easter 横幅按实际像素排版，不再自己量 canvas
    halo: { x: player.x, y: player.y + haloOffset }, reducedMotion: REDUCED_MOTION,
    haloShape: playerDrawn ? "rect" : "ellipse", cssW: cssWidth(),
  }));
  // 特效覆盖层（近层大雪花 + 速度线 + 阶段色调/光晕/暗角）：实体之后、HUD（飘字/flash）之前
  let overlayDrawn = false;
  if (typeof ArisuEffects !== "undefined" && ArisuEffects && typeof ArisuEffects.drawOverlay === "function")
    overlayDrawn = drawIsolated(() => ArisuEffects.drawOverlay(ctx, W, H, tSec, stage));
  // 画外障碍边缘预警（R6-7）：overlay 之后、flash 之前画，真 HUD
  // 不被全屏色调/暗角/近层大雪压在下面。里程碑牌已回世界层（R7-9）。
  drawIsolated(drawEdgeWarning);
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
  // 旧雪花：effects 三层雪在场时不叠加，模块全缺才回退这一层
  if (!effectsDrawn && !overlayDrawn) {
  ctx.fillStyle = "rgba(255,255,255,.85)";
  const snowT = tSec;
  for (let i = 0; i < (REDUCED_MOTION ? 12 : 45); i++) {
    const sx = (i * 137 + Math.sin(snowT + i) * 22) % W;
    const sy = (i * 89 + snowT * (26 + (i % 5) * 9)) % H;
    ctx.beginPath(); ctx.arc(sx, sy, Math.min(2.2, (1.4 + (i % 3)) * Math.min(1, 900 / Math.max(320, cssWidth()))), 0, Math.PI * 2); ctx.fill();
  }
  } // 旧雪花回退结束
  if (hitFlashT > 0) { // 碰撞红色 vignette，0.25s 淡出
    const a = Math.min(1, hitFlashT / 0.25) * 0.38;
    const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, W * 0.62);
    vg.addColorStop(0, "rgba(255,60,60,0)");
    vg.addColorStop(1, "rgba(255,60,60," + a.toFixed(3) + ")");
    ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
  }
  // 事件飘字（跟玩家走）：字号按实际像素反算，目标实际约 15px（竖屏不再 8px、桌面不再 31px）
  const ffs = Math.min(36, Math.max(12, 15 * W / Math.max(320, cssWidth())));
  ctx.font = "bold " + ffs + "px sans-serif"; ctx.textAlign = "center"; ctx.lineJoin = "round";
  floaters.forEach((f) => {
    ctx.globalAlpha = Math.min(1, f.t / 0.3);
    ctx.strokeStyle = "rgba(8,18,32,.85)"; ctx.lineWidth = 4;
    ctx.strokeText(f.text, f.x, f.y);
    ctx.fillStyle = f.color; ctx.fillText(f.text, f.x, f.y);
  });
  ctx.globalAlpha = 1; ctx.textAlign = "left";
  const cssWNow = Math.max(320, cssWidth()); // 缓存值，不每帧读布局（T10）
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
    let fs = Math.min(34, 20 * W / cssWNow, Math.max(12, 15 * W / cssWNow));
    const flashY = Math.max(12, 40 * W / cssWNow);
    ctx.font = "bold " + fs + "px sans-serif"; ctx.textAlign = "center";
    // 横幅右缘避开右上月亮区（R7-10）：月心 W-70、判定 r28，横幅宽
    // 封顶 W-220 使居中右缘恒 ≤W-110，长 flash 不再盖月亮下半截；
    // 文案超宽时降字号适配（下限 12），不再靠 maxWidth 硬压扁。
    // 横幅高 fs+14（R6-8，原 fs+26 过高与 easter 横幅叠罗汉）。
    const maxTw = Math.max(240, W - 220);
    let textW = ctx.measureText(flashText).width;
    if (textW > maxTw - 44) {
      fs = Math.max(12, fs * (maxTw - 44) / textW);
      ctx.font = "bold " + fs + "px sans-serif";
      textW = ctx.measureText(flashText).width;
    }
    const tw = Math.min(maxTw, textW + 44);
    const flashColors = { bad: "#ff6b6b", good: "#ffd94d", milestone: "#7dffc4", info: "#9fd8ff" };
    const fc = flashColors[flashKind] || flashColors.good;
    ctx.fillStyle = "rgba(8,18,32,.62)";
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(W / 2 - tw / 2, flashY, tw, fs + 14, 14); else ctx.rect(W / 2 - tw / 2, flashY, tw, fs + 14);
    ctx.fill();
    ctx.strokeStyle = fc; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = fc;
    ctx.fillText(flashText, W / 2, flashY + fs + 1, tw - 44);
    ctx.textAlign = "left";
  }
}

// ---- 升级面板 ----
// desc 与 index.html 静态按钮文案逐字同步（X3）：renderUpgrades 初始化
// 即重写按钮 innerHTML，只改静态层是死文案。排序口径：幸运第一、
// 耐力第二、速度后期刷用时（用时奖励封顶 +30 明说）。
const UPGRADES = [
  { key: "stamina", el: "up-stamina", name: "💪 耐力", desc: "上限 +15（性价比高，第二优先）" },
  { key: "speed", el: "up-speed", name: "👟 速度", desc: "更快·耐力消耗-3%/级（上限-24%）·完赛用时奖励封顶+30（后期刷用时，前期先幸运/耐力）" },
  { key: "luck", el: "up-luck", name: "🍀 幸运", desc: "道具更常出现（性价比最高，第一优先）" },
];
function upgradeCost(lv) { return 30 + lv * 35 + lv * lv * 10; } // 二次增长，拉长毕业周期
function renderUpgrades() {
  $("points").textContent = save.points;
  $("hud-best").textContent = Math.min(4219, save.best); // 与 updateHud 同口径封顶（W12）
  UPGRADES.forEach((u) => {
    const lv = save.up[u.key], cost = upgradeCost(lv);
    const btn = $(u.el);
    const maxed = lv >= UP_MAX[u.key];
    const desc = u.key === "speed" && lv >= 8 ? "更快（减耗已满）·完赛用时奖励封顶+30（后期刷用时）" : u.desc; // 减耗 -3%/级、Lv.8 触顶 -24%，6–8 级仍有收益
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
    if (!persist()) {
      // R2：非 running 时 flash 不绘制、flashT 不衰减，玩家看不见——
      // DOM 提示（rotate-hint + aria-live）为主，flash+draw 补一帧为辅。
      flash("⚠️ 存档失败，升级可能没保存，别刷新", "bad");
      showDomHint("⚠️ 存档失败，升级可能没保存，别刷新");
      draw();
    }
    renderUpgrades();
  });
});

// 切后台 vs 关页面口径（S5/W1/X1）：visibilitychange（切微信/接电话/
// 锁屏/切标签）只自动暂停、绝不结算，回来点继续（README 承诺）。
// pagehide 是真关页面/划掉 App，关页面就是终局：dist>100 的局无条件
// 结算落账，暂停与否无关——真实关页顺序正是 visibilitychange 先把局
// 自动暂停、pagehide 后到，旧版 settleOnHide 的 paused 守卫让整局
// 蒸发（手动暂停/blur 暂停后关页同理）。自动暂停保命靠的是不结算
// 的 visibilitychange，不是 pagehide 拒绝结算。dist≤100 短局不结算
// （局数也不计，X8 两边一致）。pendingFinish 时 running=false 且
// 4219 段已落账，不重复结；无尽段 running=true，finalizeRun 只结
// 增量。finalized 守卫防双事件重复落账。
function settleOnHide() {
  if (!running || !(dist > 100)) return false;
  running = false; paused = false;
  clearDuck();
  try { finalizeRun(true); }
  catch (e) { try { $("overlay").hidden = false; } catch (e2) {} setRunningLock(false); }
  return true;
}
function onVisibilityHidden() {
  if (!document.hidden) return;
  clearDuck();
  if (running && !paused) { togglePause(); persist(); } // 自动暂停 + 存档落盘，回来点继续
}
if (document.addEventListener) document.addEventListener("visibilitychange", onVisibilityHidden);
addEventListener("visibilitychange", onVisibilityHidden); // 冒泡到 window 的浏览器双注册，settle/pause 均幂等
addEventListener("pagehide", () => { settleOnHide(); });
// blur 自动暂停（T9 写明口径）：窗口仍可见但失焦（点第二块屏/系统
// 通知抢焦）也暂停防挂机，需手动继续；与 visibilitychange 双触发
// 幂等（已暂停不重复 toggle）。blur 后真关页面走 pagehide 照常结算。
addEventListener("blur", () => { clearDuck(); if (running && !paused) togglePause(); });
reset(); viewportReady = true; setRunningLock(false); updateHud(); renderUpgrades(); syncToolButtons(); draw(); // 初始化刷 sound/pause 按钮 DOM+aria
{ const sb = $("start-btn"); if (sb) { sb.disabled = false; if (sb.textContent.includes("加载")) sb.textContent = "开始跑！"; } } // 加载态结束
try {
  if (typeof renderAchievements === "function") renderAchievements(document.getElementById("achievements"));
} catch (e) {}
