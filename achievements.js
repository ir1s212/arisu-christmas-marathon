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
 *          hits: hits,         // 本局撞击次数（app.js 目前没计数；想启用零撞击成就，
 *                              //   在 reset() 里 hits=0、撞击分支 hits++，再传进来）
 *          bestCombo: bestCombo,
 *          milestones: milestonesHit.size,
 *          finished: d >= 4219,
 *        });
 *      返回本次新解锁的成就数组（可能为空），可拼进 overlay-text 展示。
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
  const ACHIEVEMENTS = [
    { id: "first-run",     icon: "👟", name: "第一步",       desc: "完成第一局马拉松",            test: (s, t) => t.runs >= 1 },
    { id: "dist-500",      icon: "🎄", name: "热身完毕",     desc: "单局跑出 500 米",             test: (s) => s.dist >= 500 },
    { id: "dist-1000",     icon: "🎖️", name: "千米里程碑",   desc: "单局跑出 1000 米",            test: (s) => s.dist >= 1000 },
    { id: "dist-2000",     icon: "🥉", name: "铜牌跑者",     desc: "单局跑出 2000 米",            test: (s) => s.dist >= 2000 },
    { id: "dist-3000",     icon: "🥈", name: "银牌跑者",     desc: "单局跑出 3000 米",            test: (s) => s.dist >= 3000 },
    { id: "finish",        icon: "🥇", name: "全程完赛",     desc: "跑满 4219 米，传说中的冒险者", test: (s) => s.dist >= 4219 || s.finished === true },
    { id: "coins-50",      icon: "🪙", name: "小有积蓄",     desc: "单局收集 50 枚金币",          test: (s) => s.coins >= 50 },
    { id: "coins-100",     icon: "💰", name: "圣诞富翁",     desc: "单局收集 100 枚金币",         test: (s) => s.coins >= 100 },
    { id: "no-hit-1000",   icon: "🕊️", name: "毫发无伤",     desc: "零撞击跑出 1000 米",          test: (s) => s.hits === 0 && s.dist >= 1000 },
    { id: "no-hit-finish", icon: "👑", name: "完美马拉松",   desc: "零撞击全程完赛",              test: (s) => s.hits === 0 && s.dist >= 4219 },
    { id: "combo-10",      icon: "🔥", name: "擦身大师",     desc: "单局擦身连击达到 x10",        test: (s) => (s.bestCombo || 0) >= 10 },
    { id: "chests-4",      icon: "🎁", name: "宝箱全收集",   desc: "单局打开全部 4 个里程碑宝箱",  test: (s) => (s.milestones || 0) >= 4 },
    { id: "runs-10",       icon: "🏃‍♀️", name: "常客跑者",     desc: "累计完成 10 局",              test: (s, t) => t.runs >= 10 },
    { id: "total-10000",   icon: "🌟", name: "万米征途",     desc: "累计跑出 10000 米",           test: (s, t) => t.totalDist >= 10000 },
    { id: "total-coins-500", icon: "🎅", name: "圣诞老人本尊", desc: "累计收集 500 枚金币",       test: (s, t) => t.totalCoins >= 500 },
  ];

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
        if (saved && typeof saved === "object") {
          if (saved.unlocked && typeof saved.unlocked === "object") state.unlocked = saved.unlocked;
          if (saved.totals && typeof saved.totals === "object") Object.assign(state.totals, saved.totals);
        }
      }
    } catch (e) { /* 存档损坏就当新档 */ }
    return state;
  }

  function persist(state) {
    try { global.localStorage && global.localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
  }

  // 结算一局：更新累计、判定新解锁、触发回调，返回新解锁成就数组
  function checkAchievements(stats) {
    const s = Object.assign({}, stats || {});
    s.dist = Math.floor(s.dist != null ? s.dist : (s.d || 0));
    s.coins = Math.floor(s.coins || 0);
    const state = loadAchievements();
    const t = state.totals;
    t.runs += 1;
    t.totalDist += s.dist;
    t.totalCoins += s.coins;
    t.bestDist = Math.max(t.bestDist, s.dist);
    t.bestCoins = Math.max(t.bestCoins, s.coins);
    t.bestCombo = Math.max(t.bestCombo, s.bestCombo || 0);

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
    persist(state);
    newly.forEach((ach) => unlockCallbacks.forEach((cb) => { try { cb(ach); } catch (e) {} }));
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
      card.title = ach.desc + (unlocked ? "（已解锁 " + new Date(state.unlocked[ach.id]).toLocaleDateString() + "）" : "（未解锁）");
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
      desc.textContent = ach.desc;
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
