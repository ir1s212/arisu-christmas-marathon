"use strict";
// 爱丽丝的圣诞马拉松：跑酷 + 耐力 + 道具 + 里程碑宝箱 + 积分升级，零依赖。
const $ = (id) => document.getElementById(id);
const REDUCED_MOTION = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const canvas = $("game"), ctx = canvas.getContext("2d");
const W = 900, H = 360, GROUND = H * 0.72;
function fitCanvas() {
  const cssW = canvas.clientWidth || W;
  const scale = Math.min(2, (window.devicePixelRatio || 1)) * cssW / W;
  const w = Math.round(W * scale), h = Math.round(H * scale);
  if (canvas.width === w && canvas.height === h) return; // 尺寸没变不重分配 backing store
  canvas.width = w; canvas.height = h;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
}
let resizeTimer = null;
if (typeof addEventListener === "function") addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { fitCanvas(); if (!running || paused) draw(); }, 100); // 防抖；暂停中 resize 也要重绘
});
fitCanvas();

// ---- 存档：最佳成绩 / 里程积分 / 升级等级 ----
const UP_MAX = { stamina: 10, speed: 8, luck: 5 };
let save = { best: 0, points: 0, runs: 0, bestEndless: 0, up: { stamina: 0, speed: 0, luck: 0 } };
try {
  const raw = JSON.parse(localStorage.getItem("arisu-marathon") || "{}");
  const clampNum = (v, max) => Math.min(max, Math.max(0, Math.floor(Number(v) || 0)));
  save.best = clampNum(raw.best, 4219); save.points = clampNum(raw.points, 999999);
  save.runs = clampNum(raw.runs, 999999); save.bestEndless = clampNum(raw.bestEndless, 999999);
  if (raw.up && typeof raw.up === "object") ["stamina","speed","luck"].forEach((k) => { save.up[k] = clampNum(raw.up[k], UP_MAX[k]); });
} catch (e) {}
function persist() { try { localStorage.setItem("arisu-marathon", JSON.stringify(save)); } catch (e) {} }

// ---- 游戏状态 ----
let running = false, paused = false, lastTs = 0, rafId = 0, lastScore = null;
// ---- 音效（WebAudio 合成，无音频文件）----
let audioCtx = null, soundOn = !(typeof ArisuMusic !== "undefined" && ArisuMusic.isMuted()), lastCoinBeep = 0;
function beep(freq, dur, type, vol) {
  if (!soundOn) return;
  try {
    audioCtx = audioCtx || (typeof ArisuMusic !== "undefined" && ArisuMusic.getContext ? ArisuMusic.getContext() : new (window.AudioContext || window.webkitAudioContext)());
    if (!audioCtx) return;
    if (audioCtx.state === "suspended") audioCtx.resume();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type || "sine"; o.frequency.value = freq;
    g.gain.setValueAtTime(vol || 0.08, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
    o.connect(g).connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + dur);
  } catch (e) {}
}
let dist, coins, stamina, speed, player, obstacles, items, coinList, spawnT, itemT, coinT;
let shield, magnetT, burstT, skateT, hatT, combo, comboT, bestCombo, hits, milestonesHit, shake, flashText, flashT, flashKind;
let invulnT, hitFlashT, floaters, duckHeld, nextKind, lastKind, seenBird, seenSnow;
let runTime, finishTime, finished4219, endless, pendingFinish, itemsSinceDrink, magnetCoins, drinksRun, skateSmashesRun;
let jumpBufferT, flashQueue, flashPrio, showTutorial, curSpeedNow, lastCoinFloaterAt, lastAnnounceAt;
const DRINK_STAMINA = 18, DRINK_PITY = 2; // 饮料 +18；连续 2 个道具无饮料则下一个强制饮料（压方差）
// duckHeld 按输入源分开计数：松开任一源不取消其他源的下蹲（键盘/按钮/下滑互不 clobber）
const duckSources = { keyboard: false, button: false, swipe: false };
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
  clearTimeout(duckTimer);
  dist = 0; coins = 0; stamina = maxStamina(); speed = baseSpeed(); curSpeedNow = speed;
  player = { x: 130, y: GROUND, vy: 0, jumps: 0, ducking: false, runPhase: 0 };
  obstacles = []; items = []; coinList = [];
  spawnT = 0.9; itemT = 3.5; coinT = 1.2;
  shield = false; magnetT = 0; burstT = 0; skateT = 0; hatT = 0;
  combo = 0; comboT = 0; bestCombo = 0; hits = 0;
  milestonesHit = new Set(); shake = 0; flashText = ""; flashT = 0; flashKind = "good";
  flashQueue = []; flashPrio = 0; lastAnnounceAt = 0; lastCoinFloaterAt = 0;
  invulnT = 0; hitFlashT = 0; floaters = []; jumpBufferT = 0;
  runTime = 0; finishTime = 0; finished4219 = false; endless = false; pendingFinish = false;
  itemsSinceDrink = 0; magnetCoins = 0; drinksRun = 0; skateSmashesRun = 0;
  showTutorial = save.runs < 3 && save.best < 1000; // 教学提示只在前 3 局（老玩家 best≥1000 直接免）
  clearDuck();
  lastKind = null; seenBird = false; seenSnow = false; nextKind = rollKind();
  egg("onDuck", false);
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
  egg("onDuck", player.ducking);
}
function setDuck(v, source) {
  source = source || "keyboard";
  if (v && (!running || paused)) return; // 暂停/未开局不许快速下落（松开清理永远允许）
  duckSources[source] = !!v;
  applyDuck();
}
function clearDuck() {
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
  if ((e.code === "Space" || e.code === "ArrowUp") && !e.repeat) { e.preventDefault(); running ? jump() : start(); }
  if (e.code === "ArrowDown") { e.preventDefault(); if (!e.repeat) setDuck(true, "keyboard"); }
  if (e.code === "KeyP" && !e.repeat) togglePause();
});
addEventListener("keyup", (e) => { if (e.code === "ArrowDown") setDuck(false, "keyboard"); });
// 画布指针：pointerdown 立即起跳（零延迟）；同一次触摸短时内下滑判定为 duck 并返还这次跳跃；
// 点月亮区域只转发彩蛋不跳；只认主指针 + 左键，右键/第二指不误跳
let activePointer = null, duckTimer = null;
canvas.addEventListener("pointerdown", (e) => {
  if (e.isPrimary === false) return;
  if (e.button !== undefined && e.button !== 0) return;
  const r = canvas.getBoundingClientRect();
  const cx = (e.clientX - r.left) / r.width * W, cy = (e.clientY - r.top) / r.height * H;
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
  // 移动阈值 + 方向判定：下滑 >24px 且纵向占主导（dy > 1.5|dx|）= 躲避手势
  if (dy > 24 && dy > Math.abs(dx) * 1.5) {
    activePointer.swiped = true;
    if (activePointer.jumped && performance.now() - activePointer.t < 300) {
      player.jumps = activePointer.jumpsBefore; // 返还被下滑手势误触的跳跃（含二段跳）
      jumpBufferT = 0;
    }
    clearTimeout(duckTimer);
    setDuck(true, "swipe"); // 空中快速下落 + 落地蹲，手指抬起后保持 400ms 再站
  }
});
function endPointer(e) {
  if (!activePointer || e.pointerId !== activePointer.id) return;
  if (activePointer.swiped) { clearTimeout(duckTimer); duckTimer = setTimeout(() => setDuck(false, "swipe"), 400); }
  activePointer = null;
}
canvas.addEventListener("pointerup", endPointer);
canvas.addEventListener("pointercancel", endPointer);
$("jump-btn").addEventListener("pointerdown", (e) => { if (e.button !== undefined && e.button !== 0) return; e.preventDefault(); running ? jump() : start(); });
$("duck-btn").addEventListener("pointerdown", (e) => { if (e.button !== undefined && e.button !== 0) return; e.preventDefault(); setDuck(true, "button"); });
$("duck-btn").addEventListener("pointerup", () => setDuck(false, "button"));
$("duck-btn").addEventListener("pointerleave", () => setDuck(false, "button"));
$("duck-btn").addEventListener("pointercancel", () => setDuck(false, "button"));
// 键盘激活（click 且 detail=0）：pointerdown 已处理鼠标/触摸，click 只补键盘回车/空格
$("jump-btn").addEventListener("click", (e) => { if (e.detail === 0) running ? jump() : start(); });
$("duck-btn").addEventListener("click", (e) => {
  if (e.detail !== 0) return;
  setDuck(true, "button"); clearTimeout(duckTimer); duckTimer = setTimeout(() => setDuck(false, "button"), 500);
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
  if (!paused) { lastTs = performance.now(); if (typeof startMusic === "function") startMusic(); scheduleLoop(); }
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
  if (pendingFinish) finalizeRun(false); // 完赛结算未落账就重开：先把积分/成就结算掉
  reset(); egg("onStart");
  save.runs++; persist();
  running = true; paused = false; lastTs = performance.now();
  syncToolButtons();
  $("overlay").hidden = true;
  setRotateHint(false);
  const cb = continueBtn(); if (cb) cb.hidden = true;
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); // 防空格误触残留焦点按钮
  renderUpgrades(); // 局中禁用升级购买
  beep(659, 0.15, "triangle", 0.07);
  if (typeof startMusic === "function") startMusic();
  scheduleLoop();
}

// 无尽模式继续按钮：优先用页面已有的，没有就动态建一个挂进 overlay-actions
function continueBtn() {
  let b = $("continue-btn") || $("endless-btn");
  if (!b && document.createElement) {
    b = document.createElement("button");
    b.id = "continue-btn"; b.type = "button"; b.textContent = "♾️ 继续无尽模式";
    if (b.style) b.style.cssText = "flex:1.2 1 0;min-width:0;white-space:nowrap;font-size:14px;padding:10px 12px";
    const host = document.querySelector ? document.querySelector(".overlay-actions") : null;
    if (host && host.appendChild) host.appendChild(b); else if ($("overlay").appendChild) $("overlay").appendChild(b);
  }
  if (b && !b._endlessWired) { b._endlessWired = true; b.addEventListener("click", continueEndless); }
  return b;
}
function continueEndless() {
  if (!pendingFinish) return;
  pendingFinish = false; endless = true;
  running = true; paused = false; lastTs = performance.now();
  $("overlay").hidden = true;
  setRotateHint(false);
  const cb = continueBtn(); if (cb) cb.hidden = true;
  syncToolButtons(); renderUpgrades();
  flash("♾️ 无尽模式！能跑多远算多远", "milestone");
  if (typeof startMusic === "function") startMusic();
  scheduleLoop();
}
// 冲线 4219：先给完赛结算（记用时），可继续无尽；积分/成就等本局真正结束时统一落账，防双发
function finishLine() {
  running = false; pendingFinish = true; finished4219 = true; finishTime = runTime;
  if (typeof stopMusic === "function") stopMusic();
  updateHud();
  lastScore = { d: 4219, coins, time: finishTime, endless: 0 };
  $("overlay-title").textContent = "🏁 4219 米完赛！用时 " + formatTime(finishTime);
  $("overlay-text").innerHTML = "🥇 全程马拉松完赛！传说中的冒险者！<br>金币 " + coins + " 枚，撞击 " + hits + " 次" +
    (bestCombo >= 2 ? "，最高擦身连击 x" + bestCombo : "") +
    "。<br>继续无尽模式挑战更远，或再跑一次（积分在本局结束时结算）。";
  $("start-btn").textContent = "再跑一次！";
  const cb = continueBtn(); if (cb) cb.hidden = false;
  $("share-btn").hidden = false;
  $("share-btn").textContent = "复制成绩，去群里晒";
  beep(880, 0.35, "triangle", 0.08);
  $("overlay").hidden = false;
  setRotateHint(true);
  announce("4219 米完赛，用时 " + formatTime(finishTime) + "，可以继续无尽模式");
  const t = $("overlay-title"); if (t && t.focus) t.focus({ preventScroll: true });
}

function gameOver() {
  if (!running) return; // 重入守卫：防重复加积分/成就计数
  running = false;
  finalizeRun(true);
}
// 本局落账：积分（距离主导：dist/35 + 金币*0.7）/ 最佳 / 成就；showOverlay=false 时静默结算（完赛后直接重开）
function finalizeRun(showOverlay) {
  pendingFinish = false;
  if (typeof stopMusic === "function") stopMusic();
  const d = Math.floor(dist);
  const distPts = Math.floor(d / 35), coinPts = Math.floor(coins * 0.7), earned = distPts + coinPts;
  save.points += earned;
  const isBest = Math.min(d, 4219) > save.best;
  if (isBest) save.best = Math.min(d, 4219);
  if (d > 4219 && d > save.bestEndless) save.bestEndless = d;
  persist();
  const medal = finished4219 || d >= 4219 ? "🥇 全程马拉松完赛！传说中的冒险者！"
    : d >= 3000 ? "🥈 银牌！离完赛只差一点点。"
    : d >= 2000 ? "🥉 铜牌！很了不起的距离。"
    : d >= 1000 ? "🎖️ 千米里程碑达成！"
    : "爱丽丝在终点等你，下次跑远一点。";
  let achText = "";
  try { // 成就模块异常不许拖死结算：overlay 照常显示
    if (typeof checkAchievements === "function") {
      const newly = checkAchievements({ dist: d, coins, hits, bestCombo, milestones: milestonesHit.size, finished: finished4219 || d >= 4219, drinks: drinksRun, skateSmashes: skateSmashesRun });
      if (newly && newly.length) achText = "<br>🏆 成就解锁：" + newly.map((a) => a.icon + a.name).join("、");
      if (newly && newly.pointsTotal) { save.points += newly.pointsTotal; persist(); achText += "（成就奖励 +" + newly.pointsTotal + " 分）"; }
    }
  } catch (e) {}
  try {
    const achEl = document.getElementById("achievements");
    if (achEl && typeof renderAchievements === "function") renderAchievements(achEl);
  } catch (e) {}
  renderUpgrades();
  lastScore = { d, coins, time: finished4219 ? finishTime : 0, endless: Math.max(0, d - 4219) };
  egg("onGameOver", d);
  if (!showOverlay) return;
  updateHud(); // 结算帧 HUD 与结算文案对齐
  $("overlay-title").textContent = "🏁 本次 " + d + " 米" + (isBest ? "（新纪录！）" : "");
  $("overlay-text").innerHTML = medal +
    (finished4219 ? "<br>4219 米完赛用时 " + formatTime(finishTime) + (d > 4219 ? "，无尽模式跑到 " + d + " 米（多跑 " + (d - 4219) + " 米）" : "") : "") +
    "<br>金币 " + coins + " 枚，撞击 " + hits + " 次，获得里程积分 " + earned +
    " 分（距离 " + distPts + " + 金币 " + coinPts + "，现有 " + save.points + " 分）" +
    (bestCombo >= 2 ? "，最高擦身连击 x" + bestCombo : "") +
    achText + "。";
  $("start-btn").textContent = "再跑一次！";
  const cb = continueBtn(); if (cb) cb.hidden = true;
  $("share-btn").hidden = false;
  $("share-btn").textContent = "复制成绩，去群里晒";
  beep(d >= 1000 ? 880 : 440, 0.35, "triangle", 0.08);
  $("overlay").hidden = false;
  setRotateHint(true);
  announce("本局结束，" + d + " 米，" + medal);
  const t = $("overlay-title"); if (t && t.focus) t.focus({ preventScroll: true });
}

// 障碍类型预抽：前 350m 只地面障碍（新手渐进），首只飞鸟固定 ~350m，轮滑期间飞鸟概率减半
function rollKind() {
  if (dist < 350) return "ground";
  if (!seenBird) return "bird";
  if (dist > 600 && Math.random() < 0.22) return "snow";
  return Math.random() < (skateT > 0 ? 0.14 : 0.28) ? "bird" : "ground";
}
// 类型间隔约束（到达间隔下限）：飞鸟后 ≥1.1s、雪球后 ≥1.0s、地面障碍后紧跟飞鸟 ≥1.05s（防物理无解组）
function minGap(last, next) {
  if (last === "bird") return 1.1;
  if (last === "snow") return 1.0;
  if (last === "ground" && next === "bird") return 1.05;
  return 0;
}
// 按到达间隔算生成间隔：雪球迎面更快、旅行时间短，生成间隔要补回差值；
// 爆发/轮滑时 curSpeed 大，旅行时间整体缩短，差值随之缩小（预警时间另靠 spawnX 保底，见 update）
function spawnInterval(last, next, cur, base) {
  const desired = Math.max(base, minGap(last, next)); // 期望到达间隔
  const travel = (k) => 820 / (cur + (k === "snow" ? 130 : 0)); // 生成点到玩家的大致旅行时间
  return Math.max(0.5, desired + travel(last) - travel(next));
}
function spawnObstacle(kind, x) {
  lastKind = kind;
  const sx = x || W + 50;
  if (kind === "snow") {
    if (!seenSnow) { seenSnow = true; if (showTutorial) flash("⚪ 雪球滚得快，提前跳！", "info"); }
    obstacles.push({
      x: sx + 10, emoji: "⚪", snowball: true, flying: false,
      w: 56, h: 62, y: GROUND, roll: 90 + Math.random() * 80, spin: 0,
    });
    return;
  }
  const flying = kind === "bird";
  if (flying && !seenBird) { seenBird = true; if (showTutorial) flash("🦉 飞鸟来了！按 ↓ 下蹲躲开", "info"); }
  const kinds = flying ? ["🦉", "🦇"] : ["🎄", "🧊", "⛄", "🪨"];
  obstacles.push({
    x: sx, emoji: kinds[Math.floor(Math.random() * kinds.length)],
    flying, w: 44, h: flying ? 36 : 58,
    y: flying ? GROUND - 52 : GROUND,
  });
}
function spawnItem() {
  let emoji;
  if (itemsSinceDrink >= DRINK_PITY) emoji = "🥤"; // 保底：连续 2 个道具无饮料，下一个强制饮料
  else {
    const pool = stamina < 30 ? ["🥤","🥤","🥤","🥤","🧲","🛡️","⚡","🛼"] : ["🥤", "🥤", "🥤", "🧲", "🛡️", "⚡", "🛼", "🎅"];
    emoji = pool[Math.floor(Math.random() * pool.length)];
  }
  itemsSinceDrink = emoji === "🥤" ? 0 : itemsSinceDrink + 1;
  items.push({ x: W + 50, y: GROUND - 46 - Math.random() * 90, emoji });
}
function spawnCoins() {
  const n = 4 + Math.floor(Math.random() * 4), y = GROUND - 40 - Math.random() * 110;
  for (let i = 0; i < n; i++) coinList.push({ x: W + 50 + i * 42, y });
}

// flash 优先级队列：bad/milestone(3) 可抢占，info 教学(2) 不被 good(1) 顶掉，同级排队
const FLASH_PRIO = { bad: 3, milestone: 3, info: 2, good: 1 };
function flash(text, kind) {
  kind = kind || "good";
  const prio = FLASH_PRIO[kind] || 1;
  if (flashT > 0 && prio < flashPrio) return; // 低优先级不顶高优先级（里程碑不被连击/道具顶掉）
  if (flashT > 0 && prio === flashPrio && prio >= 2) { // 同级重要消息排队（上限 3）
    if (flashQueue.length < 3) flashQueue.push({ text, kind });
    return;
  }
  flashText = text; flashT = 1.6; flashKind = kind; flashPrio = prio;
  // 重要 flash 进 aria-live（节流 800ms 防读屏刷屏）
  if (prio >= 2) {
    const now = performance.now();
    if (now - lastAnnounceAt > 800) { lastAnnounceAt = now; announce(text); }
  }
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
function loop(ts) {
  rafId = 0;
  if (!running || paused) return;
  const dt = Math.min(Math.max((ts - lastTs) / 1000, 0), 0.05); lastTs = ts;
  try { update(dt); draw(); }
  finally { if (running && !paused) scheduleLoop(); } // 单帧异常不许杀死主循环
}

function update(dt) {
  const curSpeed = speed * (burstT > 0 ? 1.55 : skateT > 0 ? 1.35 : 1);
  curSpeedNow = curSpeed;
  runTime += dt;
  dist += (curSpeed * dt) / 14; // 像素换算成米
  speed = Math.min(720, speed + dt * (dist > 3000 ? 2.0 : 4.2)); // 越跑越快，3000m 后放缓、封顶 720
  // 耐力消耗 1.15 + dist/1500（配合饮料 +18、保底 2 校准：无升级撞击率 0.10 完赛约 14%，见 balance-sim）；
  // 速度升级附带消耗 -4%/级（上限 -20%）；蹲伏消耗 ×1.4（长按 ↓ 躲鸟有代价，飞鸟机制不被架空）
  stamina -= dt * (1.15 + dist / 1500) * (1 - Math.min(0.2, save.up.speed * 0.04)) * (player.ducking ? 1.4 : 1);
  if (magnetT > 0) magnetT -= dt;
  if (burstT > 0) burstT -= dt;
  if (skateT > 0) skateT -= dt;
  if (hatT > 0) hatT -= dt;
  if (comboT > 0) { comboT -= dt; if (comboT <= 0) combo = 0; }
  if (jumpBufferT > 0) jumpBufferT -= dt;
  if (flashT > 0) {
    flashT -= dt;
    if (flashT <= 0 && flashQueue.length) { const q = flashQueue.shift(); flashText = q.text; flashKind = q.kind; flashPrio = FLASH_PRIO[q.kind] || 1; flashT = 1.6; }
    else if (flashT <= 0) flashPrio = 0;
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
    if (wasAirborne && jumpBufferT > 0) { jumpBufferT = 0; doJump(); } // 跳跃缓冲：落地即跳
    else if (duckHeld && !player.ducking) { player.ducking = true; egg("onDuck", true); } // 按住 ↓ 落地即蹲
  }
  player.runPhase += dt * (curSpeed / 34);

  // 生成：间隔按到达时间算（雪球迎面补差）；爆发/轮滑时生成点外推，保证预警时间 ≥0.95s
  spawnT -= dt;
  if (spawnT <= 0) {
    const spawnX = Math.max(W + 50, player.x + curSpeed * 0.95);
    spawnObstacle(nextKind || rollKind(), spawnX);
    nextKind = rollKind();
    const base = Math.max(0.62, 600 / curSpeed, 1.35 - dist / 4200) * (0.85 + Math.random() * 0.5);
    spawnT = spawnInterval(lastKind, nextKind, curSpeed, base);
  }
  itemT -= dt;
  if (itemT <= 0) { if (Math.random() < itemChance() * 4) spawnItem(); itemT = 2.6; }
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
        hits++; stamina -= 18; shake = 0.35; combo = 0; invulnT = 0.7; hitFlashT = 0.25;
        floater("-18", "#ff6b6b");
        if (!REDUCED_MOTION && typeof navigator !== "undefined" && navigator.vibrate) { try { navigator.vibrate(60); } catch (e) {} }
        flash("💥 撞上了！耐力 -18", "bad"); beep(160,0.25,"sawtooth",0.06);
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
      if (it.emoji === "🥤") { drinksRun++; // +18，溢出部分 2:1 转金币，满耐力吃也不浪费
        const gain = Math.min(DRINK_STAMINA, maxStamina() - stamina);
        const bonus = Math.floor((DRINK_STAMINA - gain) / 2);
        stamina += gain; coins += bonus;
        floater("+" + Math.round(gain), "#7dffc4");
        flash("🥤 能量饮料，耐力 +" + Math.round(gain) + (bonus ? "，溢出转金币 +" + bonus : ""));
      }
      // 计时道具重复拾取延长 50% 时长，不再覆盖浪费
      if (it.emoji === "🧲") { const ext = magnetT > 0; magnetT += ext ? 4 : 8; flash("🧲 魔法磁铁" + (ext ? "延长！" : "，金币都过来！")); }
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
      if (magnetT > 0) { // 磁铁每吸 10 币 +1 耐力，磁铁不只是金币道具
        magnetCoins += gain;
        if (magnetCoins >= 10) { magnetCoins -= 10; stamina = Math.min(maxStamina(), stamina + 1); floater("🧲+1", "#9fd8ff"); }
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
function setText(id, v) { if (hudCache[id] !== v) { hudCache[id] = v; $(id).textContent = v; } }
function updateHud() {
  setText("hud-dist", Math.floor(dist));
  setText("hud-coins", coins);
  setText("hud-best", Math.max(save.best, Math.floor(dist || 0)));
  const pct = Math.round(Math.max(0, (stamina / maxStamina()) * 100));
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
  const secs = (t) => Math.ceil(t) + "s";
  const buffText = (shield ? "🛡️" : "") + (magnetT > 0 ? "🧲" + secs(magnetT) : "") + (burstT > 0 ? "⚡" + secs(burstT) : "") +
    (skateT > 0 ? "🛼" + secs(skateT) : "") + (hatT > 0 ? "🎅" + secs(hatT) : "") + (combo >= 2 ? "🔥x" + combo : "");
  setText("buffs", buffText);
}

function draw() {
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
    ctx.globalAlpha = 0.45; ctx.fillText("🌲", x, GROUND - 6); ctx.globalAlpha = 1;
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
  // 障碍
  obstacles.forEach((o) => {
    if (o.smashed) return;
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
    ctx.fillText(o.emoji, o.x - 24, o.y);
  });
  // 玩家：光环 + 跑者（无敌帧闪烁；光环/护盾先画深色衬边，黎明底色下不被洗掉）
  const bob = !REDUCED_MOTION && player.y >= GROUND && !player.ducking ? Math.abs(Math.sin(player.runPhase)) * 7 : 0;
  if (invulnT > 0 && Math.floor(invulnT * 12) % 2 === 0) ctx.globalAlpha = 0.35;
  ctx.strokeStyle = "rgba(10,30,20,.55)"; ctx.lineWidth = 7;
  ctx.beginPath(); ctx.ellipse(player.x, player.y - 76 - bob, 17, 6, 0, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = "#a8e6b0"; ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.ellipse(player.x, player.y - 76 - bob, 17, 6, 0, 0, Math.PI * 2);
  ctx.stroke();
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
  egg("draw", ctx, { dist, player, running, W, H, GROUND });
  // 雪花
  ctx.fillStyle = "rgba(255,255,255,.85)";
  const snowT = performance.now() / 1000;
  for (let i = 0; i < (REDUCED_MOTION ? 12 : 45); i++) {
    const sx = (i * 137 + Math.sin(snowT + i) * 22) % W;
    const sy = (i * 89 + snowT * (26 + (i % 5) * 9)) % H;
    ctx.beginPath(); ctx.arc(sx, sy, 1.4 + (i % 3), 0, Math.PI * 2); ctx.fill();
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
  if (paused) {
    ctx.fillStyle = "rgba(8,18,32,.5)"; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#fff"; ctx.font = "bold 42px sans-serif"; ctx.textAlign = "center";
    ctx.fillText("⏸ 暂停中，喘口气", W / 2, H / 2); ctx.textAlign = "left";
  }
  if (flashT > 0) {
    const fs = Math.min(34, Math.max(21, 15 * W / Math.max(320, canvas.clientWidth || W)));
    ctx.font = "bold " + fs + "px sans-serif"; ctx.textAlign = "center";
    const tw = Math.min(W - 24, ctx.measureText(flashText).width + 44);
    const flashColors = { bad: "#ff6b6b", good: "#ffd94d", milestone: "#7dffc4", info: "#9fd8ff" };
    const fc = flashColors[flashKind] || flashColors.good;
    ctx.fillStyle = "rgba(8,18,32,.62)";
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(W / 2 - tw / 2, 12, tw, fs + 26, 14); else ctx.rect(W / 2 - tw / 2, 12, tw, fs + 26);
    ctx.fill();
    ctx.strokeStyle = fc; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = fc;
    ctx.fillText(flashText, W / 2, 12 + fs + 8, W - 48);
    ctx.textAlign = "left";
  }
}

// ---- 升级面板 ----
const UPGRADES = [
  { key: "stamina", el: "up-stamina", name: "💪 耐力", desc: "上限 +15" },
  { key: "speed", el: "up-speed", name: "👟 速度", desc: "更快·耐力消耗-4%/级" },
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
    const desc = u.key === "speed" && lv >= 5 ? "更快（减耗已满）" : u.desc; // Lv.5 后减耗封顶，文案如实
    btn.innerHTML = u.name + " Lv." + lv + "<br>" + desc + " · " + (maxed ? "已满级" : cost + " 分" + (save.points < cost ? "（还差 " + (cost - save.points) + "）" : "")) +
      (running && !maxed ? "（本局结束后可升级）" : "");
    btn.disabled = maxed || save.points < cost || running; // 局中（含暂停）禁买：耐力升级只加下局上限，不许暂停回血
  });
  $("medals").textContent = save.best >= 4219 ? "🥇 已完赛全程马拉松，传说中的冒险者！"
    : save.best >= 3000 ? "🥈 最佳成绩银牌，冲金牌吧。"
    : save.best >= 2000 ? "🥉 最佳成绩铜牌。"
    : save.best > 0 ? "最佳 " + save.best + " 米，2000 米拿铜牌。" : "";
}
UPGRADES.forEach((u) => {
  $(u.el).addEventListener("click", () => {
    if (running) return; // 局中/暂停禁买（handler 自查，不只靠 disabled）：杜绝花钱回血后门
    if (save.up[u.key] >= UP_MAX[u.key]) return; // handler 自查满级
    const cost = upgradeCost(save.up[u.key]);
    if (save.points < cost) return;
    save.points -= cost; save.up[u.key]++; // 只升等级，下局 reset 时生效
    persist(); renderUpgrades();
  });
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) { clearDuck(); if (running && !paused) togglePause(); } // 切后台清下蹲源 + 自动暂停
});
addEventListener("blur", () => { clearDuck(); if (running && !paused) togglePause(); });
reset(); updateHud(); renderUpgrades(); syncToolButtons(); draw(); // 初始化刷 sound/pause 按钮 DOM+aria
{ const sb = $("start-btn"); if (sb) { sb.disabled = false; if (sb.textContent.includes("加载")) sb.textContent = "开始跑！"; } } // 加载态结束
try {
  if (typeof renderAchievements === "function") renderAchievements(document.getElementById("achievements"));
} catch (e) {}
