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
let save = { best: 0, points: 0, up: { stamina: 0, speed: 0, luck: 0 } };
try {
  const raw = JSON.parse(localStorage.getItem("arisu-marathon") || "{}");
  const clampNum = (v, max) => Math.min(max, Math.max(0, Math.floor(Number(v) || 0)));
  save.best = clampNum(raw.best, 4219); save.points = clampNum(raw.points, 999999);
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
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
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
  dist = 0; coins = 0; stamina = maxStamina(); speed = baseSpeed();
  player = { x: 130, y: GROUND, vy: 0, jumps: 0, ducking: false, runPhase: 0 };
  obstacles = []; items = []; coinList = [];
  spawnT = 0.9; itemT = 3.5; coinT = 1.2;
  shield = false; magnetT = 0; burstT = 0; skateT = 0; hatT = 0;
  combo = 0; comboT = 0; bestCombo = 0; hits = 0;
  milestonesHit = new Set(); shake = 0; flashText = ""; flashT = 0; flashKind = "good";
  invulnT = 0; hitFlashT = 0; floaters = []; duckHeld = false;
  lastKind = null; seenBird = false; seenSnow = false; nextKind = rollKind();
  if (typeof eggs !== "undefined" && eggs) eggs.onDuck(false);
}

function jump() {
  if (!running || paused) return;
  if (player.jumps < 2) { player.vy = player.jumps === 0 ? -880 : -760; player.jumps++; player.ducking = false; if (eggs) { eggs.onDuck(false); eggs.onJump(player.jumps); } beep(player.jumps === 1 ? 520 : 700, 0.12, "triangle", 0.05); }
}
// duckHeld = 按键物理状态，player.ducking = 生效状态；空中按 ↓ 快速下落，落地自动蹲
function setDuck(v) {
  if (!running) return;
  duckHeld = v;
  if (v && player.y < GROUND - 1) player.vy = Math.max(player.vy, 900); // 空中快速下落
  player.ducking = v && player.y >= GROUND - 1;
  if (eggs) eggs.onDuck(player.ducking);
}

addEventListener("keydown", (e) => {
  if (!running && e.target && e.target.closest && e.target.closest("button,input")) return;
  if ((e.code === "Space" || e.code === "ArrowUp") && !e.repeat) { e.preventDefault(); running ? jump() : start(); }
  if (e.code === "ArrowDown") { e.preventDefault(); if (!e.repeat) setDuck(true); }
  if (e.code === "KeyP" && !e.repeat) togglePause();
});
addEventListener("keyup", (e) => { if (e.code === "ArrowDown") setDuck(false); });
canvas.addEventListener("pointerdown", (e) => {
  if (running && !paused && eggs && eggs.onCanvasTap) { // 彩蛋转发门控：暂停/未开局不给奖励
    const r = canvas.getBoundingClientRect();
    eggs.onCanvasTap((e.clientX - r.left) / r.width * W, (e.clientY - r.top) / r.height * H, W);
  }
  if (!running || paused) return;
  jump(); // 立即起跳，无人为延迟；双击即二段跳
});
let touchY = null, duckTimer = null;
canvas.addEventListener("touchstart", (e) => { touchY = e.touches[0].clientY; }, { passive: true });
canvas.addEventListener("touchmove", (e) => {
  if (touchY !== null && e.touches[0].clientY - touchY > 36) {
    // 起跳后 200ms 内下滑 = 取消跳跃转下蹲（快速下落+落地蹲）；其余情况空中下滑也是快速下落
    setDuck(true); clearTimeout(duckTimer); duckTimer = setTimeout(() => setDuck(false), 420); touchY = null;
  }
}, { passive: true });
$("jump-btn").addEventListener("pointerdown", (e) => { e.preventDefault(); running ? jump() : start(); });
$("duck-btn").addEventListener("pointerdown", (e) => { e.preventDefault(); setDuck(true); });
$("duck-btn").addEventListener("pointerup", () => setDuck(false));
$("duck-btn").addEventListener("pointerleave", () => setDuck(false));
$("duck-btn").addEventListener("pointercancel", () => setDuck(false));
$("start-btn").addEventListener("click", start);
function togglePause() {
  if (!running) return;
  paused = !paused;
  $("pause-btn").textContent = paused ? "▶ 继续" : "⏸ 暂停"; $("pause-btn").setAttribute("aria-label", paused ? "继续" : "暂停");
  if (!paused) { lastTs = performance.now(); if (typeof startMusic === "function") startMusic(); scheduleLoop(); }
  else { if (typeof stopMusic === "function") stopMusic(); draw(); }
}
$("pause-btn").addEventListener("click", togglePause);
$("sound-btn").addEventListener("click", () => {
  soundOn = !soundOn;
  $("sound-btn").textContent = soundOn ? "🔊 音效开" : "🔇 音效关";
  if (typeof setMuted === "function") setMuted(!soundOn);
  $("sound-btn").setAttribute("aria-label", soundOn ? "音效开，点击静音" : "音效关，点击取消静音");
  if (soundOn && running && !paused && typeof startMusic === "function") startMusic();
});
$("full-btn").addEventListener("click", async () => {
  try {
    if (document.fullscreenElement) { await document.exitFullscreen(); return; }
    await $("game-shell").requestFullscreen();
    if (screen.orientation && screen.orientation.lock) await screen.orientation.lock("landscape").catch(() => {});
  } catch (e) { flash("这个浏览器不支持全屏，横过来一样能玩 📱", "info"); }
});
$("share-btn").addEventListener("click", async () => {
  if (!lastScore) return;
  const text = "🎄 我在爱丽丝的圣诞马拉松跑了 " + lastScore.d + " 米，拿到 " + lastScore.coins +
    " 枚金币" + (lastScore.d >= 4219 ? "，全程完赛🥇" : "") + "！你能跑多远？\n" + location.href.split("#")[0].split("?")[0];
  try { await navigator.clipboard.writeText(text); $("share-btn").textContent = "已复制，去群里晒吧！"; }
  catch (e) { $("share-btn").textContent = "复制失败，长按成绩手动复制"; }
});

function start() {
  reset(); if (eggs) eggs.onStart(); running = true; paused = false; lastTs = performance.now();
  $("pause-btn").textContent = "⏸ 暂停";
  $("overlay").hidden = true;
  beep(659, 0.15, "triangle", 0.07);
  if (typeof startMusic === "function") startMusic();
  scheduleLoop();
}

function gameOver() {
  if (!running) return; // 重入守卫：防重复加积分/成就计数
  running = false;
  if (typeof stopMusic === "function") stopMusic();
  const d = Math.floor(dist);
  const earned = Math.floor(d / 50) + coins;
  save.points += earned;
  const isBest = d > save.best;
  if (isBest) save.best = d;
  persist(); renderUpgrades();
  const medal = d >= 4219 ? "🥇 全程马拉松完赛！传说中的冒险者！"
    : d >= 3000 ? "🥈 银牌！离完赛只差一点点。"
    : d >= 2000 ? "🥉 铜牌！很了不起的距离。"
    : d >= 1000 ? "🎖️ 千米里程碑达成！"
    : "爱丽丝在终点等你，下次跑远一点。";
  let achText = "";
  if (typeof checkAchievements === "function") {
    const newly = checkAchievements({ dist: d, coins, hits, bestCombo, milestones: milestonesHit.size, finished: d >= 4219 });
    if (newly.length) achText = "<br>🏆 成就解锁：" + newly.map((a) => a.icon + a.name).join("、");
    if (newly.pointsTotal) { save.points += newly.pointsTotal; persist(); renderUpgrades(); achText += "（成就奖励 +" + newly.pointsTotal + " 分）"; }
    const achEl = document.getElementById("achievements");
    if (achEl && typeof renderAchievements === "function") renderAchievements(achEl);
  }
  $("overlay-title").textContent = "🏁 本次 " + d + " 米" + (isBest ? "（新纪录！）" : "");
  $("overlay-text").innerHTML = medal + "<br>金币 " + coins + " 枚，撞击 " + hits + " 次，获得里程积分 " + earned +
    " 分（现有 " + save.points + " 分）" + (bestCombo >= 2 ? "，最高擦身连击 x" + bestCombo : "") +
    achText + "。<br>积分可以在下方升级耐力 / 速度 / 幸运。";
  $("start-btn").textContent = "再跑一次！";
  if (eggs) eggs.onGameOver(d);
  lastScore = { d, coins };
  $("share-btn").hidden = false;
  $("share-btn").textContent = "复制成绩，去群里晒";
  beep(d >= 1000 ? 880 : 440, 0.35, "triangle", 0.08);
  $("overlay").hidden = false;
  announce("本局结束，" + d + " 米，" + medal);
  const t = $("overlay-title"); if (t && t.focus) t.focus({ preventScroll: true });
}

// 障碍类型预抽：前 350m 只地面障碍（新手渐进），首只飞鸟固定 ~350m 并提示，雪球首现提示
function rollKind() {
  if (dist < 350) return "ground";
  if (!seenBird) return "bird";
  if (dist > 600 && Math.random() < 0.22) return "snow";
  return Math.random() < 0.28 ? "bird" : "ground";
}
// 类型间隔约束：飞鸟后 ≥1.1s、雪球后 ≥1.0s、地面障碍后紧跟飞鸟 ≥1.05s（防物理无解组）
function minGap(last, next) {
  if (last === "bird") return 1.1;
  if (last === "snow") return 1.0;
  if (last === "ground" && next === "bird") return 1.05;
  return 0;
}
function spawnObstacle(kind) {
  lastKind = kind;
  if (kind === "snow") {
    if (!seenSnow) { seenSnow = true; flash("⚪ 雪球滚得快，提前跳！", "info"); }
    obstacles.push({
      x: W + 60, emoji: "⚪", snowball: true, flying: false,
      w: 56, h: 62, y: GROUND, roll: 90 + Math.random() * 80, spin: 0,
    });
    return;
  }
  const flying = kind === "bird";
  if (flying && !seenBird) { seenBird = true; flash("🦉 飞鸟来了！按 ↓ 下蹲躲开", "info"); }
  const kinds = flying ? ["🦉", "🦇"] : ["🎄", "🧊", "⛄", "🪨"];
  obstacles.push({
    x: W + 50, emoji: kinds[Math.floor(Math.random() * kinds.length)],
    flying, w: 44, h: flying ? 36 : 58,
    y: flying ? GROUND - 52 : GROUND,
  });
}
function spawnItem() {
  const pool = stamina < 30 ? ["🥤","🥤","🥤","🥤","🧲","🛡️","⚡","🛼"] : ["🥤", "🥤", "🥤", "🧲", "🛡️", "⚡", "🛼", "🎅"];
  items.push({ x: W + 50, y: GROUND - 46 - Math.random() * 90, emoji: pool[Math.floor(Math.random() * pool.length)] });
}
function spawnCoins() {
  const n = 4 + Math.floor(Math.random() * 4), y = GROUND - 40 - Math.random() * 110;
  for (let i = 0; i < n; i++) coinList.push({ x: W + 50 + i * 42, y });
}

function flash(text, kind) { flashText = text; flashT = 1.6; flashKind = kind || "good"; }
function floater(text, color) { floaters.push({ x: player.x, y: player.y - 84, text, color, t: 0.8 }); }
function announce(text) { const el = $("sr-status"); if (el) el.textContent = text; }
const eggs = (typeof initEasterEggs === "function") ? initEasterEggs({
  flash, beep,
  addCoins: (n) => { coins += n; },
  addStamina: (n) => { stamina = Math.min(maxStamina(), stamina + n); },
}) : null;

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
  dist += (curSpeed * dt) / 14; // 像素换算成米
  speed = Math.min(720, speed + dt * (dist > 3000 ? 2.0 : 4.2)); // 越跑越快，3000m 后放缓、封顶 720
  // 速度升级附带耐力消耗 -4%/级（上限 -20%），让速度线有真收益
  stamina -= dt * (1.05 + dist / 1800) * (1 - Math.min(0.2, save.up.speed * 0.04));
  if (magnetT > 0) magnetT -= dt;
  if (burstT > 0) burstT -= dt;
  if (skateT > 0) skateT -= dt;
  if (hatT > 0) hatT -= dt;
  if (comboT > 0) { comboT -= dt; if (comboT <= 0) combo = 0; }
  if (flashT > 0) flashT -= dt;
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
  player.vy += 2400 * dt;
  player.y += player.vy * dt;
  if (player.y >= GROUND) {
    player.y = GROUND; player.vy = 0; player.jumps = 0;
    if (duckHeld && !player.ducking) { player.ducking = true; if (eggs) eggs.onDuck(true); } // 按住 ↓ 落地即蹲
  }
  player.runPhase += dt * (curSpeed / 34);

  // 生成（间隔按 curSpeed 算像素间距，爆发/轮滑期间不压缩到达间隔；叠加类型约束）
  spawnT -= dt;
  if (spawnT <= 0) {
    spawnObstacle(nextKind || rollKind());
    nextKind = rollKind();
    const base = Math.max(0.62, 600 / curSpeed, 1.35 - dist / 4200) * (0.85 + Math.random() * 0.5);
    spawnT = Math.max(base, minGap(lastKind, nextKind));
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
      if (invulnT > 0) { /* 无敌帧内穿过：不计 hit、不计连击、不耗护盾 */ }
      else if (burstT > 0) { o.smashed = true; flash("⚡ 极速爆发，撞碎它！"); coins += 2; }
      else if (skateT > 0 && !o.flying) { o.smashed = true; coins += 3; flash("🛼 轮滑鞋碾碎障碍！金币 +3"); beep(660,0.14,"triangle",0.07); }
      else if (shield) { // 护盾挡下：不计 hits、不清连击，+6 耐力，0.5s 无敌防连环
        shield = false; o.smashed = true; invulnT = 0.5;
        stamina = Math.min(maxStamina(), stamina + 6); floater("+6", "#9fd8ff");
        flash("🛡️ 绝对防御挡下撞击！耐力 +6");
      } else { // 真撞：只有这里计 hits，0.9s 无敌帧防连撞
        hits++; stamina -= 18; shake = 0.35; combo = 0; invulnT = 0.9; hitFlashT = 0.25;
        floater("-18", "#ff6b6b");
        if (!REDUCED_MOTION && typeof navigator !== "undefined" && navigator.vibrate) { try { navigator.vibrate(60); } catch (e) {} }
        flash("💥 撞上了！耐力 -18", "bad"); beep(160,0.25,"sawtooth",0.06);
      }
    }
    // 擦身而过：贴着障碍边缘通过算连击（飞鸟下蹲是例行动作，不计连击）
    if (!o.hit && !o.passed && o.x < px - 36) {
      o.passed = true;
      const gap = o.flying ? pTop - oBot : oTop - pBot;
      if (gap >= 0 && gap < 64 && !(o.flying && player.ducking)) {
        combo++; comboT = 4;
        if (combo > bestCombo) bestCombo = combo;
        coins += (1 + Math.floor(combo / 5)) * (hatT > 0 ? 2 : 1); // 奖励随连击涨
        beep(740 + combo * 60, 0.1, "triangle", 0.05);
        if (combo % 3 === 0) { stamina = Math.min(maxStamina(), stamina + 2); floater("+2", "#7dffc4"); flash("🔥 擦身连击 x" + combo + "！耐力 +2"); }
        else if (combo >= 3) flash("🔥 擦身而过，连击 x" + combo + "！");
      }
    }
  });
  // 道具
  items = items.filter((it) => it.x > -60 && !it.got);
  items.forEach((it) => {
    it.x -= curSpeed * dt;
    if (Math.abs(it.x - px) < 42 && Math.abs(it.y - (player.y - 34)) < 58) {
      it.got = true; beep(880,0.16,"triangle",0.07);
      if (it.emoji === "🥤") { // +20，溢出部分 2:1 转金币，满耐力吃也不浪费
        const gain = Math.min(20, maxStamina() - stamina);
        const bonus = Math.floor((20 - gain) / 2);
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
    if (Math.abs(c.x - px) < 40 && Math.abs(c.y - (player.y - 34)) < 56) { c.got = true; coins += hatT > 0 ? 2 : 1; const nowMs = performance.now(); if (nowMs - lastCoinBeep > 70) { lastCoinBeep = nowMs; beep(990,0.06,"sine",0.02); } }
  });

  if (eggs) eggs.update(dt, { dist, coins, running, player });
  if (dist >= 4219) { dist = 4219; draw(); gameOver(); return; }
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
  const buffText = (shield ? "🛡️" : "") + (magnetT > 0 ? "🧲" : "") + (burstT > 0 ? "⚡" : "") +
    (skateT > 0 ? "🛼" : "") + (hatT > 0 ? "🎅" : "") + (combo >= 2 ? "🔥x" + combo : "");
  setText("buffs", buffText);
}

function draw() {
  if (typeof skyGradient === "function") { skyGradient(ctx, dist, W, H); if (dist > 1400 && dist < 3300) aurora(ctx, performance.now() / 1000, W, auroraAlpha(dist)); } else ctx.clearRect(0, 0, W, H);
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
  if (eggs) eggs.draw(ctx, { dist, player, running, W, H, GROUND });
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
  // 事件飘字（跟玩家走，不用抬头读横幅）
  ctx.font = "bold 20px sans-serif"; ctx.textAlign = "center"; ctx.lineJoin = "round";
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
function upgradeCost(lv) { return 30 + lv * 35; }
function renderUpgrades() {
  $("points").textContent = save.points;
  $("hud-best").textContent = save.best;
  UPGRADES.forEach((u) => {
    const lv = save.up[u.key], cost = upgradeCost(lv);
    const btn = $(u.el);
    const maxed = lv >= UP_MAX[u.key];
    btn.innerHTML = u.name + " Lv." + lv + "<br>" + u.desc + " · " + (maxed ? "已满级" : cost + " 分" + (save.points < cost ? "（还差 " + (cost - save.points) + "）" : ""));
    btn.disabled = maxed || save.points < cost;
  });
  $("medals").textContent = save.best >= 4219 ? "🥇 已完赛全程马拉松，传说中的冒险者！"
    : save.best >= 3000 ? "🥈 最佳成绩银牌，冲金牌吧。"
    : save.best >= 2000 ? "🥉 最佳成绩铜牌。"
    : save.best > 0 ? "最佳 " + save.best + " 米，2000 米拿铜牌。" : "";
}
UPGRADES.forEach((u) => {
  $(u.el).addEventListener("click", () => {
    if (save.up[u.key] >= UP_MAX[u.key]) return; // handler 自查满级，不只靠按钮 disabled
    const cost = upgradeCost(save.up[u.key]);
    if (save.points < cost) return;
    save.points -= cost; save.up[u.key]++;
    if (running && u.key === "speed") speed += 18;
    if (running && u.key === "stamina") stamina = Math.min(maxStamina(), stamina + 15);
    persist(); renderUpgrades();
  });
});

document.addEventListener("visibilitychange", () => { if (document.hidden && running && !paused) togglePause(); });
addEventListener("blur", () => { setDuck(false); if (running && !paused) togglePause(); });
reset(); updateHud(); renderUpgrades(); draw();
if (typeof renderAchievements === "function") renderAchievements(document.getElementById("achievements"));
