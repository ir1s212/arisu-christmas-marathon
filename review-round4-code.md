# 圣诞马拉松评审 Round 4 — 代码质量 / 回归 / W560 / 分段落账

评审对象：HEAD `ac46624`（loop round3：竖屏 W560 裁视野 + 冲线即落账 + 无尽爬升 + 保底保喝到）。
先读 `review-round3-code.md` M1–M13 与 `git show HEAD`，再通读现行 app/achievements/easter/music/theme/sw/index/records/style 与 test/。只评审、不改代码（本文件除外）。

实跑（亲自跑，探针未入仓）：

- `node --check` 全部 JS 全过；`node test/smoke.js` SMOKE OK（dist=1070）；`node test/state.js` STATE OK（122 条 assert）；`node test/soak.js` 12 局 1328–4194m、完赛 0/12，exit 0；`node test/balance-sim.js 20` 能跑完（无断言）。
- 自写三支探针（/tmp/probe-r4.js、probe-r4b.js、probe-r4-sw.js）：**忠实 index.html DOM**（endless-btn 静态存在、continue-btn 不存在）、capture+bubble 双 keydown handler 按浏览器顺序派发、主存档/成就档分别注入 quota、冲线→无尽 6102m 全账目、SW mock caches/fetch 真跑 handler（含挂起网络、3.2s 慢网络、cache.match 挂起、404、query）、W560↔W900 切换/暂停切换/反复横跳、异常注入（#points/#hud-dist setter 抛错、删 ctx.ellipse + 彩虹光环）、records 脚本真跑损坏存档、不同 dt 跳高、duck 真定时器 900ms。标「实证」的都是探针输出。

总评：M1/M2/M4 这三刀真砍下去了，冲线落账的 happy path 账目也对。但分段落账只结了「积分」这一本账——成就 totals 的无尽段被 countRun:false 一刀切没了；persist() 的返回值全线被无视，于是「已落账」三个字在 quota 时是撒谎；SW 超时竞速是逐请求独立竞速，恰好把「同代际」竞速成了混搭。测试又厚了一层，但 keydown 断言测的是彩蛋 handler、不是 app handler——假绿比没测更贵。

---

## 一、第三轮 M1–M13 逐条复查

| # | 判决 | 证据 |
|---|------|------|
| M1 pendingFinish 未落账 | **修好（happy path）** | 实证：干净冲线后 storage 立刻有 `{"best":4219,"points":565,"runs":1,"bestTime":119.05}`，成就档 totals.runs=1/totalDist=4219，overlay 写「已落账」。刷新/关页不再蒸发。但 persist 失败时文案照样写已落账，见 Q2；成就 totals 无尽段漏记，见 Q1。 |
| M2 结算页空格误触重开 | **修好（但仓内测试是假绿）** | 实证（capture+bubble 双 handler 真派发）：pendingFinish 按 Space/ArrowUp，pending 仍 true、running 仍 false。jump-btn pointerdown/click 同样守卫。但 test/state.js 的 _winH 单槽被 easter 的 capture keydown 覆盖，仓内那两条 keydown 断言根本没调用 app handler，见 Q11。 |
| M3 成就原子性残留 | **一半** | 成就档 quota 修好了：实证 overlay 只写「🏆 成就记录失败，下局重新判定补发」、不写解锁，unlockCallbacks 触发 0 次。但反向没修：主存档 quota、成就档成功时 overlay 仍写「现有 565 分，已落账」，storage 里主存档为 null、成就已记账，刷新后分/最佳全丢且永不补发（Q2）。且「下局重新判定补发」对快照型成就（no-hit-finish/speed/endless-6000）是假话（Q3）。 |
| M4 duck 定时器互杀 | **修好** | 实证真定时器：click-duck（button 源）→画布下滑（swipe 源）→抬指，900ms 后 duckHeld=false、两源全清。分源定时器 + setDuck 重新按住取消本源待释放，闭环完整。 |
| M5 SW 无超时/404/污染 | **基本修好，竞速引入混搭** | 实证：网络挂起时导航 3005ms 给缓存 index；404 已知/未知导航回退缓存；未知 GET 不入缓存、query 不串体（data.json?id=1 在线透传、storeSize=0）。但逐请求独立竞速 = 旧 HTML + 新 JS 混搭（Q4），cache.match 挂起时 respondWith 仍无限挂（Q5），已知路径 query 缓存击穿被剥掉（Q5）。 |
| M6 异常隔离漏两处 | **一半** | finalizeRun 的 renderUpgrades/overlay 包 try 了，draw 整体包 try + ellipse 回退。实证删 ctx.ellipse 普通 draw 不抛。但 start()/continueEndless() 的 renderUpgrades 裸奔（抛错 = running=true 无循环，Q7），updateHud 抛错整帧 draw 被跳过（Q7），彩蛋 draw 的 ellipse 没回退且 save/restore 泄漏（Q8）。 |
| M7 动态 continue 按钮 | **基本修好** | 生产路径已改静态：index.html 里 endless-btn 排第一、hidden 初始，style.css 有 .endless-btn 正式规则 + 竖屏整行。实证 continueBtn() 找到静态按钮、补 class、接线一次。但接线要等第一次 start()/finishLine() 才发生（加载后 wired=false；hidden 按钮点不到，实际无害），.continue-btn 类在 CSS 里仍无任何规则（靠 .endless-btn 撑着，动态兜底路径建出的按钮带双 class 所以也无害）。仓内测试测的仍是动态创建路径而非生产静态路径（Q11）。 |
| M8 records clamp 半套 | **一半** | totalLv 用 clamp 后等级（实证 99/99/99 → 23），无尽最佳/最佳用时已展示。但 clamp 口径与 app 仍不一致：实证同一存档 records 显示 best=99999、points=88888888、bestTime=90000 显示「—」，app clamp 成 best=4219、points=999999、bestTime=90000 照收。runs 战绩页仍不读不显示。见 Q10。 |
| M9 无尽入口账目观感 | **一半** | finishLine 刷新积分显示、overlay 写明当前耐力、升级按钮 pendingFinish 禁用且 handler 自查——这三处修了。但冲线判定仍先于耐力判定：实证 stamina=-5 冲线进 pendingFinish（overlay 显示当前耐力 0），点继续无尽一帧死亡 dist=4221、bestEndless=4221 落账——耐力在终点线前归零仍刷无尽纪录，无保底耐力。 |
| M10 完赛庆祝冻结/Konami 死代码 | **一半** | Konami 蓄力修好了：实证未开局输完 Konami（第一个 ↑ 顺带开局）rainbowPending=true，下一局 onStart rainbowT=30。靠 easter capture 阶段抢先记录 seqBeganIdle。但完赛横幅仍冻结：实证冲线后 banner=「🥇 全程马拉松完赛！🥇」、particles=190，连 draw 两次纹丝不动，overlay 后面永远看不到烟花；进无尽才继续播、重开直接清掉。finishLine 也不通知彩蛋 runActive 已结束（Q9）。 |
| M11 共享 AudioContext 哑火 | **修好** | beep 判 closed 丢弃重取、catch 里清缓存；music ensureContext 对 closed 重建。仓内断言偏弱（`audioCtx===null \|\| state!=='closed'` 近恒真），但代码路径本身闭环。 |
| M12 跳跃缓冲 vs 下滑 | **修好** | swipe 无条件清 jumpBufferT，按住 ↓ 落地清缓冲不起跳，state.js 有真 handler 断言，本轮探针复核无回归。 |
| M13 测试路径级覆盖 | **一半** | state.js 长到 122 条 assert：冲线落账、无尽增量、duck 分源、W560 切换、flash 队列都有真断言。但 keydown 两条是假绿（Q11），endless 按钮测的是非生产路径，SW/records/落盘失败/成就 totals 仍零仓内覆盖，soak 完赛 0/12 且无距离下限断言。 |

小结：真修好 4 条（M1 happy path/M2/M4/M11，M12 亦可算）、基本修好 2 条（M5/M7）、一半 7 条（M3/M6/M8/M9/M10/M13 及 M1 的失败路径）。没有 P1 残留，但 Q1/Q2/Q4/Q7/Q11 都是「修法本身造的新坑」，且都恰好落在刚修好的功能上。

---

## 二、新问题（按严重度）

### Q1. [P2] 成就 totals 无尽段漏记：countRun:false 把距离/金币/最佳一起切没了
- 位置：app.js:466（无尽死亡只在 d≥6000 时补判，传 dist:0/coins:0/countRun:false）、achievements.js:178-183。
- 实证：冲线快照 coins=165（含宝箱+1225 彩蛋），无尽跑到 6102m、coins=200 死亡。成就 totals 仍是 runs=1、totalDist=4219、totalCoins=165、bestDist=4219——无尽段 1883m、35 金币从未进累计，bestDist 永远停在 4219（成就墙「累计 X 米」与 bestDist 语义全错）。d<6000 时连补判都不调用，漏得更彻底。total-10000/total-coins-500 因此被系统性推迟：专跑无尽的玩家累计进度几乎不涨。
- 改法：无尽补判传增量（dist=d-4219、coins=coins-快照coins、countRun:false 只免 runs），或 achievements 加 totalsDelta 入参；bestDist 用 endlessDist 更新。d 任意值都补判，不要只在 ≥6000 时。

### Q2. [P2] persist() 返回值全线被无视：「已落账」在 quota 时撒谎，反向丢分原样保留
- 位置：app.js:420 finishLine `persist()` 不看返回值、430/440 文案写死「已落账」；settleAchievements（389-404）`save.points += pointsTotal; persist();` 同样不看；start/finalizeRun/升级购买同理。
- 实证：只让主存档 key 抛 quota 冲线——内存 best=4219/points=565，storage 主存档为 null，成就档已落盘，overlay 明写「现有 565 分，已落账」+「🏆 成就解锁…（成就奖励 +330 分）」。刷新后最佳/积分/用时全丢，成就却已记账，奖励永不补发。这正是 M3 的反向窗口，冲线即落账把窗口从「结算时」挪到了「冲线时」，没有关上。
- 改法：persist() 返回布尔必须被消费：finishLine 落盘失败时文案改「落账失败，别刷新」+ flash 警告；settleAchievements 的奖励文案同理。根治仍是成就与主存档同 key 同写，或落盘失败时把成就解锁也回滚（两 key 无事务，至少顺序要保证「先主后成就」且主失败就不判成就）。

### Q3. [P3] deferred 文案「下局重新判定补发」对快照型成就是假话，且双 notice 重复
- 位置：achievements.js:206 notice 写死；app.js:466 无尽补判。
- 实证一：成就档 quota 时冲线（no-hit-finish/speed-finish 本应解锁），下一局普通跑 500m 死亡，overlay 仍只有「成就记录失败，下局重新判定补发」——no-hit-finish 要求再次零撞击完赛、speed 要求再次 <120s 完赛，「下局重新判定」根本不会发生，notice 每局重复出现直到玩家重新达成。
- 实证二：endless-6000 落盘失败后，下一局再次完赛（未进无尽）endless-6000 仍未解锁——finishSnapshot 不带 endlessDist，补判路径只有再次跑到 6000 一条。且该局 overlay 出现两遍 notice（4219 段 achText 一遍 + 无尽补判一遍，中间无句号分隔）。
- 改法：notice 改如实文案（「成就记录失败，达成条件时重新判定」）；或把 deferred 清单持久化到主存档、下局结算时按快照补判。achText 拼接时 notice 去重。

### Q4. [P2] SW 超时竞速逐请求独立：旧 HTML + 新 JS 混搭正是它声称防住的病
- 位置：sw.js:123-147，每个 fetch 各自 race(network, 3s)。
- 实证：index 请求网络挂起 → 3s 给缓存旧 index；紧接着 app.js 请求网络恢复快速返回 → 给新 app.js。结果旧 HTML + 新 JS 同页共存。发版后弱网首访最容易命中：导航慢、子资源快（或反之新 HTML + 旧 JS）。新 JS 若引用新 DOM id，配合 Q7 的 start() 裸 DOM 就是开局即冻结。网络优先防混搭的前提是整页同代际，逐请求竞速把这个前提拆了。
- 改法：竞速决策按「本次导航代际」统一：导航超时用了缓存，本页后续子资源在短窗口内也优先缓存（或反之）；或导航超时给缓存时在响应里注入标记让页面提示刷新。至少把混搭窗口写进注释、别再声称防混搭。

### Q5. [P3] SW 竞速只竞 network：cache.match 挂起仍白屏；已知路径 query 击穿被剥
- 位置：sw.js:113-118 cachedFallback、139-146、100-110 cacheKey 剥 query。
- 实证一：network 挂起 + caches.match 挂起时，respondWith 3.6s 后仍 pending——3s 超时只竞 network，超时后 `await cachedFallback()` 无界等待。Cache Storage 卡死（存储压力/损坏）时有缓存也白屏，和 M5 原病同形。
- 实证二：`app.js?v=999` 在 404 时回退缓存旧 app.js，query 版本击穿被剥 query + 4xx 回退双重吃掉——发版想用 ?v= 强刷的用户拿到旧版且无任何提示。未知路径 query 已保留，已知路径是故意剥的，但与 4xx 回退叠加后「强刷」语义全失。
- 改法：cachedFallback 也加超时（竞速到点给 503/网络结果）；带 query 的已知路径请求若网络 4xx，至少导航类才回退、子资源透传错误让问题可见。

### Q6. [P2] W560 切换不重排实体：障碍瞬移进画面/消失，暂停切换无无敌，横跳刷无敌
- 位置：app.js:20-40 applyViewportWidth（只改 player.x + running 时 0.3s 无敌）、50-53 resize 防抖 100ms。
- 实证一：竖屏障碍在 x=600（画面右缘外 40px）切横屏，障碍原地不动出现在 x=600，距玩家（x=130）470px，预警时间从约 0.69s 砍到 0.65s 且视觉上凭空出现；反向横屏 x=900 的障碍切竖屏后在画面外 340px，生成间隔按旧 travel 算的到达节奏全乱，画面会出现无障碍空窗。items/coinList 同理。
- 实证二：暂停中切换 W，invulnT=0——旋转后恢复游戏，玩家 x 已瞬移 30px，障碍若正压在新 x 上，恢复即撞（running 时有 0.3s 无敌，暂停时没有，恰好暂停旋转是最常见姿势）。
- 实证三：每 0.29s 横跳一次 W（拖窗口过 600px 断点/折叠屏），invulnT 每跳刷新 0.3s，可链式无敌。防抖 100ms 挡不住 290ms 间隔。
- 另：CSS aspect-ratio 媒体查询即时生效、JS W 防抖 100ms 后才切，旋转瞬间 100ms 内画布被拉伸（560 逻辑画进 900 比例容器或反之）。
- 改法：切换时按比例重排 obstacles/items/coinList 的 x（或整体平移保持距玩家距离）；暂停切换也给恢复后无敌（或恢复时补）；无敌加冷却（如 2s 内只给一次）。

### Q7. [P2] 异常隔离新漏点：start/continueEndless 抛错 = running=true 无循环；updateHud 抛错整帧不画
- 位置：app.js:328-347 start（renderUpgrades 裸奔且在 scheduleLoop 之前）、368-382 continueEndless（同）、804 updateHud + loop 的 `try{update;draw}`。
- 实证一：#points setter 抛错时 start() 抛 TypeError，此时 running=true、overlay 已 hidden、runs 已 +1、rafId=0——游戏冻结在第一帧，空格/跳跃键因 running=true 只会 jump()，玩家只能靠暂停键 toggle 两次自救（togglePause 恢复路径会 scheduleLoop）。
- 实证二：pendingFinish 时同样注入，continueEndless() 抛错后 running=true、pendingFinish=false、endless=true、rafId=0——无尽选择已被消费、循环没起来，冻结且不可重试。
- 实证三：#hud-dist setter 抛错时 loop 一帧 dist 照涨、fillText 调用增量 0——update 末尾 updateHud 抛错把同帧 draw 一起跳过，每帧如此，画面冻结游戏盲跑（M6 的 draw 盲跑换了个入口）。
- 改法：start/continueEndless 的 DOM 段包 try、scheduleLoop 放 finally 等价位置；loop 里 update 与 draw 分开 try；updateHud 内部 setText 逐个守卫或整体包 try。

### Q8. [P3] 彩蛋 draw 的 ellipse 无回退 + save/restore 泄漏
- 位置：easter.js:398（rainbow 光环 ctx.ellipse 裸调用）、drawInner 的 egg("draw") 在 ctx.restore() 之后（app.js:929）。
- 实证：删 ctx.ellipse + 彩虹光环激活，连 draw 三次，ctx save 深度 0→3——egg draw 在 save 后抛错、restore 没执行，shadowBlur/alpha/transform 状态逐帧泄漏进后续雪花/flash 绘制。app 自己的 halo 已做 arc 回退，彩蛋没跟上；egg() 守卫只防抛错出界，防不住状态泄漏。
- 改法：easter ellipse 同样 arc 回退；或 egg draw 前后 save/restore 配对由 app 兜底（draw 的 catch 里多 restore 一次并重置 shadowBlur）。

### Q9. [P3] finishLine 不通知彩蛋：runActive  stale，pendingFinish 输 Konami 光环被重开清掉
- 位置：app.js:408 finishLine（无 egg 通知）、easter.js onGameOver 才清 runActive。
- 实证：冲线后 eggs._state() banner 冻结、particles=190、canReward=false（isRunning hook 兜住发奖），但 runActive 仍 true、seqBeganIdle 判定按「局内」算：pendingFinish 时按 ↑，seqLen=1 且 beganIdle=false。此刻输完 Konami 走「局内立即生效」rainbowT=30，但 update 已停、光环不衰减也不显示；点「再跑一次」onStart 把 rainbowT 清零——蓄力与立即两头落空。点继续无尽则光环在无尽段生效（算是意外补偿）。
- 改法：finishLine 调 egg("onPause", true) 或新增 onFinish 通知（清序列、runActive=false、banner/particles 决定去留）；Konami 在 pendingFinish 应走蓄力分支。

### Q10. [P3] records 与 app clamp 口径仍各说各话，runs 仍缺席
- 位置：records.html:237-241 vs app.js 存档载入段。
- 实证：同一存档 {best:99999, points:88888888, bestTime:90000, bestEndless:4219, runs:77}，records 显示 best=99999（app 4219）、points=88888888（app 999999）、bestTime「—」（app 90000 照收，records 上限 86400）、bestEndless 显示「4219 m」（app recordsText 要求 >4219 才显示，4219 本身不是无尽纪录）、runs=77 两页都不展示（app 存了、records 不读）。分享文案带的是 records 口径，与游戏内不一致。
- 改法：两页共用一份 clamp 常量（best≤4219、points≤999999、bestTime 上限统一）；bestEndless>4219 才显示；补 runs 展示或删掉存档字段。

### Q11. [P2] 测试假绿两处：keydown 断言测错 handler，endless 按钮测非生产路径
- 位置：test/state.js:26（_winH 单槽）、292-294（keydown 断言）、48-49（harness 注释与实现）。
- 实证一：harness `addEventListener(t,f){_winH[t]=f}` 单槽覆盖，app keydown（bubble）先注册、easter keydown（capture）后注册覆盖之。state.js 两条 M2 keydown 断言调用的是 easter handler——它本来就不会 start，断言恒真。app 的 pendingFinish 守卫删掉，测试照样绿（本轮探针用双 handler 派发才真测到守卫有效）。
- 实证二：harness 注释写「index.html 无此按钮」，但 index.html 明明有静态 endless-btn；harness 把 endless-btn 也设为不存在，测的是动态创建兜底路径，生产静态路径（接线时机、hidden 初始、DOM 序第一）零覆盖。注释与 index.html 现状直接矛盾，说明 harness 没跟上 M7 的改法。
- 改法：harness addEventListener 改数组 + capture 排序派发；getElementById 按 index.html 真实 id 集合建元素（解析 index.html 或手工清单同步）；把本轮探针的 quota/SW/records/totals 用例搬进仓。

### Q12. [P3] dt clamp 让 finishTime/speed 成就可刷，跳高仍随帧率变（N10 残留 + 新受害者）
- 位置：app.js loop dt clamp 0.05、runTime 累加 dt、speed-finish-120 成就。
- 实证：loop 三帧间隔各 100ms（10fps），runTime 只涨 0.15s（真实 0.3s）——低帧率下游戏整体慢动作，finishTime 按游戏内时间算，<120s 疾风完赛在 10fps 设备上真实 240s 也能拿。跳高顶点 dt=1/30→146.7px、1/60→154.0、1/120→157.7，与二轮数字一字不差，W560 下玩家更大、障碍判定宽不变，低帧率竖屏玩家跳高差 11px 更容易蹭障碍顶。
- 改法：固定步长累加器（accumulator + 插值或至少子步进物理）；finishTime 用 performance.now 差值（扣暂停）而非 dt 累加。

### Q13. [P3] W560 约定死代码 + 桌面 backing 仍无上限
- 位置：app.js:5-9 约定注释、20-40（--game-w/--game-h/portrait-narrow 三处切换）、42-48 fitCanvas。
- 实证：style.css 里 grep 不到 portrait-narrow 与 --game-w 的任何规则，竖屏 aspect-ratio 是媒体查询里硬编码 560/360——JS 约定与 CSS 各维护一份 560，哪天改逻辑宽只改一边就拉伸。fitCanvas backing：cssW=1600/DPR2 → 3200×1280，cssW=2560/DPR2 → 5120×2048（scale 只封 DPR 不封总量，N11 原样）。竖屏 backing 740×476 倒是合理。
- 改法：CSS 真用 var(--game-w)/var(--game-h) 或删掉死约定只留媒体查询一处真相；fitCanvas 给 backing 总像素封顶（如 ≤2560 宽）。

---

## 一句话总结

三轮的 P1/P2 主干都修住了，但分段落账漏了成就 totals 这本账（Q1）、「已落账」在落盘失败时撒谎（Q2）、SW 竞速竞出了混搭（Q4）、W560 切换不重排实体（Q6），且仓内 keydown 测试是假绿（Q11）——先修 Q11 让测试能抓人，再修 Q1/Q2/Q4/Q7，否则第五轮还是靠仓外探针抓仓内测不到的路径。
