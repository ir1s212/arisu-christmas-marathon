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
 *          drinks: drinksThisRun,       // 本局喝掉的饮料瓶数（drinks-8 成就；缺失不解锁）
 *          skateSmashes: skateSmashRun, // 本局轮滑碾碎障碍数（skate-5 成就；缺失不解锁）
 *          endlessDist: d,              // 无尽局总距离（含 4219 前段；endless-6000 成就，
 *                                       //   缺失时回退用 dist 判定，dist 本就是含无尽的总距离）
 *          finishTimeSec: finishTime,  // 完赛用时秒数（speed-finish-120 成就，<120 秒；
 *                                       //   缺失/<=0/非数字不解锁，未完赛也不解锁）
 *        });
 *      返回本次新解锁的成就数组（可能为空），可拼进 overlay-text 展示。
 *      积分语义（防双发）：成就档先落盘、成功后 newly.pointsTotal 才 > 0，
 *      app 拿到 pointsTotal 直接 save.points += pointsTotal 后 persist() 即可；
 *      落盘失败时 pointsTotal = 0、newly.persisted = false、newly.deferred = true，
 *      本次解锁不算数，下一局结算会重新判定、重新发放，绝不双发。
 *      文案语义（M3）：app 必须看 newly.persisted 再写文案——persisted 为 true
 *      才能写「🏆 成就解锁：…」；为 false 时 newly 只是「本应解锁」清单，
 *      只能写 newly.notice（「成就记录失败，下局重新判定补发」）或不展示，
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
 * 存 { unlocked: {id: 解锁时间戳}, totals: {runs, totalDist, totalCoins, bestDist, bestCoins, bestCombo} }，
 * 与游戏存档 "arisu-marathon" 互不干扰。loadAchievements() 返回合并后的完整状态。
 */
(function (global) {
  const STORAGE_KEY = "arisu-marathon-achievements";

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
    { id: "coins-50",      icon: "🪙", name: "小有积蓄",     desc: "单局收集 50 枚金币",          points: 10,  test: (s) => s.coins >= 50 },
    { id: "coins-100",     icon: "💰", name: "圣诞富翁",     desc: "单局收集 100 枚金币",         points: 25,  test: (s) => s.coins >= 100 },
    // T8：250 实测达成率 0%（完赛者金币 P90 188），门槛降到 200；id 同步改名，
    // 旧 coins-250 解锁记录迁移到 coins-200（拿到 250 必然拿到 200），
    // 更旧的 coins-150 迁移到 coins-100（同理），见 loadAchievements 迁移表。
    { id: "coins-200",     icon: "💎", name: "金币收藏家",   desc: "单局收集 200 枚金币",         points: 25,  test: (s) => s.coins >= 200 },
    { id: "no-hit-1000",   icon: "🕊️", name: "毫发无伤",     desc: "零撞击跑出 1000 米",          points: 25,  test: (s) => s.hits === 0 && s.dist >= 1000 },
    { id: "no-hit-2000",   icon: "🦌", name: "踏雪无痕",     desc: "零撞击跑出 2000 米",          points: 25,  test: (s) => s.hits === 0 && s.dist >= 2000 },
    { id: "no-hit-finish", icon: "👑", name: "完美马拉松",   desc: "零撞击全程完赛",              points: 75,  test: (s) => s.hits === 0 && s.dist >= 4219 },
    { id: "combo-5",       icon: "✨", name: "擦身小能手",   desc: "单局擦身连击达到 x5",         points: 10,  test: (s) => (s.bestCombo || 0) >= 5 },
    { id: "combo-10",      icon: "🔥", name: "擦身大师",     desc: "单局擦身连击达到 x10",        points: 25,  test: (s) => (s.bestCombo || 0) >= 10 },
    // T8：3 箱在 2000 米与 dist-2000 同帧解锁（纯重复）；改 5 箱 = 跑到 3600 米
    // 开满前五箱，与 dist 系列错开。旧 chests-3/chests-4 解锁记录迁移保留（不收回已发成就）。
    { id: "chests-5",      icon: "🎁", name: "宝箱猎手",     desc: "单局打开 5 个里程碑宝箱（跑到 3600 米）", points: 25, test: (s) => (s.milestones || 0) >= 5 },
    // S12/T8：需 app 传 stats.drinks / stats.skateSmashes；字段缺失（undefined）绝不解锁。
    // drinks 门槛 5→8（5 瓶达成率 68-92% 是白送）；旧 drinks-5 解锁记录迁移保留。
    { id: "drinks-8",      icon: "🥤", name: "补给达人",     desc: "单局喝掉 8 瓶能量饮料",        points: 25,  test: (s) => s.drinks !== undefined && s.drinks >= 8 },
    { id: "skate-5",       icon: "🛼", name: "轮滑碾压者",   desc: "单局用轮滑碾碎 5 个障碍",      points: 25,  test: (s) => s.skateSmashes !== undefined && s.skateSmashes >= 5 },
    // T8 新增：无尽/用时跟上新系统。endlessDist 缺失回退 dist（dist 含无尽段）；
    // finishTimeSec 缺失/非正数绝不解锁，且必须真完赛（finished 或 dist>=4219）。
    { id: "endless-6000",  icon: "♾️", name: "无尽远征",     desc: "无尽模式跑到 6000 米",        points: 25,  test: (s) => Math.max(s.dist || 0, s.endlessDist || 0) >= 6000 },
    { id: "speed-finish-120", icon: "⚡", name: "疾风完赛",  desc: "2 分钟内全程完赛",            points: 25,  test: (s) => s.finishTimeSec !== undefined && s.finishTimeSec > 0 && s.finishTimeSec < 120 && (s.finished === true || s.dist >= 4219) },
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
    return { unlocked: {}, totals: { runs: 0, totalDist: 0, totalCoins: 0, bestDist: 0, bestCoins: 0, bestCombo: 0 } };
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
            // 旧档迁移（旧 id -> 新 id）：门槛降低的必然满足新门槛（coins-250->200、
            // coins-150->100）；门槛提高的保留已发成就、不收回（drinks-5->8、
            // chests-3/4->5）。迁移只搬解锁标记，积分早已发放，不重复发分。
            const LEGACY = {
              "coins-250": "coins-200", "coins-150": "coins-100",
              "drinks-5": "drinks-8", "chests-3": "chests-5", "chests-4": "chests-5",
            };
            Object.keys(LEGACY).forEach((oldId) => {
              const v = Number(saved.unlocked[oldId]);
              const newId = LEGACY[oldId];
              if (!state.unlocked[newId] && isFinite(v) && v > 0) {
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
            state.totals.bestDist = clampNum(t.bestDist, 999999);
            state.totals.bestCoins = clampNum(t.bestCoins, 999999);
            state.totals.bestCombo = clampNum(t.bestCombo, 999999);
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
    // finishTimeSec 保留小数（119.6 秒算 <120），非正数/非数字归 undefined 不解锁
    s.endlessDist = input.endlessDist == null ? undefined : clampNum(input.endlessDist, 999999);
    const ft = Number(input.finishTimeSec);
    s.finishTimeSec = input.finishTimeSec == null || !isFinite(ft) || ft <= 0 ? undefined : ft;
    s.finished = input.finished === true;
    const state = loadAchievements();
    const t = state.totals;
    if (input.countRun !== false) { // 无尽段补判成就时 countRun:false，不重复计局
      t.runs = clampNum(t.runs + 1, 999999);
      t.totalDist = clampNum(t.totalDist + s.dist, 999999999);
      t.totalCoins = clampNum(t.totalCoins + s.coins, 999999999);
    }
    t.bestDist = Math.max(t.bestDist, s.dist);
    t.bestCoins = Math.max(t.bestCoins, s.coins);
    t.bestCombo = Math.max(t.bestCombo, s.bestCombo);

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
    // N2 原子性：先落盘、成功才发分。落盘失败（quota/隐私模式）时本次解锁与
    // totals 一起作废，pointsTotal=0，下一局结算重新判定重新发——宁可延迟，
    // 绝不双发。newly 仍返回供展示，app 可看 newly.persisted 决定文案。
    const saved = persist(state);
    newly.persisted = saved;
    // M3 文案/回调语义：落盘失败时 newly 只是「本应解锁」清单，解锁不算数。
    // deferred=true + notice 供 app 写「下局补发」文案（或不展示），绝不能写「解锁」；
    // unlocked 回调只在 persisted 时触发，失败时不许照常庆祝。
    newly.deferred = !saved && newly.length > 0;
    newly.notice = newly.deferred ? "成就记录失败，下局重新判定补发" : "";
    newly.pointsTotal = saved ? newly.reduce((sum, a) => sum + (a.points || 0), 0) : 0;
    if (saved) {
      newly.forEach((ach) => unlockCallbacks.forEach((cb) => { try { cb(ach); } catch (e) {} }));
    }
    return newly;
  }

  // 渲染成就墙到 el：已解锁亮色、未解锁灰色带锁，顶部显示进度
  function renderAchievements(el) {
    if (!el || typeof document === "undefined") return;
    const state = loadAchievements();
    const got = ACHIEVEMENTS.filter((a) => state.unlocked[a.id]).length;
    el.innerHTML = "";
    const head = document.createElement("div");
    head.className = "ach-head";
    head.textContent = "🏆 成就 " + got + " / " + ACHIEVEMENTS.length +
      "（累计 " + state.totals.runs + " 局 · " + state.totals.totalDist + " 米）";
    head.style.cssText = "font-weight:700;margin:0 0 10px;";
    el.appendChild(head);
    const grid = document.createElement("div");
    grid.className = "ach-grid";
    grid.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;justify-content:center;";
    ACHIEVEMENTS.forEach((ach) => {
      const unlocked = !!state.unlocked[ach.id];
      const card = document.createElement("div");
      card.className = "ach-card" + (unlocked ? " ach-unlocked" : " ach-locked");
      const ts = state.unlocked[ach.id];
      card.title = ach.desc + "（奖励 " + (ach.points || 0) + " 分）" +
        (unlocked ? "（已解锁" + (ts > 946684800000 ? " " + new Date(ts).toLocaleDateString() : "") + "）" : "（未解锁）");
      card.style.cssText = "width:112px;padding:10px 6px;border-radius:14px;text-align:center;" +
        (unlocked
          ? "background:#fdf6e3;color:#3a3325;border:2px solid #f2b93c;"
          : "background:#10233a;color:#a9c2da;border:2px solid #33506f;opacity:.75;");
      const icon = document.createElement("div");
      icon.textContent = unlocked ? ach.icon : "🔒";
      icon.style.cssText = "font-size:26px;line-height:1.3;";
      const name = document.createElement("div");
      name.textContent = ach.name;
      name.style.cssText = "font-size:13px;font-weight:700;margin-top:2px;";
      const desc = document.createElement("div");
      desc.textContent = ach.desc + " · +" + (ach.points || 0) + " 分";
      desc.style.cssText = "font-size:12px;line-height:1.55;margin-top:2px;";
      card.appendChild(icon); card.appendChild(name); card.appendChild(desc);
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
