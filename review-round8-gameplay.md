# 第八轮玩法评审（最后一轮，只查致命/回归）

HEAD e6206d0。脾气不好，话短。

## 测试

- `node test/smoke.js` ✅ SMOKE OK（dist=968 coins=55 hits=6）
- `node test/state.js` ✅ STATE OK
- `node test/balance-sim.js` ✅ V1 校准达标（完美完赛 94.2%、0.10 档 12.0%），数值无回归

## X1 复查：真修 ✅

`settleOnHide` 的 `paused` 守卫已删（app.js），pagehide 对 dist>100 无条件结算。
state.js 补了真实顺序断言：hidden→pagehide 落账（:961）、手动暂停关页落账、
blur 暂停关页落账、短局不结算不计局、双 pagehide 不双结。第七轮骂的
「测试给 bug 背书」这次反过来了，测试在守修复。pendingFinish 时 running=false
不重复结（冲线已落账），无尽段暂停关页走增量结算。没毛病。

## X2 复查：真修 ✅，但留了两个尾巴

drinks-9 单局门槛废除，改累计 `drinks-total-50`，注释附了分构筑达成率/攒满
局数探针表（各构筑 6–9 局），旧单局成就一律不升格兑换。探针实测：
6 局 × 9 瓶 → totalDrinks=54，成就正常解锁。方向对了。

尾巴（不致命，但别装没看见）：

1. **无尽段饮料不计累计**：`finalizeRun` 无尽增量调用 `settleAchievements`
   没传 `drinks` 增量（achievements.js 头注释自己写了「app 不传则无尽段瓶数
   不计」——写了约定却没接线）。结算页还写着「累计与无尽成就已照常记账」，
   对饮料是假话。修法一行：传 `drinks: drinksRun - finishSnapshot.drinks`。
2. **结算页幽灵门槛**：app.js:807 的 crossed 提示还留着 `["饮料", …, [9]]`，
   drinks-9 已不存在，玩家无尽段喝到第 9 瓶会被告知「新达到单局成就门槛
   （饮料 9），不补判」——一个不存在的成就。删掉这一行。
3. **totalDrinks 零测试覆盖**：test/ 里 grep 不到，靠我手动探针验的。
   下次谁动 achievements，这条线没人守。

## 新致命问题

无。app.js/achievements.js 本轮改动（结算口径、累计成就、成就 desc 加
「4219 米前」限定）无双计、无蒸发、无死成就：冲线快照与终局二选一传
drinks，不双算；test(s,t) 签名调用方已传 totals。

## 结论

可以交付。上面两个尾巴是一行级修复，修完不用再评审——再开一轮就是
为了评审而评审了。
