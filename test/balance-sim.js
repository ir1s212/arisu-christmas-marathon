"use strict";
/**
 * balance-sim.js — 圣诞马拉松耐力经济蒙特卡洛模拟（只读测试，不改游戏代码）
 *
 * 参数全部照抄 app.js（2026-12-25 版）：
 *   耐力上限 100 + 15*耐力级；起步速度 330 + 18*速度级 px/s，每秒 +4.2
 *   距离速率 = 当前速度 / 14 (m/s)；⚡爆发 1.55 倍速 3.2s 且撞击免疫
 *   耐力消耗 (1.05 + dist/2600) /s；撞障碍 -18（🛡️挡一次）
 *   里程碑 1000/2000/3000/4219：+22 耐力（不超上限）+10 金币
 *   道具：每 2.6s 判定一次，生成概率 min(0.24, 0.14 + 0.02*幸运级) * 4；耐力<35 时饮料保底池
 *         池子 [🥤,🥤,🧲,🛡️,⚡]，🥤 +26 耐力（不超上限），🧲 8s，🛡️ 一次，⚡ 3.2s
 *   障碍：间隔 max(0.62, 1.35 - dist/4200) * U(0.8, 1.35) 秒
 *   金币：每 U(2.2, 4.2)s 一串 4~7 枚；积分 = floor(dist/50) + 金币
 *   升级价格 30 + 35*当前等级
 *
 * 玩家模型（假设，需结合真人手感校准）：
 *   hitProb   = 每个障碍被撞上的概率（0=完美，0.35=新手频繁撞）
 *   itemPickup= 道具拾取率（道具高度 46~136px，站立只能吃到约一半，跳跃补足）
 *   coinPickup= 金币拾取率（🧲期间 0.9）
 *
 * 用法：node test/balance-sim.js [每场景局数，默认 2000]
 */

// 可复现的种子随机数（mulberry32）
function makeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MILESTONES = [1000, 2000, 3000, 4219];

function simulateRun(rng, up, hitProb, itemPickup = 0.75, coinPickup = 0.45) {
  const maxStamina = 100 + up.stamina * 15;
  const itemSpawnProb = Math.min(0.24, 0.14 + up.luck * 0.02) * 4;
  let dist = 0, coins = 0, stamina = maxStamina;
  let speed = 330 + up.speed * 18;
  let shield = false, magnetT = 0, burstT = 0;
  let spawnT = 0.9, itemT = 3.5, coinT = 1.2;
  let hits = 0, obstacles = 0, drinks = 0, t = 0;
  const hitMs = new Set();
  const dt = 0.05;

  while (stamina > 0 && dist < 4219 && t < 1800) {
    t += dt;
    const curSpeed = speed * (burstT > 0 ? 1.55 : 1);
    dist += (curSpeed * dt) / 14;
    speed += dt * 4.2;
    stamina -= dt * (1.05 + dist / 2600);
    if (magnetT > 0) magnetT -= dt;
    if (burstT > 0) burstT -= dt;

    for (const m of MILESTONES) {
      if (dist >= m && !hitMs.has(m)) {
        hitMs.add(m);
        stamina = Math.min(maxStamina, stamina + 22);
        coins += 10;
      }
    }

    spawnT -= dt;
    if (spawnT <= 0) {
      obstacles++;
      // 障碍从屏幕右侧走到玩家处约需 2s，撞击判定简化为生成时判定，时序误差可忽略
      if (rng() < hitProb) {
        if (burstT > 0) coins += 2;
        else if (shield) shield = false;
        else { stamina -= 18; hits++; }
      }
      spawnT = Math.max(0.62, 1.35 - dist / 4200) * (0.8 + rng() * 0.55);
    }

    itemT -= dt;
    if (itemT <= 0) {
      if (rng() < itemSpawnProb && rng() < itemPickup) {
        const pool = stamina < 35 ? ["drink","drink","drink","drink","drink","magnet","burst","skate"] : ["drink","drink","drink","magnet","shield","burst","skate","hat"];
        const kind = pool[Math.floor(rng() * pool.length)];
        if (kind === "drink") { stamina = Math.min(maxStamina, stamina + 26); drinks++; }
        else if (kind === "magnet") magnetT = 8;
        else if (kind === "shield") shield = true;
        else burstT = 3.2;
      }
      itemT = 2.6;
    }

    coinT -= dt;
    if (coinT <= 0) {
      const n = 4 + Math.floor(rng() * 4);
      const p = magnetT > 0 ? 0.9 : coinPickup;
      for (let i = 0; i < n; i++) if (rng() < p) coins++;
      coinT = 2.2 + rng() * 2;
    }
  }
  return {
    dist: Math.floor(Math.min(dist, 4219)), coins, hits, obstacles, drinks, time: t,
    points: Math.floor(dist / 50) + coins,
    finished: dist >= 4219,
  };
}

function stats(runs) {
  const d = runs.map((r) => r.dist).sort((a, b) => a - b);
  const q = (p) => d[Math.min(d.length - 1, Math.floor(p * d.length))];
  const mean = (f) => runs.reduce((s, r) => s + f(r), 0) / runs.length;
  return {
    median: q(0.5), p10: q(0.1), p90: q(0.9),
    ge1000: mean((r) => (r.dist >= 1000 ? 1 : 0)) * 100,
    ge4219: mean((r) => (r.finished ? 1 : 0)) * 100,
    points: mean((r) => r.points),
    hitsPerMin: mean((r) => (r.time > 0 ? r.hits / (r.time / 60) : 0)),
  };
}

const N = parseInt(process.argv[2] || "2000", 10);
const UPGRADE_SETS = [
  { label: "无升级      ", up: { stamina: 0, speed: 0, luck: 0 } },
  { label: "耐2速1幸1   ", up: { stamina: 2, speed: 1, luck: 1 } },
  { label: "耐4速2幸2   ", up: { stamina: 4, speed: 2, luck: 2 } },
  { label: "耐6速3幸3   ", up: { stamina: 6, speed: 3, luck: 3 } },
  { label: "耐10速5幸5  ", up: { stamina: 10, speed: 5, luck: 5 } },
];
const HIT_PROBS = [0, 0.05, 0.1, 0.2, 0.35];

console.log(`圣诞马拉松耐力经济模拟：每场景 ${N} 局，道具拾取率 75%，金币拾取率 45%`);
console.log("撞击率 = 每个障碍被撞上的概率（0=完美走位，0.35≈新手频繁撞）\n");

for (const { label, up } of UPGRADE_SETS) {
  console.log(`【${label.trim()}】耐力上限 ${100 + up.stamina * 15}，道具生成率 ${(Math.min(24, 14 + up.luck * 2) * 4).toFixed(0)}%/2.6s`);
  console.log("  撞击率 | 中位距离 |  P10  |  P90  | ≥1000m | 完赛4219 | 平均积分 | 撞击/分钟");
  for (const hp of HIT_PROBS) {
    const rng = makeRng(20261225 + up.stamina * 1000 + up.speed * 100 + up.luck * 10 + Math.round(hp * 100));
    const runs = Array.from({ length: N }, () => simulateRun(rng, up, hp));
    const s = stats(runs);
    console.log(
      `   ${hp.toFixed(2)}  | ${String(s.median).padStart(6)}m | ${String(s.p10).padStart(4)}m | ${String(s.p90).padStart(4)}m |` +
      `  ${s.ge1000.toFixed(0).padStart(3)}%  |   ${s.ge4219.toFixed(0).padStart(3)}%   |  ${s.points.toFixed(0).padStart(5)}   |   ${s.hitsPerMin.toFixed(1)}`
    );
  }
  console.log("");
}

// ---- 升级经济：从零开始攒到各档升级要跑多少局（撞击率 0.15 的普通玩家）----
console.log("【升级经济】普通玩家（撞击率 0.15）逐局攒积分、优先买耐力>幸运>速度：");
{
  const rng = makeRng(424242);
  const up = { stamina: 0, speed: 0, luck: 0 };
  let points = 0, run = 0;
  const cost = (lv) => 30 + lv * 35;
  const checkpoints = [];
  while (run < 200 && !(up.stamina >= 6 && up.speed >= 3 && up.luck >= 3)) {
    const r = simulateRun(rng, up, 0.15);
    points += r.points; run++;
    // 购买策略：耐力到 6、幸运到 3、速度到 3，哪个便宜买哪个（耐力优先）
    for (;;) {
      const cands = [
        ["stamina", 6], ["luck", 3], ["speed", 3],
      ].filter(([k, cap]) => up[k] < cap && points >= cost(up[k]));
      if (!cands.length) break;
      cands.sort((a, b) => cost(up[a[0]]) - cost(up[b[0]]));
      const k = cands[0][0];
      points -= cost(up[k]); up[k]++;
      checkpoints.push(`第 ${run} 局后买 ${k} Lv.${up[k]}（本局 ${r.dist}m，+${r.points} 分）`);
    }
  }
  checkpoints.forEach((c) => console.log("  " + c));
  console.log(`  合计 ${run} 局攒到 耐6速3幸3，剩余积分 ${points}`);
}

// ---- 敏感性：道具拾取率对无升级普通玩家的影响 ----
console.log("\n【敏感性】无升级、撞击率 0.15，道具拾取率变化：");
for (const ip of [0.4, 0.6, 0.75, 0.9, 1.0]) {
  const rng = makeRng(777 + Math.round(ip * 100));
  const runs = Array.from({ length: N }, () => simulateRun(rng, { stamina: 0, speed: 0, luck: 0 }, 0.15, ip));
  const s = stats(runs);
  console.log(`  拾取率 ${ip.toFixed(2)}：中位 ${s.median}m，≥1000m ${s.ge1000.toFixed(0)}%，完赛 ${s.ge4219.toFixed(0)}%`);
}
