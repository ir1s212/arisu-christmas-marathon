"use strict";
/*
 * achievements.js — 爱丽丝的圣诞马拉松 · 成就系统（零依赖）
 *
 * 集成方法（主爱丽丝看这里）：
 *   1. index.html 在 app.js 之前加一行：
 *        <script src="achievements.js"></script>
 *   2. app.js 里 gameOver() 结算时调用一次（stats 字段都可选，缺了就不判对应成就）：
 *        const newly = checkAchievements({
 *          dist: d,            // 本局距离（米），也接受 d
 *          coins: coins,       // 本局金币
 *          hits: hits,         // 本局撞击次数（缺失 = 没计数，零撞击成就不会误解锁）
 *          bestCombo: bestCombo,
 *          milestones: milestonesHit.size,
 *          finished: d >= 4219,
 *          drinks: drinksThisRun,       // 本局喝掉的饮料瓶数（进 totals.totalDrinks，
 *                                       //   drinks-total-50 累计成就；缺失按 0 计）
 *          skateSmashes: skateSmashRun, // 本局轮滑碾碎障碍数（skate-5 成就；缺失不解锁）
 *          endlessDist: d,              // 无尽局总距离（含 4219 前段；endless-6000 成就，
 *                                       //   缺失时回退用 dist 判定，dist 本就是含无尽的总距离）
 *          finishTimeSec: finishTime,  // 完赛用时秒数（speed-finish-100 成就，<100 秒；
 *                                       //   缺失/<=0/非数字不解锁，未完赛也不解锁）
 *        });
 *      分段落账（Q1/U1）：冲线先用 4219 快照正常结算一局（计 runs、累计
 *      4219 米与冲线金币、单局成就按快照判定）；无尽段死亡时再补判一次，
 *      传增量且 countRun:false——不重复计 runs，但增量照常累进
 *      totalDist/totalCoins，bestDist 用 endlessDist（全程距离）更新，
 *      bestCoins 用 runCoins（全程金币，缺失时退回增量 coins 只升不降）：
 *        checkAchievements({
 *          dist: d - 4219,              // 无尽段增量米数（只进累计，不判单局成就）
 *          coins: coins - snapshotCoins, // 无尽段增量金币（同上）
 *          runCoins: coins,             // 全程金币（只更新 bestCoins）
 *          bestCombo: bestCombo,        // 全程最高连击（R12：只更新 totals.bestCombo，
 *                                       //   不判 combo 单局成就；也可传 runBestCombo）
 *          drinks: drinksEndlessDelta,  // 无尽段增量瓶数（只进 totalDrinks 累计，
 *                                       //   不判单局成就；app 不传则无尽段瓶数不计，
 *                                       //   累计只算 4219 前段——要全程口径须传增量）
 *          endlessDist: d,              // 全程距离（判 endless-6000、更新 bestDist）
 *          countRun: false,
 *        });
 *      无尽段无论跑多远都要补判（不要只在 d>=6000 时才调），否则累计漏账。
 *      countRun:false 时 dist/coins/bestCombo 不参与单局成就判定（增量/全程值
 *      不是本段单局成绩，防 coins-200/combo-8 之类被误判），累计类
 *      （total 系列/runs-10）与 endless-6000 照常判定，totals 的
 *      bestDist/bestCoins/bestCombo 用全程值只升不降。
 *      返回本次新解锁的成就数组（可能为空），可拼进 overlay-text 展示。
 *      积分语义（防双发）：成就档先落盘、成功后 newly.pointsTotal 才 > 0，
 *      app 拿到 pointsTotal 直接 save.points += pointsTotal 后 persist() 即可；
 *      落盘失败时 pointsTotal = 0、newly.persisted = false、newly.deferred = true，
 *      本次解锁不算数，也不会自动补发（Q3）：累计类成就下局结算会自然
 *      重新判定，快照型（no-hit-finish/speed-finish-100/endless-6000 等）
 *      必须再次达成条件才解锁——文案不许承诺「下局补发」。
 *      totals 语义（R1）：落盘失败段的 totals 增量（runs/totalDist/totalCoins
 *      与 best* 候选值）存入 pendingTotals（内存 + 独立 key
 *      "arisu-marathon-achievements-pending" 双份，独立 key 也写不进时至少
 *      内存保留），下次任一结算先合并 pending 再加本段、落盘成功才清——
 *      分段落账任一段失败，累计都不整段蒸发。newly.pendingTotals 为本次
 *      未落盘的合并增量（成功时 null），供 app/测试核对。
 *      文案语义（M3）：app 必须看 newly.persisted 再写文案——persisted 为 true
 *      才能写「🏆 成就解锁：…」；为 false 时 newly 只是「本应解锁」清单，
 *      只能写 newly.notice（「成就记录失败，本次不算解锁，再次达成条件时
 *      重新判定」）或不展示；同一局两次结算都失败时 notice 只展示一遍，
 *      绝不能写「解锁」。onAchievementUnlock 回调也只在 persisted 时触发。
 *      app 侧 persist 若失败，
 *      成就已记账而积分未入账会丢分（两 key 无事务，此窗口靠 app 同步 persist 缩到最小）。
 *   3. 解锁回调钩子（可选，注册任意多个）：
 *        onAchievementUnlock((ach) => { flash("🏆 成就解锁：" + ach.icon + " " + ach.name); beep(1047, .3, "triangle", .08); });
 *   4. 成就墙（可选）：页面放一个 <div id="achievements"></div>，然后
 *        renderAchievements(document.getElementById("achievements"));
 *      每次 gameOver 后再调一次即可刷新。样式走 .ach-* 类名，可在 style.css 覆盖。
 *
 * 持久化：localStorage key "arisu-marathon-achievements"，
 * 存 { unlocked: {id: 解锁时间戳}, totals: {runs, totalDist, totalCoins, totalDrinks, bestDist, bestCoins, bestCombo} }，
 * 与游戏存档 "arisu-marathon" 互不干扰。loadAchievements() 返回合并后的完整状态。
 */
(function (global) {
  const STORAGE_KEY = "arisu-marathon-achievements";
  // R1：落盘失败段的 totals 增量暂存 key（与主成就档分开写，主档 quota 时
  // 这份小增量可能写得进；写不进还有内存份，见 pendingTotalsMemory）
  const PENDING_KEY = STORAGE_KEY + "-pending";

  // 成就定义：test(s, t) — s=本局 stats，t=累计 totals（含本局）
  // points = 解锁奖励积分（普通 10 / 稀有 25 / no-hit-finish 75；R8 经济调整减半）。
  // 发放需要 app 配合：checkAchievements 返回的 newly 每项带 points，数组上还有
  // newly.pointsTotal（成就档落盘成功才 > 0，见文件头积分语义）；
  // app 在 gameOver 里 save.points += newly.pointsTotal 后 persist() 即可。
  const ACHIEVEMENTS = [
    { id: "first-run",     icon: "👟", name: "第一步",       desc: "完成第一局马拉松",            points: 10,  test: (s, t) => t.runs >= 1 },
    { id: "dist-500",      icon: "🎄", name: "热身完毕",     desc: "单局跑出 500 米",             points: 10,  test: (s) => s.dist >= 500 },
    { id: "dist-1000",     icon: "🎖️", name: "千米里程碑",   desc: "单局跑出 1000 米",            points: 25,  test: (s) => s.dist >= 1000 },
    { id: "dist-2000",     icon: "🥉", name: "铜牌跑者",     desc: "单局跑出 2000 米",            points: 25,  test: (s) => s.dist >= 2000 },
    { id: "dist-3000",     icon: "🥈", name: "银牌跑者",     desc: "单局跑出 3000 米",            points: 25,  test: (s) => s.dist >= 3000 },
    { id: "finish",        icon: "🥇", name: "全程完赛",     desc: "跑满 4219 米，传说中的冒险者", points: 25,  test: (s) => s.dist >= 4219 || s.finished === true },
    { id: "coins-50",      icon: "🪙", name: "小有积蓄",     desc: "单局（4219 米前）收集 50 枚金币",          points: 10,  test: (s) => s.coins >= 50 },
    { id: "coins-100",     icon: "💰", name: "圣诞富翁",     desc: "单局（4219 米前）收集 100 枚金币",         points: 25,  test: (s) => s.coins >= 100 },
    // T8：250 实测达成率 0%（完赛者金币 P90 188），门槛降到 200；id 同步改名，
    // 旧 coins-250 解锁记录迁移到 coins-200（拿到 250 必然拿到 200），
    // 更旧的 coins-150 迁移到 coins-100（同理），见 loadAchievements 迁移表。
    { id: "coins-200",     icon: "💎", name: "金币收藏家",   desc: "单局（4219 米前）收集 200 枚金币",         points: 25,  test: (s) => s.coins >= 200 },
    { id: "no-hit-1000",   icon: "🕊️", name: "毫发无伤",     desc: "零撞击跑出 1000 米",          points: 25,  test: (s) => s.hits === 0 && s.dist >= 1000 },
    { id: "no-hit-2000",   icon: "🦌", name: "踏雪无痕",     desc: "零撞击跑出 2000 米",          points: 25,  test: (s) => s.hits === 0 && s.dist >= 2000 },
    { id: "no-hit-finish", icon: "👑", name: "完美马拉松",   desc: "零撞击全程完赛",              points: 75,  test: (s) => s.hits === 0 && s.dist >= 4219 },
    { id: "combo-5",       icon: "✨", name: "擦身小能手",   desc: "单局（4219 米前）擦身连击达到 x5",         points: 10,  test: (s) => (s.bestCombo || 0) >= 5 },
    // U3：x10 无头 bot 160 局 0 次达成（最高 x8），门槛降到 x8 仍是稀有；
    // 旧 combo-10 解锁记录迁移到 combo-8（拿到 x10 必然拿到 x8）。
    { id: "combo-8",       icon: "🔥", name: "擦身大师",     desc: "单局（4219 米前）擦身连击达到 x8",         points: 25,  test: (s) => (s.bestCombo || 0) >= 8 },
    // T8：3 箱在 2000 米与 dist-2000 同帧解锁（纯重复）；改 5 箱 = 跑到 3600 米
    // 开满前五箱，与 dist 系列错开。旧 chests-3/chests-4 门槛低于 5，不迁移升格。
    { id: "chests-5",      icon: "🎁", name: "宝箱猎手",     desc: "单局打开 5 个里程碑宝箱（跑到 3600 米）", points: 25, test: (s) => (s.milestones || 0) >= 5 },
    // S12/T8：需 app 传 stats.skateSmashes；字段缺失（undefined）绝不解锁。
    // X2 drinks 改累计口径（单局门槛无解，探针：现行 sim 6000 局/档、完赛者中
    // 单局 ≥9 达成率无升级完美 43.7%/撞击率 0.10 档 66.1%，耐6速3幸3 完美
    // 30.2%，满级完美只剩 19.0%——中位随构筑 5→9 漂移，任一单局门槛必然
    // 一头附赠一头惩罚养成：≥10 无升级完美 23.1% 但满级完美 13.2%，≥11
    // 10.1%/8.8%，越升级越难、越挨撞越容易。评审建议改累计，与养成同向）。
    // 累计 50 瓶依据（同探针全局均瓶/局 → 攒满局数）：无升级完美 8.31→6.0 局、
    // 0.10 档 6.43→7.8 局，耐6速3幸3 完美 7.48→6.7 局，满级完美 5.72→8.7 局、
    // 满级 0.10 档 6.90→7.2 局——各构筑 6–9 局攒满，与 runs-10 同节奏，
    // 不是首局附赠（单局上限远不到 50），升级也不再被惩罚。
    // 迁移不升格：旧 drinks-5/8/9/10/11 都是单局口径，做到单局 9 瓶证明不了
    // 累计喝过 50 瓶（历史无 totalDrinks 记录可查），一律不兑换 drinks-total-50，
    // 积分已发不追回，墙面等累计真到 50 再亮（见迁移表注释）。
    { id: "drinks-total-50", icon: "🥤", name: "补给达人", desc: "累计喝掉 50 瓶能量饮料",      points: 25,  test: (s, t) => t.totalDrinks >= 50 },
    { id: "skate-5",       icon: "🛼", name: "轮滑碾压者",   desc: "单局（4219 米前）用轮滑碾碎 5 个障碍",      points: 25,  test: (s) => s.skateSmashes !== undefined && s.skateSmashes >= 5 },
    // T8 新增：无尽/用时跟上新系统。endlessDist 缺失回退 dist（dist 含无尽段）；
    // finishTimeSec 缺失/非正数绝不解锁，且必须真完赛（finished 或 dist>=4219）。
    // speed 门槛 120→105→100 秒（V2：<105 无升级完赛者达成 95.4% 仍是附赠；
    // <100 达成约 26%、速度 Lv.3 起稳定达成，是「稍微升级或爆发运气好」的成就；
    // 竖屏 640 封顶下更难，属横屏/升级向）。门槛提高不迁移旧解锁：
    // speed-finish-120/105 的旧记录不兑换成 speed-finish-100。
    { id: "endless-6000",  icon: "♾️", name: "无尽远征",     desc: "无尽模式跑到 6000 米",        points: 25,  test: (s) => Math.max(s.dist || 0, s.endlessDist || 0) >= 6000 },
    { id: "speed-finish-100", icon: "⚡", name: "疾风完赛",  desc: "100 秒内全程完赛",           points: 25,  test: (s) => s.finishTimeSec !== undefined && s.finishTimeSec > 0 && s.finishTimeSec < 100 && (s.finished === true || s.dist >= 4219) },
    { id: "runs-10",       icon: "🏃‍♀️", name: "常客跑者",     desc: "累计完成 10 局",              points: 25,  test: (s, t) => t.runs >= 10 },
    { id: "total-10000",   icon: "🌟", name: "万米征途",     desc: "累计跑出 10000 米",           points: 25,  test: (s, t) => t.totalDist >= 10000 },
    { id: "total-coins-500", icon: "🎅", name: "圣诞老人本尊", desc: "累计收集 500 枚金币",       points: 25,  test: (s, t) => t.totalCoins >= 500 },
  ];
  const KNOWN_IDS = {};
  ACHIEVEMENTS.forEach((a) => { KNOWN_IDS[a.id] = true; });

  // 与 app.js clampNum 同口径：非数字/NaN/负数一律归 0，封顶防溢出
  function clampNum(v, max) {
    const n = Number(v);
    if (!isFinite(n)) return 0;
    return Math.min(max, Math.max(0, Math.floor(n)));
  }
  function isPlainObject(v) { return !!v && typeof v === "object" && !Array.isArray(v); }

  const unlockCallbacks = [];
  function onAchievementUnlock(cb) { if (typeof cb === "function") unlockCallbacks.push(cb); }

  function emptyState() {
    // pendingAppliedId：最近一份已合并进 totals 并落盘的 pendingTotals id，
    // 防 pending key 清除失败时下次重复合并（R1 幂等）
    return { unlocked: {}, totals: { runs: 0, totalDist: 0, totalCoins: 0, totalDrinks: 0, bestDist: 0, bestCoins: 0, bestCombo: 0 }, pendingAppliedId: "" };
  }

  // ---- R1 pendingTotals：未落盘的 totals 增量 ----
  // delta 形状与 totals 同字段：runs/totalDist/totalCoins 是增量（相加），
  // bestDist/bestCoins/bestCombo 是候选值（取 max）。合并语义与正常结算一致，
  // 所以失败段补记后 totals 与「当时就落盘成功」完全相同，不多不少。
  let pendingTotalsMemory = null; // { id, delta }，本页会话内的最新一份
  let pendingSeq = 0;
  function sanitizeDelta(raw) {
    if (!isPlainObject(raw)) return null;
    return {
      runs: clampNum(raw.runs, 999999),
      totalDist: clampNum(raw.totalDist, 999999999),
      totalCoins: clampNum(raw.totalCoins, 999999999),
      totalDrinks: clampNum(raw.totalDrinks, 999999999),
      bestDist: clampNum(raw.bestDist, 999999),
      bestCoins: clampNum(raw.bestCoins, 999999),
      bestCombo: clampNum(raw.bestCombo, 999999),
    };
  }
  function mergeDelta(a, b) {
    const x = sanitizeDelta(a) || { runs: 0, totalDist: 0, totalCoins: 0, totalDrinks: 0, bestDist: 0, bestCoins: 0, bestCombo: 0 };
    const y = sanitizeDelta(b);
    if (!y) return x;
    return {
      runs: clampNum(x.runs + y.runs, 999999),
      totalDist: clampNum(x.totalDist + y.totalDist, 999999999),
      totalCoins: clampNum(x.totalCoins + y.totalCoins, 999999999),
      totalDrinks: clampNum(x.totalDrinks + y.totalDrinks, 999999999),
      bestDist: Math.max(x.bestDist, y.bestDist),
      bestCoins: Math.max(x.bestCoins, y.bestCoins),
      bestCombo: Math.max(x.bestCombo, y.bestCombo),
    };
  }
  function applyDelta(t, delta) {
    const d = sanitizeDelta(delta);
    if (!d) return;
    t.runs = clampNum(t.runs + d.runs, 999999);
    t.totalDist = clampNum(t.totalDist + d.totalDist, 999999999);
    t.totalCoins = clampNum(t.totalCoins + d.totalCoins, 999999999);
    t.totalDrinks = clampNum((t.totalDrinks || 0) + d.totalDrinks, 999999999);
    t.bestDist = Math.max(t.bestDist, d.bestDist);
    t.bestCoins = Math.max(t.bestCoins, d.bestCoins);
    t.bestCombo = Math.max(t.bestCombo, d.bestCombo);
  }
  // 读待补记增量：内存份优先（本会话最新），其次独立 key（跨刷新）；
  // 已合并落盘过的（id == state.pendingAppliedId）视为已补记，忽略防双记。
  function readPending(state) {
    let rec = pendingTotalsMemory;
    if (!rec) {
      try {
        const raw = global.localStorage && global.localStorage.getItem(PENDING_KEY);
        if (raw) {
          const saved = JSON.parse(raw);
          if (isPlainObject(saved) && typeof saved.id === "string" && saved.id) {
            const delta = sanitizeDelta(saved.delta);
            if (delta) rec = { id: saved.id, delta };
          }
        }
      } catch (e) { /* pending 损坏就当没有，内存份仍在时走内存 */ }
    }
    if (!rec || rec.id === state.pendingAppliedId) return null;
    return rec;
  }
  function storePending(delta) {
    pendingSeq++;
    const rec = { id: Date.now() + "-" + pendingSeq + "-" + Math.floor(Math.random() * 1e9), delta };
    pendingTotalsMemory = rec; // 内存份先行：独立 key 写不进也不丢（本会话内）
    try {
      if (global.localStorage) global.localStorage.setItem(PENDING_KEY, JSON.stringify(rec));
    } catch (e) { /* quota：靠内存份，下次结算同会话补记 */ }
    return rec;
  }
  function clearPending() {
    pendingTotalsMemory = null;
    try { if (global.localStorage) global.localStorage.removeItem(PENDING_KEY); } catch (e) {}
  }

  function loadAchievements() {
    const state = emptyState();
    try {
      const raw = global.localStorage && global.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        if (isPlainObject(saved)) {
          if (isPlainObject(saved.unlocked)) {
            // 白名单清洗：只留已知成就 id 且值为有限正数（时间戳）；垃圾键/垃圾值直接丢
            Object.keys(saved.unlocked).forEach((id) => {
              const v = Number(saved.unlocked[id]);
              if (KNOWN_IDS[id] && isFinite(v) && v > 0) state.unlocked[id] = Math.floor(v);
            });
            // 旧档迁移（旧 id -> 新 id）：只迁门槛降低的（做到旧门槛必然做到
            // 新门槛：coins-250->200、coins-150->100、combo-10->8）。
            // 没做到新门槛的一律不迁移升格（V2/X2）：drinks-5/8/9/10/11 单局
            // 口径不兑换 drinks-total-50 累计口径（单局 9 瓶证明不了累计 50）、
            // speed-finish-120/105 不兑换 speed-finish-100、chests-3/4 不兑换
            // chests-5——积分已发不追回，但墙面不许挂没做到的事；旧 id 不在
            // 白名单里会被上面的清洗丢掉，达成新门槛时重新解锁。
            // 迁移只搬解锁标记，积分早已发放，不重复发分。
            const LEGACY = {
              "coins-250": "coins-200", "coins-150": "coins-100",
              "combo-10": "combo-8",
            };
            Object.keys(LEGACY).forEach((oldId) => {
              const v = Number(saved.unlocked[oldId]);
              const newId = LEGACY[oldId];
              // 多个旧 id 指向同一新 id 时保留最早的解锁时间
              if (isFinite(v) && v > 0 && (!state.unlocked[newId] || v < state.unlocked[newId])) {
                state.unlocked[newId] = Math.floor(v);
              }
            });
          }
          if (isPlainObject(saved.totals)) {
            // totals 逐字段清洗：字符串/负数/NaN 不许再污染累计（runs 变 "x11" 那种）
            const t = saved.totals;
            state.totals.runs = clampNum(t.runs, 999999);
            state.totals.totalDist = clampNum(t.totalDist, 999999999);
            state.totals.totalCoins = clampNum(t.totalCoins, 999999999);
            state.totals.totalDrinks = clampNum(t.totalDrinks, 999999999);
            state.totals.bestDist = clampNum(t.bestDist, 999999);
            state.totals.bestCoins = clampNum(t.bestCoins, 999999);
            state.totals.bestCombo = clampNum(t.bestCombo, 999999);
          }
          if (typeof saved.pendingAppliedId === "string") {
            state.pendingAppliedId = saved.pendingAppliedId.slice(0, 64);
          }
        }
      }
    } catch (e) { /* 存档损坏就当新档 */ }
    return state;
  }

  // 返回是否真落盘。积分发放以此为准：落盘成功才发分（N2 防双发）。
  function persist(state) {
    try {
      if (!global.localStorage) return false;
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      return true;
    } catch (e) { return false; }
  }

  // 结算一局：更新累计、判定新解锁、触发回调，返回新解锁成就数组
  function checkAchievements(stats) {
    const input = isPlainObject(stats) ? stats : {};
    const s = Object.assign({}, input);
    // 入参同样清洗：负数 dist 不许把 totalDist 往下扣，NaN 不许进 totals
    s.dist = clampNum(input.dist != null ? input.dist : input.d, 999999);
    s.coins = clampNum(input.coins, 999999);
    s.bestCombo = clampNum(input.bestCombo, 999999);
    s.milestones = clampNum(input.milestones, 999);
    // hits 缺失保持 undefined（没计数 ≠ 零撞击），传了才清洗
    s.hits = input.hits == null ? undefined : clampNum(input.hits, 999999);
    // drinks/skateSmashes 同理：app 没传就保持 undefined，对应成就安全不解锁
    s.drinks = input.drinks == null ? undefined : clampNum(input.drinks, 999999);
    s.skateSmashes = input.skateSmashes == null ? undefined : clampNum(input.skateSmashes, 999999);
    // endlessDist/finishTimeSec 同理缺失安全：没传保持 undefined，传了才清洗；
    // finishTimeSec 保留小数（99.6 秒算 <100），非正数/非数字归 undefined 不解锁
    s.endlessDist = input.endlessDist == null ? undefined : clampNum(input.endlessDist, 999999);
    const ft = Number(input.finishTimeSec);
    s.finishTimeSec = input.finishTimeSec == null || !isFinite(ft) || ft <= 0 ? undefined : ft;
    s.finished = input.finished === true;
    // runCoins：全程金币（分段落账时 bestCoins 用它，增量 coins 推不出全程）
    s.runCoins = input.runCoins == null ? undefined : clampNum(input.runCoins, 999999);
    // runBestCombo：全程最高连击（R12，无尽段 bestCombo 进 totals 用；
    // 与 bestCombo 取 max，app 传哪个都行）
    s.runBestCombo = input.runBestCombo == null ? undefined : clampNum(input.runBestCombo, 999999);
    const state = loadAchievements();
    const t = state.totals;
    // Q1/U1 分段落账语义：countRun:false 只免 runs，不免累计——此时
    // dist/coins 是无尽段增量，照常累进 totalDist/totalCoins；正常结算
    // dist/coins 是整局成绩，同样累进。两种模式累计口径一致，不漏无尽段。
    // R1：本段 totals 先算成 delta，与上次落盘失败暂存的 pendingTotals
    // 合并后一次性 apply；落盘再失败就把合并 delta 整体暂存，下次结算
    // 从最后成功落盘的 totals 重新合并——任一段失败累计都不蒸发、不双记。
    const deltaMode = input.countRun === false;
    const ownDelta = {
      runs: deltaMode ? 0 : 1,
      totalDist: s.dist,
      totalCoins: s.coins,
      // totalDrinks 同口径：正常结算是本局瓶数，增量模式是无尽段增量瓶数
      // （app 传了才计，缺失 0）；只进累计，单局判定侧 deltaMode 仍清 s.drinks
      totalDrinks: s.drinks || 0,
      // bestDist 用全程距离（endlessDist 含 4219 前段）；bestCoins 用全程
      // 金币 runCoins，缺失时退回 coins；bestCombo 用全程值（R12）——
      // 三者都是候选值只升不降，增量模式也不会把纪录改小
      bestDist: Math.max(s.dist, s.endlessDist || 0),
      bestCoins: s.runCoins != null ? s.runCoins : s.coins,
      bestCombo: Math.max(s.bestCombo, s.runBestCombo || 0),
    };
    const pending = readPending(state);
    const combinedDelta = mergeDelta(pending && pending.delta, ownDelta);
    applyDelta(t, combinedDelta);
    if (pending) state.pendingAppliedId = pending.id;
    if (deltaMode) {
      // 增量不是单局成绩：单局成就判定前把单局字段全部清掉，防 dist-3000/
      // coins-200/combo-8 之类被无尽段增量或全程值误判（单局判定已在冲线
      // 快照结算时做完）。增量补判只可能解锁累计类（看 totals）与
      // endless-6000（看 endlessDist），其余一律不判。
      s.dist = 0;
      s.coins = 0;
      s.bestCombo = 0;
      s.milestones = 0;
      s.hits = undefined;
      s.drinks = undefined;
      s.skateSmashes = undefined;
      s.finishTimeSec = undefined;
      s.finished = false;
      // runCoins/runBestCombo 已进 totals 候选，判定侧清掉防任何单局 test 误读
      s.runCoins = undefined;
      s.runBestCombo = undefined;
    }

    const newly = [];
    ACHIEVEMENTS.forEach((ach) => {
      if (state.unlocked[ach.id]) return;
      let ok = false;
      try { ok = !!ach.test(s, t); } catch (e) {}
      if (ok) {
        state.unlocked[ach.id] = Date.now();
        newly.push(ach);
      }
    });
    // N2 原子性：先落盘、成功才发分。落盘失败（quota/隐私模式）时本次解锁
    // 作废，pointsTotal=0——宁可延迟，绝不双发；totals 不作废（R1）：
    // 合并 delta 暂存 pendingTotals，下次结算合并补记。newly 仍返回供
    // 展示，app 可看 newly.persisted 决定文案。
    const saved = persist(state);
    if (saved) clearPending();
    else storePending(combinedDelta);
    newly.persisted = saved;
    newly.pendingTotals = saved ? null : Object.assign({}, combinedDelta);
    // M3+Q3 文案/回调语义：落盘失败时 newly 只是「本应解锁」清单，解锁不算数。
    // deferred=true + notice 供 app 如实展示（或不展示），绝不能写「解锁」，
    // 也不能承诺下局补发成就：累计类下局自然重判，快照型（no-hit-finish/
    // speed-finish-100/endless-6000）必须再次达成条件才解锁。totals 则
    // 如实说已暂存补记（R1，notice 不再对累计丢失沉默；无新解锁但落盘
    // 失败时同样 deferred+notice，不许静默）。
    // unlocked 回调只在 persisted 时触发，失败时不许照常庆祝。
    newly.deferred = !saved;
    newly.notice = !saved
      ? (newly.length > 0
        ? "成就记录失败，本次不算解锁，再次达成条件时重新判定（累计已暂存，下次结算补记）"
        : "成就记录失败，累计已暂存，下次结算补记")
      : "";
    newly.pointsTotal = saved ? newly.reduce((sum, a) => sum + (a.points || 0), 0) : 0;
    if (saved) {
      newly.forEach((ach) => unlockCallbacks.forEach((cb) => { try { cb(ach); } catch (e) {} }));
    }
    return newly;
  }

  // 渲染成就墙到 el：已解锁亮色、未解锁灰色带锁，顶部显示进度。
  // R5-6：只给 class、不写 inline style——样式所有权全归 style.css 的
  // .ach-head/.ach-grid/.ach-card(.ach-unlocked/.ach-locked) 与卡内
  // .ach-icon/.ach-name/.ach-desc/.ach-meta（内含 .ach-reward/.ach-date）。
  function renderAchievements(el) {
    if (!el || typeof document === "undefined") return;
    const state = loadAchievements();
    const got = ACHIEVEMENTS.filter((a) => state.unlocked[a.id]).length;
    // 墙头累计含待补记 pending（R1）：落盘失败段的累计已暂存，展示不装少
    const displayTotals = Object.assign({}, state.totals);
    const pending = readPending(state);
    if (pending) applyDelta(displayTotals, pending.delta);
    el.innerHTML = "";
    const head = document.createElement("div");
    head.className = "ach-head";
    head.textContent = "🏆 成就 " + got + " / " + ACHIEVEMENTS.length +
      "（累计 " + displayTotals.runs + " 局 · " + displayTotals.totalDist + " 米）";
    el.appendChild(head);
    const grid = document.createElement("div");
    grid.className = "ach-grid";

    ACHIEVEMENTS.forEach((ach) => {
      const unlocked = !!state.unlocked[ach.id];
      const card = document.createElement("div");
      card.className = "ach-card" + (unlocked ? " ach-unlocked" : " ach-locked");
      const ts = state.unlocked[ach.id];
      const icon = document.createElement("div");
      icon.className = "ach-icon";
      icon.textContent = unlocked ? ach.icon : "🔒";
      const name = document.createElement("div");
      name.className = "ach-name";
      name.textContent = ach.name;
      const desc = document.createElement("div");
      desc.className = "ach-desc";
      desc.textContent = ach.desc;
      // meta 拆 reward/date 两段（R5-6）：手机双列文字列窄，日期缩成
      // M/D 防折行，完整日期放 title 悬停可见
      const meta = document.createElement("div");
      meta.className = "ach-meta";
      const reward = document.createElement("span");
      reward.className = "ach-reward";
      reward.textContent = "奖励 +" + (ach.points || 0) + " 分";
      const date = document.createElement("span");
      date.className = "ach-date";
      if (unlocked && ts > 946684800000) {
        const d = new Date(ts);
        date.textContent = " · 已解锁 " + (d.getMonth() + 1) + "/" + d.getDate();
        date.title = d.toLocaleDateString();
      } else {
        date.textContent = unlocked ? " · 已解锁" : " · 未解锁";
      }
      meta.appendChild(reward); meta.appendChild(date);
      card.appendChild(icon); card.appendChild(name); card.appendChild(desc); card.appendChild(meta);
      grid.appendChild(card);
    });
    el.appendChild(grid);
  }

  global.ACHIEVEMENTS = ACHIEVEMENTS;
  global.checkAchievements = checkAchievements;
  global.loadAchievements = loadAchievements;
  global.renderAchievements = renderAchievements;
  global.onAchievementUnlock = onAchievementUnlock;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { ACHIEVEMENTS, checkAchievements, loadAchievements, renderAchievements, onAchievementUnlock };
  }
})(typeof window !== "undefined" ? window : globalThis);
