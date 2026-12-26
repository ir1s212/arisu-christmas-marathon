"use strict";
/**
 * balance-sim.js — 圣诞马拉松耐力经济蒙特卡洛模拟（只读测试，不改游戏代码）
 *
 * 参数全部照抄 app.js（2026-12-26 Round3 修订版）：
 *   耐力上限 100 + 15*耐力级（封顶10级）；起步速度 330 + 18*速度级（封顶8级）px/s，
 *   每秒 +4.2（3000m 后 +2.0），速度封顶 720；幸运封顶 5 级
 *   距离速率 = 当前速度 / 14 (m/s)；⚡爆发 1.55 倍速 3.2s 且撞击免疫
 *   耐力消耗 (1.15 + dist/1500) * (1 - min(0.24, 0.03*速度级)) /s（Lv.8 触顶 -24%，6–8 级仍有收益），蹲伏 ×1.4（sim 按约 10% 时间蹲伏折算 ×1.035）；
 *   无尽段（4219 后）额外 +(dist-4219)/3000（sim 只跑到 4219，不建模无尽）
 *   撞障碍 -HIT_DAMAGE（🛡️挡一次并 +6，真撞无敌帧 0.7s 未建模）
 *   宝箱 500:+10耐/5币，1000/2000/3000:+15耐/10币，3600:+12耐/5币，4219:+30币
 *   道具：每 2.6s 判定一次，生成概率 min(0.24, 0.14 + 0.02*幸运级) * 4；耐力<上限30% 时保命池饮料 4/8
 *         正常池饮料 3/8，🥤 +DRINK_STAMINA 耐力（溢出 2:1 转金币）；
 *         保底（T5/U5/V1/V6）：连续 DRINK_PITY=5 次判定没喝到饮料（生成门旱期也计数）后，
 *         下一次判定绕过生成门必出站立高度饮料（拾取率按 0.95 建模，普通道具 0.75）；
 *         计数喝到才清零、生成不清零、封顶 DRINK_PITY；耐力 >80% 上限时保底
 *         不发、计数封顶待命，判定照常出非饮料道具（V6，sim 同步建模）；
 *         场上已有饮料不连出第二瓶（sim 无在途概念：app 在途时判定出非饮料，
 *         sim 没喝到的保底下一判定再补，供给略高估方向已注明）；
 *         🧲 8s 且每吸 6 币 +1 耐力（按枚数，帽子双倍不计入），🛡️ 一次，⚡ 3.2s，计时道具重复延长 50%
 *   障碍：间隔 max(0.62, 600/curSpeed, 1.35 - dist/4200) * U(0.85, 1.35) 秒（类型约束/无敌帧/连击未建模）
 *   金币：每 U(2.2, 4.2)s 一串 4~7 枚；积分 = floor(dist/35) + floor(金币*0.7)
 *         + 完赛用时奖励（V4：112s 起每快 1s +1、封顶 +30，与 app finishTimeBonus 同步）
 *   升级价格 30 + 35*当前等级 + 10*当前等级^2（二次增长）；局中/暂停禁买升级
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

const CHESTS = [{m:500,st:10,coins:5},{m:1000,st:15,coins:10},{m:2000,st:15,coins:10},{m:3000,st:15,coins:10},{m:3600,st:12,coins:5},{m:4219,st:0,coins:30}];
// 与 app.js 同步的校准常量（改 app 必须同步改这里，反之亦然）
const DRINK_STAMINA = 15, DRINK_PITY = 5, HIT_DAMAGE = 19;
const finishTimeBonus = (sec) => Math.max(0, Math.min(30, Math.floor(112 - sec))); // 与 app.js 同步（V4）

function simulateRun(rng, up, hitProb, itemPickup = 0.75, coinPickup = 0.45, pityPickup = 0.95) {
  const maxStamina = 100 + up.stamina * 15;
  const itemSpawnProb = Math.min(0.24, 0.14 + up.luck * 0.02) * 4;
  let dist = 0, coins = 0, stamina = maxStamina;
  let speed = 330 + up.speed * 18;
  let shield = false, magnetT = 0, burstT = 0, itemsSinceDrink = 0, magnetCoins = 0;
  let spawnT = 0.9, itemT = 3.5, coinT = 1.2;
  let hits = 0, obstacles = 0, drinks = 0, t = 0;
  const hitMs = new Set();
  const dt = 0.05;

  while (stamina > 0 && dist < 4219 && t < 1800) {
    t += dt;
    const curSpeed = speed * (burstT > 0 ? 1.55 : 1);
    dist += (curSpeed * dt) / 14;
    speed = Math.min(720, speed + dt * (dist > 3000 ? 2.0 : 4.2));
    stamina -= dt * (1.15 + dist / 1500) * (1 - Math.min(0.24, up.speed * 0.03)) * 1.035; // ×1.035≈蹲伏代价折算
    if (magnetT > 0) magnetT -= dt;
    if (burstT > 0) burstT -= dt;

    for (const c of CHESTS) {
      if (dist >= c.m && !hitMs.has(c.m)) {
        hitMs.add(c.m);
        stamina = Math.min(maxStamina, stamina + c.st);
        coins += c.coins;
      }
    }

    spawnT -= dt;
    if (spawnT <= 0) {
      obstacles++;
      // 障碍从屏幕右侧走到玩家处约需 2s，撞击判定简化为生成时判定，时序误差可忽略
      if (rng() < hitProb) {
        if (burstT > 0) coins += 2;
        else if (shield) { shield = false; stamina = Math.min(maxStamina, stamina + 6); }
        else { stamina -= HIT_DAMAGE; hits++; }
      }
      spawnT = Math.max(0.62, 600 / curSpeed, 1.35 - dist / 4200) * (0.85 + rng() * 0.5);
    }

    itemT -= dt;
    if (itemT <= 0) {
      // 保底（与 app.js spawnItemCheck 一致）：旱期判定也计数；到阈值绕过生成门必出低空饮料。
      // V6：耐力 >80% 上限时保底待命，判定照常过生成门但只出非饮料。
      const pityReady = itemsSinceDrink >= DRINK_PITY && stamina <= maxStamina * 0.8;
      const pityStandby = itemsSinceDrink >= DRINK_PITY && !pityReady;
      if (pityReady || rng() < itemSpawnProb) {
        let kind;
        if (pityReady) kind = "drink";
        else {
          let pool = stamina < maxStamina * 0.3 ? ["drink","drink","drink","drink","magnet","shield","burst","skate"] : ["drink","drink","drink","magnet","shield","burst","skate","hat"];
          if (pityStandby) pool = pool.filter((k) => k !== "drink");
          kind = pool[Math.floor(rng() * pool.length)];
        }
        if (kind !== "drink") itemsSinceDrink = Math.min(DRINK_PITY, itemsSinceDrink + 1); // U5: 生成饮料不清零
        if (rng() < (pityReady ? pityPickup : itemPickup)) {
        if (kind === "drink") { itemsSinceDrink = 0; const gain = Math.max(0, Math.min(DRINK_STAMINA, maxStamina - stamina)); stamina += gain; coins += Math.floor((DRINK_STAMINA - gain) / 2); drinks++; }
        else if (kind === "magnet") magnetT += magnetT > 0 ? 4 : 8;
        else if (kind === "shield") shield = true;
        else burstT += burstT > 0 ? 1.6 : 3.2; // skate/hat 仍按 burst 近似（已知漂移，见评审 S14）
        }
      } else itemsSinceDrink = Math.min(DRINK_PITY, itemsSinceDrink + 1); // 生成门旱期判定计数（封顶）
      itemT = 2.6;
    }

    coinT -= dt;
    if (coinT <= 0) {
      const n = 4 + Math.floor(rng() * 4);
      const p = magnetT > 0 ? 0.9 : coinPickup;
      for (let i = 0; i < n; i++) if (rng() < p) {
        coins++;
        if (magnetT > 0 && ++magnetCoins >= 6) { magnetCoins -= 6; stamina = Math.min(maxStamina, stamina + 1); } // 磁铁每吸 6 币 +1 耐力
      }
      coinT = 2.2 + rng() * 2;
    }
  }
  return {
    dist: Math.floor(Math.min(dist, 4219)), coins, hits, obstacles, drinks, time: t,
    points: Math.floor(Math.min(dist, 4219) / 35) + Math.floor(coins * 0.7) +
      (dist >= 4219 ? finishTimeBonus(t) : 0), // V4 用时奖励只发完赛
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

const calibration = {}; // 无升级完赛率（R9 校准判定用）
for (const { label, up } of UPGRADE_SETS) {
  console.log(`【${label.trim()}】耐力上限 ${100 + up.stamina * 15}，道具生成率 ${(Math.min(24, 14 + up.luck * 2) * 4).toFixed(0)}%/2.6s`);
  console.log("  撞击率 | 中位距离 |  P10  |  P90  | ≥1000m | 完赛4219 | 平均积分 | 撞击/分钟");
  for (const hp of HIT_PROBS) {
    const rng = makeRng(20261225 + up.stamina * 1000 + up.speed * 100 + up.luck * 10 + Math.round(hp * 100));
    const runs = Array.from({ length: N }, () => simulateRun(rng, up, hp));
    const s = stats(runs);
    if (up.stamina === 0 && up.speed === 0 && up.luck === 0) calibration[hp] = s.ge4219;
    console.log(
      `   ${hp.toFixed(2)}  | ${String(s.median).padStart(6)}m | ${String(s.p10).padStart(4)}m | ${String(s.p90).padStart(4)}m |` +
      `  ${s.ge1000.toFixed(0).padStart(3)}%  |   ${s.ge4219.toFixed(0).padStart(3)}%   |  ${s.points.toFixed(0).padStart(5)}   |   ${s.hitsPerMin.toFixed(1)}`
    );
  }
  console.log("");
}

// V1 校准目标（双进带）：无升级完美完赛 93–98%（上界防供给过冲、耐力永不
// binding），0.10 保持 10–15%，且保底拾取率降到 0.85 时完美仍 ≥93%（敏感性）。
// 未达标以非零码退出（V1）：红灯不许靠人眼发现、更不许带红提交。
const sensRng = makeRng(20261225);
const sensRuns = Array.from({ length: N }, () =>
  simulateRun(sensRng, { stamina: 0, speed: 0, luck: 0 }, 0, 0.75, 0.45, 0.85));
const sensPerfect = stats(sensRuns).ge4219;
const calibrated = calibration[0] >= 93 && calibration[0] <= 98 &&
  calibration[0.1] >= 10 && calibration[0.1] <= 15 && sensPerfect >= 93;
console.log(`【V1 校准】饮料 +${DRINK_STAMINA}、保底 ${DRINK_PITY} 次判定、撞击 -${HIT_DAMAGE}：` +
  `完美完赛 ${calibration[0].toFixed(1)}%（目标 93–98%），0.10 完赛 ${calibration[0.1].toFixed(1)}%（目标 10–15%），` +
  `保底拾取 0.85 时完美 ${sensPerfect.toFixed(1)}%（目标 ≥93%）→ ` +
  (calibrated ? "达标 ✅" : "未达标 ❌") + "\n");

// ---- 升级经济：从零开始攒到各档升级要跑多少局（撞击率 0.15 的普通玩家）----
console.log("【升级经济】普通玩家（撞击率 0.15）逐局攒积分、优先买耐力>幸运>速度：");
{
  const rng = makeRng(424242);
  const up = { stamina: 0, speed: 0, luck: 0 };
  let points = 0, run = 0;
  const cost = (lv) => 30 + lv * 35 + lv * lv * 10;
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

// ---- 速度线收益验证（V4）：同种子配对（每级重置同一种子，级间差不混种子噪声；
// 注：sim 撞击率不随速度变、竖屏 640 封顶不建模，真实速度收益略低于此）。
// 积分含完赛用时奖励——验证满耐力档买速度不再掉分。
console.log("\n【速度线】耐2幸1、撞击率 0.10，同种子配对（减耗 -3%/级，Lv.8 触顶 -24%，积分含用时奖励）：");
for (const lv of [0, 3, 5, 6, 7, 8]) {
  const rng = makeRng(20261226);
  const runs = Array.from({ length: N }, () => simulateRun(rng, { stamina: 2, speed: lv, luck: 1 }, 0.1));
  const s = stats(runs);
  console.log(`  速度 Lv.${lv}（减耗 -${Math.min(24, lv * 3)}%）：中位 ${s.median}m，完赛 ${s.ge4219.toFixed(1)}%，平均积分 ${s.points.toFixed(1)}`);
}
console.log("\n【速度线·满耐力】耐6幸3、撞击率 0.10，同种子配对（完赛率触顶时查掉分）：");
for (const lv of [0, 8]) {
  const rng = makeRng(20261227);
  const runs = Array.from({ length: N }, () => simulateRun(rng, { stamina: 6, speed: lv, luck: 3 }, 0.1));
  const s = stats(runs);
  console.log(`  速度 Lv.${lv}：完赛 ${s.ge4219.toFixed(1)}%，平均积分 ${s.points.toFixed(1)}`);
}

// V1 红灯门：校准未达标非零退出（放在最后，报告照常打全）
if (!calibrated) { console.error("校准未达标，退出码 1（V1）"); process.exit(1); }
