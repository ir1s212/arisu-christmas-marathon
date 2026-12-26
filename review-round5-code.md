# 圣诞马拉松评审 Round 5 — 代码质量 / 回归 / 分段落账失败路径 / SW 代际

评审对象：HEAD `7740e8a`（loop round4：无尽累计补记/固定步长/SW同代际/成就墙根治）。
先读 `review-round4-code.md` Q1–Q13 与 `git show HEAD`，再通读现行 app/achievements/easter/sw/records/index/style 与 test/。只评审、不改代码（本文件除外）。

实跑（亲自跑，探针未入仓）：

- `node --check` 全部 JS 全过；`node test/smoke.js` SMOKE OK（dist=897）；`node test/state.js` STATE OK（169 条 assert）；`node test/soak.js` 12 局 1042–3670m、完赛 0/12，exit 0；`node test/balance-sim.js 20` 能跑完（无断言）。
- 自写探针 `/tmp/probe-r5.js`（复用 state.js 的 boot harness：忠实静态 endless-btn、capture+bubble 双 keydown）：totals 6102 全账目、成就档在冲线段/无尽段分别 quota、主存档两次 persist 分别失败、升级/start 落盘失败、W560 重排预警时间与外推实体、固定步长跳高/runTime/0.25 cap、update 抛错时 loopAcc、start/continueEndless DOM 顺序、pendingFinish 输完 Konami、records 脚本真跑损坏存档。
- SW 探针 `/tmp/probe-r5-sw.js`：mock caches/fetch 真跑 handler，含慢导航+后台更新后二次导航、部分预缓存缺失、cache.put 挂起、cache.match+network 双挂起、?v= 强刷 404/200、跨 client 代际窗口。标「实证」的都是探针输出，毫秒数为本机实测。
- 变异测试（/tmp/mut-r5 副本）：删 pendingFinish keydown 守卫 → state.js 变红（Q11 真修）；无尽 totals 增量改 0 → 变红；删 scheduleLoop 的 rafId 守卫（双循环）→ **照样绿**；`hud-best` 拼错成 `hud-bestz` → **照样绿**。

总评：Q1/Q11/Q12 的主干是真修好的，变异测试能抓人了。但这一轮的修法又在同一批功能上留了新坑：分段落账的 totals 在任一段落盘失败时整段蒸发且永不补记（R1），SW 同代际窗口被自己的后台更新在二次导航时拆穿（R3），固定步长累加器在 update 抛错时无限膨胀（R7）。仓内测试对 SW/records 仍是零覆盖，所以 R3/R4/R9 全靠仓外探针。

---

## 一、第四轮 Q1–Q13 逐条复查

| # | 判决 | 证据 |
|---|------|------|
| Q1 totals 无尽段漏记 | **修好（happy path），失败路径整段蒸发** | 实证：冲线快照 coins=230，无尽到 6102m/coins=265 死亡，totals={runs:1,totalDist:6102,totalCoins:265,bestDist:6102,bestCoins:265}，d<6000 也补判，delta 模式单局成就零误判（增量 2000m/150 币只解锁 endless-6000）。但任一段成就落盘失败，该段 totals 永久丢失，见 R1。 |
| Q2 persist 返回值被无视 | **基本修好，顺序与可见性残留** | 主存档 quota 冲线/结算写「存档失败，别刷新」、不写已落账（仓内有断言）。但 finishLine 的 persisted 取的是 settleAchievements 之前那次 persist（app.js:464-465），两次结果不一致时文案与实际落盘对不上（R2）；升级购买的失败 flash 在非 running 时根本不绘制（R2）；start() 的 persist 仍裸奔（app.js:355）。 |
| Q3 deferred 文案假话/双 notice | **修好** | notice 改「本次不算解锁，再次达成条件时重新判定」，appendAchText 去重，仓内有断言。但 notice 没覆盖 totals 本身的丢失（R1），且终局 overlay 出现两行「🏆 成就解锁：」（4219 段一遍+无尽段一遍，实证 A），只是观感问题。 |
| Q4 SW 逐请求竞速混搭 | **一半** | 实证基本场景成立：慢导航 3009ms 给旧 index，紧接着 app.js 1ms 给旧 app（缓存优先、不发网络）。但后台更新把 index 缓存换新后，二次慢导航给**新 index + 旧 app**（R3）；预缓存缺一个文件时该文件走网络新版（R3）；窗口是 SW 全局变量、跨 client 串扰（R3）。 |
| Q5 cache.match 挂起/?v= 强刷 | **基本修好** | 实证：match+network 双挂起导航 6002ms 给 503，不再无限白屏；`app.js?v=999` 404 透传不回退。但 cache.put 挂起时已到达的网络响应被丢弃、6s 后 503（R4）；?v= 200 响应写入规范缓存条目，强刷版本污染所有人（R4）。 |
| Q6 W560 不重排/暂停无敌/横跳刷 | **一半** | 实体按比例重排、暂停切换给无敌、2s 冷却都在（仓内断言+探针复核）。但重排只缩放距离不缩放时间：横→竖预警时间 1.14s→0.80s（R5）；外推到画外的实体重排后被下一个新生成实体超车（R5）；spawnT/itemT/coinT 不缩放，到达节奏仍乱。冷却只是把链式无敌降到每 2s 一次 0.3s（实证连切 4 次、每次隔 2s 都刷新），占空比 15%，可接受但别宣称根治。 |
| Q7 异常隔离漏点 | **一半** | start/continueEndless 有 finally scheduleLoop，updateHud 逐项守卫，loop 里 update/draw 分开 try。但 DOM 段顺序没排：syncToolButtons 抛错时 overlay 从未被 hidden，循环在结算页后面跑（R6）；update 抛错时 loopAcc 不扣减、无限膨胀（R7）。 |
| Q8 彩蛋 ellipse/save 泄漏 | **基本修好** | easter 每处 save 配 try/finally restore、ellipse 有 arc 回退，app 侧 save/restore+重置 shadowBlur。但 drawInner 自己的障碍投影 save 没有 finally：ctx.arc 抛错时连 draw 三次 save 深度 0→3（实证 J），泄漏换了个入口。 |
| Q9 finishLine 不通知彩蛋 | **一半** | runActive 已清：pendingFinish 按 ↑ seqBeganIdle=true，输完 Konami 走蓄力 rainbowPending=true。但 continueEndless 不消费蓄力——无尽段光环不生效，要等下局 start 才亮（R8）；完赛横幅/粒子仍冻结在 overlay 后（实证 banner+190 粒子连 draw 两次纹丝不动）。 |
| Q10 records clamp 口径 | **基本修好** | 实证同一损坏存档 records 显示 best=4219、points=999999、bestEndless=4219 显示「—」、runs=77 已展示、totalLv=23，与 app 同口径。但速度减耗文案还停在旧数值：records 写 -4%/级上限 -20%，app 已是 -3%/级上限 -24%（R9）。 |
| Q11 测试假绿 | **主干修好，harness 仍有假绿面** | 变异实证：删 pendingFinish keydown 守卫 state.js 立刻变红，静态 endless-btn 是生产路径，未开局空格真开局。残留：getElementById 自动造元素（id 拼错照样绿）、requestAnimationFrame 恒返回 1（双循环变异照样绿）、ctx Proxy 万能方法、SW/records 零仓内覆盖（R10）。 |
| Q12 dt clamp 刷速通/跳高随帧率 | **基本修好** | 实证：100ms 帧 runTime 涨 0.100s；跳高顶点 30/60/120/240fps 均为 157.7px（10fps 采样 156.0 是帧末采样误差，步进序列一致）。残留：单帧 cap 0.25s，<4fps 设备仍慢动作、finishTime 仍可刷（500ms 帧只涨 0.25s，实证 D2）；update 每步都跑 updateHud，低耐力时 boxShadow 样式写 120 次/秒（R11）。 |
| Q13 W560 死约定/backing 无上限 | **基本修好** | style.css 真用 `aspect-ratio: var(--game-w)/var(--game-h)`，fitCanvas backing 封顶 1920 宽（仓内断言）。残留：portrait-narrow class 在 CSS 里仍无任何规则（死 class，三处 toggle 白忙）；CSS 默认 --game-w:900，竖屏首帧先按 900 比例布局、app.js 执行后才切 560，有一帧布局跳变。 |

小结：真修好 3 条（Q3、Q11 主干、Q1/Q12 happy path 可算）、基本修好 5 条（Q2/Q5/Q8/Q10/Q13）、一半 4 条（Q4/Q6/Q7/Q9）。没有 P1，但 R1/R3/R7 都是「修法本身造的新坑」，且仓内测试测不到。

---

## 二、新问题（按严重度）

### R1. [P2] 分段落账任一段成就落盘失败，该段 totals 整段蒸发且永不补记
- 位置：achievements.js checkAchievements（load→改 totals→persist，失败整份丢弃）、app.js:465/512-519 两段结算。
- 实证一：成就档只在冲线段 quota、无尽段恢复——终局 totals={runs:0,totalDist:1883,totalCoins:35,bestDist:6102}，4219 段的 runs/totalDist/totalCoins 永久消失，no-hit-finish 等快照成就也只剩 endless-6000 解锁。notice 说「再次达成条件时重新判定」，但 totals 不是成就、没有「再次达成」这回事，累计进度静默少一整局。
- 实证二：成就档只在无尽段 quota——totals 停在 {runs:1,totalDist:4219}，无尽段 1883m/35 币蒸发，下一局正常结算也不会补。
- 改法：把未落盘的 totals 增量暂存到主存档（如 pendingTotalsDelta），下次任一结算成功时先补记；或两段结算共用一份「本局 totals 快照」在终局一次性写入、冲线段只判成就。至少 notice 要如实说累计可能少记。

### R2. [P2] persist 文案取错时机 + 升级失败警告看不见 + start 落盘静默失败
- 位置：app.js:464-476 finishLine、1157 升级购买、355 start。
- 实证一：主存档第一次 persist 成功、成就奖励那次失败——overlay 同屏写「现有 611 分，已落账」和「成就奖励 +330 分，存档失败，别刷新」，storage 里只有 281 分。「已落账」指的是 4219 段，但玩家读到的是总数已落账。
- 实证二：第一次失败、奖励那次成功——overlay 写「存档失败，别刷新」，但 storage 里 611 分全在（含奖励）。假警报，且 finishSettlement.persisted=false 会带到终局文案继续撒谎（「冲线时存档失败」）。
- 实证三：升级购买 quota 时 flashText 确实置了警告，但 fillText 调用增量 0——非 running 没有循环重绘，flashT 也不衰减，玩家看不到任何提示，刷新后升级和扣分一起回滚。start() 的 `save.runs++; persist();` 失败则连 flash 都没有。
- 改法：finishLine 在 settleAchievements 之后再 persist 一次并以最后一次结果写文案（或文案只报 4219 段金额）；升级失败用 DOM 提示（showDomHint/announce）或补一次 draw()；start 落盘失败至少 flash+draw。

### R3. [P2] SW 同代际窗口被后台更新拆穿：二次导航新 HTML + 旧 JS；部分预缓存/跨 client 同样混搭
- 位置：sw.js:98 preferCacheUntil 全局单变量、162-166 窗口内缓存优先、200 waitUntil 后台更新。
- 实证一：慢导航给旧 index（窗口开启）→ 后台 fetch 完成把 index 缓存更新为新版 → 15s 内二次慢导航给**新 index**，紧接着 app.js 窗口内缓存优先给**旧 app**。正是 Q4 要防的混搭，由修法自己的后台更新制造。发版后弱网连刷两次最容易命中。
- 实证二：预缓存缺 app.js（install 逐个 catch 允许缺失）时，旧 index + 网络新 app，窗口救不了缺失文件。
- 实证三：窗口是全局变量不分 client：一个标签页慢导航开窗，另一个标签页（或 records 页）随后 15s 内的子资源被强制旧缓存，哪怕它的 HTML 是网络新版。
- 改法：后台更新在窗口期内不要写 index 缓存（或整代际一起换：窗口内导航的后台响应只更新、不许被下一次导航当新代际 HTML 用）；窗口按 clientId 分开记（event.clientId / resultingClientId）；缺失文件在窗口内宁可 503 也别拿新版混搭，或 install 时核心文件缺失就整装失败重试。

### R4. [P3] SW cache.put 挂起丢弃已到达的网络响应；?v= 强刷污染规范缓存
- 位置：sw.js:77-86 putIfOk 无超时、187 network 链 await putIfOk、137 已知路径剥 query 写缓存。
- 实证一：fetch 立刻 200、cache.put 挂起、无缓存——respondWith 6002ms 后给 503，网络响应明明 0ms 就到了。Q5 给 match 加了超时，put 没跟上，Cache Storage 卡死时从「白屏」变成「有网也 503」。
- 实证二：`app.js?v=999` 200 后规范缓存条目被写成 V999 版本——之后所有正常请求的缓存兜底都拿这个强刷版本。发版测试用 ?v= 验新版，会把未发布版本塞进自己的离线缓存。
- 改法：putIfOk 竞速超时（如 1s）后先给响应、写入转 waitUntil 后台；forceFresh 响应不写规范条目，或写带 query 的独立条目。

### R5. [P3] W560 重排只缩放距离不缩放时间：预警缩水、外推实体被超车、生成计时不缩放
- 位置：app.js:38-53 applyViewportWidth。
- 实证一：横屏障碍 x=950（距玩家 820px、720 速预警 1.14s）切竖屏 → x=610，距玩家 510px、640 封顶速预警 0.80s，缩水 30%。注释说「到达节奏同比缩放」，但速度没同比（720→640 不是 ×560/900）。
- 实证二：竖屏爆发外推障碍 x=1040 切横屏 → x=1641，而 spawnT 原样保留（实证 0.5 不变），下一个障碍在 x≈950 生成、远在它前面到达——两个障碍的到达间隔被压缩到 minGap 以下，顺序还反了。items/coinList 同理。
- 改法：重排时 spawnT/itemT/coinT 按预警时间差补偿（或切换后给 spawnT 加 (新预警-旧预警) 的下限）；外推实体 x 封顶到新 W+外推上限；或重排比例按速度比而非逻辑宽比。

### R6. [P3] start/continueEndless 异常隔离顺序错误：overlay 没藏住循环先跑
- 位置：app.js:359-367 start（syncToolButtons 在 overlay.hidden 之前）、398-406 continueEndless（overlay.hidden 第一行、抛错即跳过其余）。
- 实证一：#pause-btn textContent setter 抛错时 start() 后 running=true、rafId 已排，但 overlay 元素从未被触碰——结算页盖着游戏跑，玩家按空格只会 jump。
- 实证二：overlay.hidden setter 抛错时 continueEndless 后 running/endless=true、循环已启，overlay 仍可见盖住无尽段。
- 改法：overlay.hidden=true 提到 DOM 段最前面且单独 try；syncToolButtons/renderUpgrades 各自 try，别让一个按钮的 DOM 故障拖住整段。

### R7. [P2] 固定步长累加器异常路径：update 抛错 loopAcc 不扣减、无限膨胀，恢复时一帧追赶上千步
- 位置：app.js:721-730 loop，`update(STEP); loopAcc -= STEP;` 抛错时扣减不执行，catch 在 while 外。
- 实证：障碍 x getter 抛错，10 帧（16.7ms 间隔）后 runTime 只涨 0.083s（每帧只执行一个部分步进就抛），loopAcc 膨胀到 0.167 且每帧 +0.0083 无上限。抛错条件一旦消失，下一帧 while 要连跑 loopAcc/STEP 步——卡 10 秒就是上千步一帧跑完，耐力/距离瞬间结算，等于当场暴毙或冲线。draw 每帧照常（fillText 增量正常），所以表面「画面在动」掩盖了时间账烂掉。
- 改法：扣减放 update 之前（先扣后跑）或 catch 里 loopAcc=0；单帧步数封顶（如 ≤30 步，超出丢弃，与 0.25 cap 同口径）。

### R8. [P3] pendingFinish 蓄力 Konami 进无尽不生效；完赛横幅仍冻结
- 位置：app.js:397 continueEndless 只发 onPause(false)/onResume，不消费 rainbowPending；easter.js onStart 才把蓄力转 rainbowT。
- 实证：pendingFinish 输完 Konami → rainbowPending=true；点继续无尽 → rainbowT 仍 0、pending 仍 true；无尽死亡再开新局 → rainbowT=30。蓄力没丢，但玩家在完赛页输的 Konami 要等下一局，flash 文案「下一局开局就生效」与「继续无尽」这个选项对不上。完赛横幅/粒子在 pendingFinish 期间冻结（banner+粒子连 draw 两次不变），overlay 后永远看不到烟花，进无尽才续播、重开直接清掉——M10/Q9 的这一半三轮没动。
- 改法：continueEndless 通知彩蛋消费蓄力（新增 onResume 时若 rainbowPending 则 rainbowT=30 并清 pending）；finishLine 后给 banner/particles 一个独立的衰减路径，或明确清掉别冻结。

### R9. [P3] records 速度减耗文案停在旧数值，与 app 不一致
- 位置：records.html:224 写「减耗 -min(20,lv*4)%（上限 -20%）」，app.js 已是 -3%/级、上限 -24%（Lv.8）。
- 实证：records 脚本真跑，速度 Lv.8 卡片显示「减耗 -20%（上限 -20%）」，游戏内同等级显示减耗已满 -24%。Q10 修了 clamp 口径，数值文案又漂移了——两页各维护一份升级数值迟早再漂。
- 改法：records 改 -min(24,lv*3)%；长远把升级数值抽一份两页共用（或至少注释互相指向并加仓内断言比对两处数字）。

### R10. [P2] 测试 harness 残留假绿面：自动造元素、raf 恒 1、SW/records 零覆盖
- 位置：test/state.js:29 requestAnimationFrame 恒返回 1、34-38 getElementById 自动造元素、ctx Proxy 万能方法。
- 变异实证：删 scheduleLoop 的 rafId 守卫（双循环 bug 原样复活）state.js 照样绿——「exactly one raf scheduled」断言测的是 stub 返回值不是循环数。`hud-best` 拼错成 `hud-bestz` 照样绿——harness 给不存在的 id 现造元素，index.html 缺 id/拼错 id 测不出来。ctx Proxy 让任何 ctx 方法都存在，老浏览器缺 roundRect/ellipse 的路径只能靠手删。SW 与 records 仍零仓内覆盖，R3/R4/R9 全是仓外探针抓的；soak 完赛 0/12 且无距离下限断言（四轮未动）。
- 改法：raf stub 记录回调队列并可手动 pump、断言队列长度；getElementById 按 index.html 真实 id 集合建元素、未知 id 返回 null；把本轮 SW/records/totals-failure 探针搬进仓（sw.js 用 mock caches/fetch 真跑 handler 并不难，本轮探针就是现成骨架）。

### R11. [P3] updateHud 每步进都跑：低耐力样式写 120 次/秒，固定步长把 DOM 成本翻倍
- 位置：app.js:892 update 末尾 updateHud、updateStaminaHud 低耐力分支每步写 boxShadow。
- 实证：60fps 一帧（2 步）boxShadow 写入 2 次；低耐力整段就是 120 次/秒样式写 + buffText 字符串拼装 120 次/秒。setText 有缓存挡住 textContent，但 boxShadow 分支没缓存。低端机上固定步长本就步数翻倍，DOM 再翻倍不划算。
- 改法：updateHud 移到 loop 里 draw 前每帧一次；boxShadow 按帧或按 glow 量化值缓存。

### R12. [P3] 无尽段 bestCombo 不进 totals；终局双「成就解锁」行
- 位置：app.js:512-519 delta 补判传 bestCombo:0；achievements.js delta 模式 t.bestCombo 只跟 s.bestCombo 取 max。
- 实证：冲线快照 bestCombo=3、无尽段打到 x9，totals.bestCombo 仍是 3——bestDist/bestCoins 都用全程值更新了，唯独 bestCombo 漏了（delta 入参没带全程 bestCombo）。终局 overlay 两行「🏆 成就解锁：」分开列 4219 段与无尽段（实证 A），玩家要自己拼。
- 改法：delta 入参加 runBestCombo（全程值）只更新 totals.bestCombo 不判单局成就，与 runCoins 同口径；achText 拼接时合并解锁行或加「无尽段」前缀区分。

---

## 一句话总结

Q1/Q11/Q12 主干真修好了且变异测试能抓人，但分段落账的 totals 在任一段落盘失败时整段蒸发（R1）、SW 同代际被自己的后台更新在二次导航拆穿（R3）、固定步长累加器异常时无限膨胀（R7），且 SW/records/totals 失败路径仍零仓内覆盖（R10）——先把探针搬进仓，再修 R1/R3/R7，否则第六轮还是靠仓外探针抓仓内测不到的路径。
