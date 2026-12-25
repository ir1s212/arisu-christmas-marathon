"use strict";
// 爱丽丝的圣诞马拉松：跑酷 + 耐力 + 道具 + 里程碑宝箱 + 积分升级，零依赖。
const $ = (id) => document.getElementById(id);
const REDUCED_MOTION = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const canvas = $("game"), ctx = canvas.getContext("2d");
const W = 900, H = 360, GROUND = H * 0.72;
function fitCanvas() {
  const cssW = canvas.clientWidth || W;
  const scale = Math.min(2, (window.devicePixelRatio || 1)) * cssW / W;
  canvas.width = Math.round(W * scale); canvas.height = Math.round(H * scale);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
}
if (typeof addEventListener === "function") addEventListener("resize", () => { fitCanvas(); if (!running) draw(); });
fitCanvas();

// ---- 存档：最佳成绩 / 里程积分 / 升级等级 ----
let save = { best: 0, points: 0, up: { stamina: 0, speed: 0, luck: 0 } };
try {
  const raw = JSON.parse(localStorage.getItem("arisu-marathon") || "{}");
  const clampNum = (v, max) => Math.min(max, Math.max(0, Math.floor(Number(v) || 0)));
  save.best = clampNum(raw.best, 4219); save.points = clampNum(raw.points, 999999);
  if (raw.up && typeof raw.up === "object") ["stamina","speed","luck"].forEach((k) => { save.up[k] = clampNum(raw.up[k], k === "luck" ? 5 : 99); });
} catch (e) {}
function persist() { try { localStorage.setItem("arisu-marathon", JSON.stringify(save)); } catch (e) {} }

// ---- 游戏状态 ----
let running = false, paused = false, lastTs = 0, rafId = 0, lastScore = null;
// ---- 音效（WebAudio 合成，无音频文件）----
let audioCtx = null, soundOn = true, lastCoinBeep = 0;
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
let shield, magnetT, burstT, skateT, hatT, combo, comboT, bestCombo, hits, milestonesHit, shake, flashText, flashT;
const MILESTONES = [1000, 2000, 3000, 4219];

function maxStamina() { return 100 + save.up.stamina * 15; }
function baseSpeed() { return 330 + save.up.speed * 18; }
function itemChance() { return Math.min(0.24, 0.14 + save.up.luck * 0.02); }

function reset() {
  clearTimeout(duckTimer); clearTimeout(tapTimer);
  dist = 0; coins = 0; stamina = maxStamina(); speed = baseSpeed();
  player = { x: 130, y: GROUND, vy: 0, jumps: 0, ducking: false, runPhase: 0 };
  obstacles = []; items = []; coinList = [];
  spawnT = 0.9; itemT = 3.5; coinT = 1.2;
  shield = false; magnetT = 0; burstT = 0; skateT = 0; hatT = 0;
  combo = 0; comboT = 0; bestCombo = 0; hits = 0;
  milestonesHit = new Set(); shake = 0; flashText = ""; flashT = 0;
}

function jump() {
  if (!running || paused) return;
  if (player.jumps < 2) { player.vy = player.jumps === 0 ? -880 : -760; player.jumps++; player.ducking = false; if (eggs) eggs.onJump(player.jumps); beep(player.jumps === 1 ? 520 : 700, 0.12, "triangle", 0.05); }
}
function setDuck(v) { if (running) { player.ducking = v && player.y >= GROUND - 1; if (eggs) eggs.onDuck(player.ducking); } }

addEventListener("keydown", (e) => {
  if (!running && e.target && e.target.closest && e.target.closest("button,input")) return;
  if ((e.code === "Space" || e.code === "ArrowUp") && !e.repeat) { e.preventDefault(); running ? jump() : start(); }
  if (e.code === "ArrowDown") { e.preventDefault(); if (!e.repeat) setDuck(true); }
  if (e.code === "KeyP" && !e.repeat) togglePause();
});
addEventListener("keyup", (e) => { if (e.code === "ArrowDown") setDuck(false); });
let tapTimer = null;
canvas.addEventListener("pointerdown", (e) => {
  if (eggs && eggs.onCanvasTap) {
    const r = canvas.getBoundingClientRect();
    eggs.onCanvasTap((e.clientX - r.left) / r.width * W, (e.clientY - r.top) / r.height * H, W);
  }
  if (!running) return;
  clearTimeout(tapTimer);
  tapTimer = setTimeout(() => jump(), 110);
});
let touchY = null, duckTimer = null;
canvas.addEventListener("touchstart", (e) => { touchY = e.touches[0].clientY; }, { passive: true });
canvas.addEventListener("touchmove", (e) => {
  if (touchY !== null && e.touches[0].clientY - touchY > 36) { clearTimeout(tapTimer); setDuck(true); clearTimeout(duckTimer); duckTimer = setTimeout(() => setDuck(false), 420); touchY = null; }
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
  $("pause-btn").textContent = paused ? "▶ 继续" : "⏸ 暂停";
  if (!paused) { lastTs = performance.now(); if (typeof startMusic === "function" && soundOn) startMusic(); scheduleLoop(); }
  else { if (typeof stopMusic === "function") stopMusic(); draw(); }
}
$("pause-btn").addEventListener("click", togglePause);
$("sound-btn").addEventListener("click", () => {
  soundOn = !soundOn;
  $("sound-btn").textContent = soundOn ? "🔊 音效开" : "🔇 音效关";
  if (typeof setMuted === "function") setMuted(!soundOn);
});
$("full-btn").addEventListener("click", async () => {
  try {
    if (document.fullscreenElement) { await document.exitFullscreen(); return; }
    await $("stage-wrap").requestFullscreen();
    if (screen.orientation && screen.orientation.lock) await screen.orientation.lock("landscape").catch(() => {});
  } catch (e) { /* 不支持全屏的浏览器（iOS Safari）静默，横屏也能玩 */ }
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
  if (typeof startMusic === "function" && soundOn) startMusic();
  scheduleLoop();
}

function gameOver() {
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
    const achEl = document.getElementById("achievements");
    if (achEl && typeof renderAchievements === "function") renderAchievements(achEl);
  }
  $("overlay-title").textContent = "🏁 本次 " + d + " 米" + (isBest ? "（新纪录！）" : "");
  $("overlay-text").innerHTML = medal + "<br>金币 " + coins + " 枚，获得里程积分 " + earned +
    " 分（现有 " + save.points + " 分）" + (bestCombo >= 2 ? "，最高擦身连击 x" + bestCombo : "") +
    "。<br>积分可以在下方升级耐力 / 速度 / 幸运。";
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

function spawnObstacle() {
  if (dist > 600 && Math.random() < 0.22) {
    obstacles.push({
      x: W + 60, emoji: "⚪", snowball: true, flying: false,
      w: 56, h: 62, y: GROUND, roll: 90 + Math.random() * 80, spin: 0,
    });
    return;
  }
  const flying = Math.random() < 0.28;
  const kinds = flying ? ["🦉", "🦇"] : ["🎄", "🧊", "⛄", "🪨"];
  obstacles.push({
    x: W + 50, emoji: kinds[Math.floor(Math.random() * kinds.length)],
    flying, w: 44, h: flying ? 36 : 58,
    y: flying ? GROUND - 52 : GROUND,
  });
}
function spawnItem() {
  const pool = stamina < 35 ? ["🥤","🥤","🥤","🥤","🥤","🧲","⚡","🛼"] : ["🥤", "🥤", "🥤", "🧲", "🛡️", "⚡", "🛼", "🎅"];
  items.push({ x: W + 50, y: GROUND - 46 - Math.random() * 90, emoji: pool[Math.floor(Math.random() * pool.length)] });
}
function spawnCoins() {
  const n = 4 + Math.floor(Math.random() * 4), y = GROUND - 40 - Math.random() * 110;
  for (let i = 0; i < n; i++) coinList.push({ x: W + 50 + i * 42, y });
}

function flash(text) { flashText = text; flashT = 1.6; }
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
  const dt = Math.min((ts - lastTs) / 1000, 0.033); lastTs = ts;
  update(dt); draw();
  if (running) scheduleLoop();
}

function update(dt) {
  const curSpeed = speed * (burstT > 0 ? 1.55 : skateT > 0 ? 1.35 : 1);
  dist += (curSpeed * dt) / 14; // 像素换算成米
  speed += dt * 4.2; // 越跑越快
  stamina -= dt * (1.05 + dist / 2600);
  if (magnetT > 0) magnetT -= dt;
  if (burstT > 0) burstT -= dt;
  if (skateT > 0) skateT -= dt;
  if (hatT > 0) hatT -= dt;
  if (comboT > 0) { comboT -= dt; if (comboT <= 0) combo = 0; }
  if (flashT > 0) flashT -= dt;
  if (shake > 0) shake -= dt;

  // 里程碑宝箱
  MILESTONES.forEach((m) => {
    if (dist >= m && !milestonesHit.has(m)) {
      milestonesHit.add(m);
      stamina = Math.min(maxStamina(), stamina + 22);
      coins += 10;
      flash("🎁 " + m + " 米里程碑宝箱！耐力 +22，金币 +10"); announce(m + " 米里程碑达成"); beep(784,0.2,"triangle",0.08); setTimeout(()=>beep(1047,0.25,"triangle",0.08),140);
    }
  });

  // 玩家物理
  player.vy += 2400 * dt;
  player.y += player.vy * dt;
  if (player.y >= GROUND) { player.y = GROUND; player.vy = 0; player.jumps = 0; }
  player.runPhase += dt * (curSpeed / 34);

  // 生成
  spawnT -= dt;
  if (spawnT <= 0) { spawnObstacle(); spawnT = Math.max(0.62, 600 / speed, 1.35 - dist / 4200) * (0.85 + Math.random() * 0.5); } // 高速时保证落点间距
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
      o.hit = true; hits++;
      if (burstT > 0) { o.smashed = true; flash("⚡ 极速爆发，撞碎它！"); coins += 2; }
      else if (skateT > 0 && !o.flying) { o.smashed = true; coins += 3; flash("🛼 轮滑鞋碾碎障碍！金币 +3"); beep(660,0.14,"triangle",0.07); }
      else if (shield) { shield = false; o.smashed = true; combo = 0; flash("🛡️ 绝对防御挡下了一次撞击！"); }
      else { stamina -= 18; shake = 0.35; combo = 0; flash("💥 撞上了！耐力 -18"); beep(160,0.25,"sawtooth",0.06); }
    }
    // 擦身而过：贴着障碍边缘通过算连击
    if (!o.hit && !o.passed && o.x < px - 36) {
      o.passed = true;
      const gap = o.flying ? pTop - oBot : oTop - pBot;
      if (gap >= 0 && gap < 48) {
        combo++; comboT = 6;
        if (combo > bestCombo) bestCombo = combo;
        coins += hatT > 0 ? 2 : 1;
        beep(740 + combo * 60, 0.1, "triangle", 0.05);
        if (combo % 5 === 0) { stamina = Math.min(maxStamina(), stamina + 4); flash("🔥 擦身连击 x" + combo + "！耐力 +4"); }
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
      if (it.emoji === "🥤") { stamina = Math.min(maxStamina(), stamina + 26); flash("🥤 能量饮料，耐力 +26"); }
      if (it.emoji === "🧲") { magnetT = 8; flash("🧲 魔法磁铁，金币都过来！"); }
      if (it.emoji === "🛡️") { if (shield) { stamina = Math.min(maxStamina(), stamina + 10); flash("🛡️ 已有护盾，转化为耐力 +10"); } else { shield = true; flash("🛡️ 绝对防御已就绪"); } }
      if (it.emoji === "⚡") { burstT = 3.2; flash("⚡ 极速爆发！"); }
      if (it.emoji === "🛼") { skateT = 5; flash("🛼 轮滑鞋！加速并碾碎地面障碍"); }
      if (it.emoji === "🎅") { hatT = 10; flash("🎅 圣诞帽！金币双倍 10 秒"); }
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
    $("stamina-fill").style.transform = "scaleX(" + pct / 100 + ")";
    setText("stamina-pct", pct + "%");
    const bar = $("stamina-bar"); if (bar) bar.setAttribute("aria-valuenow", pct);
  }
  const buffText = (shield ? "🛡️" : "") + (magnetT > 0 ? "🧲" : "") + (burstT > 0 ? "⚡" : "") +
    (skateT > 0 ? "🛼" : "") + (hatT > 0 ? "🎅" : "") + (combo >= 2 ? "🔥x" + combo : "");
  setText("buffs", buffText);
}

function draw() {
  if (typeof skyGradient === "function") { skyGradient(ctx, dist, W, H); if (dist > 1400 && dist < 3300) aurora(ctx, performance.now() / 1000, W, auroraAlpha(dist)); } else ctx.clearRect(0, 0, W, H);
  ctx.save();
  if (shake > 0 && !REDUCED_MOTION) ctx.translate((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 8);
  // 月亮与远山
  ctx.font = "40px \"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",serif"; ctx.fillText("🌕", W - 90, 58);
  ctx.font = "30px \"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",serif";
  for (let i = 0; i < 7; i++) {
    const x = ((i * 190 - (dist * 6) % 190) + W) % (W + 60) - 30;
    ctx.globalAlpha = 0.45; ctx.fillText("🌲", x, GROUND - 6); ctx.globalAlpha = 1;
  }
  // 跑道
  ctx.fillStyle = "rgba(255,255,255,.75)";
  for (let i = 0; i < 12; i++) {
    const x = ((i * 110 - (dist * 14) % 110) + W) % (W + 60) - 30;
    ctx.fillRect(x, GROUND + 16, 52, 5);
  }
  // 里程碑牌
  MILESTONES.forEach((m) => {
    const ahead = (m - dist) * 14;
    if (ahead > -80 && ahead < W) {
      ctx.font = "34px \"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",serif"; ctx.fillText("🏁", player.x + ahead, GROUND - 4);
      ctx.fillStyle = "#123"; const mfs = Math.min(36, Math.max(15, 15 * W / Math.max(320, canvas.clientWidth || W))); ctx.font = "bold " + mfs + "px sans-serif";
      ctx.fillText(m + "m", player.x + ahead - 8, GROUND - 46);
      ctx.fillStyle = "rgba(255,255,255,.75)";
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
      ctx.fillStyle = "#f4f9ff"; ctx.strokeStyle = "#b9d4ea"; ctx.lineWidth = 3;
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
  // 玩家：光环 + 跑者
  const bob = !REDUCED_MOTION && player.y >= GROUND && !player.ducking ? Math.abs(Math.sin(player.runPhase)) * 7 : 0;
  ctx.strokeStyle = "#a8e6b0"; ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.ellipse(player.x, player.y - 76 - bob, 17, 6, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.font = "52px \"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",serif";
  ctx.fillText(player.ducking ? "🧎‍♀️" : "🏃‍♀️", player.x - 26, player.y - bob);
  if (skateT > 0) { ctx.font = "26px \"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",serif"; ctx.fillText("🛼", player.x - 8, player.y - bob + 8); }
  if (hatT > 0) { ctx.font = "28px \"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",serif"; ctx.fillText("🎅", player.x - 24, player.y - bob - 52); }
  if (shield) {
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
  if (paused) {
    ctx.fillStyle = "rgba(8,18,32,.5)"; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#fff"; ctx.font = "bold 42px sans-serif"; ctx.textAlign = "center";
    ctx.fillText("⏸ 暂停中，喘口气", W / 2, H / 2); ctx.textAlign = "left";
  }
  if (flashT > 0) {
    const fs = Math.min(34, Math.max(21, 15 * W / Math.max(320, canvas.clientWidth || W)));
    ctx.font = "bold " + fs + "px sans-serif"; ctx.textAlign = "center";
    const tw = Math.min(W - 24, ctx.measureText(flashText).width + 44);
    ctx.fillStyle = "rgba(8,18,32,.62)";
    ctx.beginPath(); ctx.roundRect(W / 2 - tw / 2, 12, tw, fs + 26, 14); ctx.fill();
    ctx.fillStyle = "#ffd94d";
    ctx.fillText(flashText, W / 2, 12 + fs + 8, W - 48);
    ctx.textAlign = "left";
  }
}

// ---- 升级面板 ----
const UPGRADES = [
  { key: "stamina", el: "up-stamina", name: "💪 耐力", desc: "上限 +15" },
  { key: "speed", el: "up-speed", name: "👟 速度", desc: "全程更快·跑更远" },
  { key: "luck", el: "up-luck", name: "🍀 幸运", desc: "道具更常出现" },
];
function upgradeCost(lv) { return 30 + lv * 35; }
function renderUpgrades() {
  $("points").textContent = save.points;
  $("hud-best").textContent = save.best;
  UPGRADES.forEach((u) => {
    const lv = save.up[u.key], cost = upgradeCost(lv);
    const btn = $(u.el);
    const maxed = u.key === "luck" && lv >= 5;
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
