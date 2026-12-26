# 圣诞马拉松评审 Round 3 — 代码质量 / 回归 / 无尽模式状态机

评审对象：HEAD `ea7a830`（loop round2：复查回归修复 + 经济重构）。先读 `review-round2-code.md` N1–N15 与 `git show HEAD` diff，再通读现行 app/achievements/easter/music/theme/sw/index/records/style 与 test/。只评审、不改代码。

实跑（亲自跑，探针未入仓）：

- `node --check` 全部 JS 全过；`node test/smoke.js` SMOKE OK（dist=563）；`node test/state.js` STATE OK；`node test/soak.js` 12 局 1259–3962m、完赛 0/12，exit 0；`node test/balance-sim.js 50` 能跑完（无断言）。
- 自写四支探针（/tmp/probe-r3-code.js、probe-r3-clean.js、probe-r3-sw.js、probe-r3-records.js）：**忠实 DOM**（getElementById 对未注册 id 返回 null、index.html 无 continue-btn，动态建按钮走真路径）、成就双向落盘失败注入、SW mock caches/fetch 真跑 handler（含挂起网络）、easter isRunning/暂停序列、duck 多源 + 定时器、异常隔离（真删 ctx.ellipse）、共享 AudioContext 关闭后行为、records 损坏存档、不同 dt 跳高、backing 尺寸。标「实证」的都是探针输出。

总评：N1–N15 里真修好的变多了，经济/无尽的 happy path 也确实通。但无尽模式把「完赛」做成了一个**未落账的中间态**，而这个中间态既不持久化、又能被空格一脚踹进重开——这是本轮最贵的洞。成就原子性修了双发、没修「文案撒谎 + 反向丢分」；SW 网络优先修了混搭、引入了「网络挂起 = 有缓存也白屏」。测试变厚了，但 harness 的自动造元素恰好把动态按钮这条新路径测成了空气。

---

## 一、第二轮 N1–N15 逐条复查

| # | 判决 | 证据 |
|---|------|------|
| N1 静音按钮反转 | **修好** | 实证：存档 muted=1 加载，按钮「🔇 音效关」+ aria「音效关，点击取消静音」；点一下变「🔊 音效开」、存 "0"。syncToolButtons 初始化/切换统一刷，CSS 图标改 aria-label 属性选择器（style.css:286-289），暂停同理。 |
| N2 成就积分非原子 | **一半** | 双发堵住了：实证成就档 setItem 抛 quota 时 pointsTotal=0、只发里程分 34。但 overlay 照样写「🏆 成就解锁：…」且不提奖励没发（app.js 不看 newly.persisted）；unlockCallbacks 在 persisted=false 时照常触发（实证 3 个成就 3 次回调），下局重新解锁再庆祝一遍。反向没修：主存档 persist 失败、成就档成功时，内存 points=104/best=1200、落盘为 undefined——刷新后分和最佳全丢、成就却已记账，永不补发。见 M3。 |
| N3 异常隔离半套 | **一半** | eggs 初始化包 try 回退 null、全部调用走 egg() 守卫、checkAchievements/renderAchievements 包 try、theme 三件套逐个判存——这几处真修了。但 finalizeRun 里 renderUpgrades()（app.js:350）和 overlay 一串裸 `$()` 不在 try 里：实证删掉 #points 后 gameOver() 抛 TypeError、overlay 保持 hidden、running=false，结算页又没了。draw 只守 theme：实证真删 ctx.ellipse 后 draw 每帧抛、loop 的 finally 保住循环、dist 继续涨——画面全盲、游戏盲跑，和二轮一模一样。见 M6。 |
| N4 彩蛋门控靠心跳 | **基本修好** | app 传了 isRunning、togglePause 转发 onPause（清序列）。实证：预输入 aris 后暂停补 u，stamina 不变；暂停中预打 aris、恢复后按 u 也不发（onPause(false) 清缓冲）；正常跑动 arisu +5。残留是键盘序列与 app 按键的冲突：Konami 第一个 ↑ 在未开局/完赛结算页直接 start()，rainbowPending 蓄力路径键盘根本走不到。见 M10。 |
| N5 duckHeld 单布尔 | **一半，修出卡死** | 分源计数实证有效：keyboard+button 按住、松 button，duckHeld 仍 true。但 swipe 与键盘 click-duck 共用同一个 duckTimer 且互相 clearTimeout：实证 click-duck（button 源 + 500ms 释放定时器）后下滑，900ms 后 sources 仍 `{button:true, swipe:false}`、duckHeld=true——没人按着却一直蹲，耐力 ×1.4 烧到暂停/切后台才清。见 M4。 |
| N6 pointerdown 竞态 | **基本修好** | 右键/第二指/月亮不跳、下滑返还跳跃，state.js 有真 handler 断言。但跳跃缓冲没被返还逻辑覆盖：实证二段跳用完先按跳（jumpBufferT=0.12）、再下滑躲避，buffer 仍 0.12 且 duckHeld=true——落地照样自动起跳，躲避手势被自己之前的缓冲背刺。见 M12。完赛结算页 jump-btn 变重开键，见 M2。 |
| N7 无敌帧过大 | **一半** | 0.9s→0.7s，爆发/轮滑击碎优先于无敌帧且照常发奖（state.js 有断言）。但 0.7s 在爆发速度 1116px/s 下仍覆盖约 781px，障碍最小到达间隔 0.62s——真撞后下一只仍大概率被穿过；且无敌穿过仍标 o.hit、不计连击（app.js 障碍判定分支），惩罚奖励一起没的语义没变。 |
| N8 全屏提示/方向锁 | **基本修好** | showDomHint 走常驻 DOM（.rotate-hint）+ aria announce，未开局也看得见；fullscreenchange 监听做 unlock + fitCanvas + draw。残留小：提示定时恢复时若 running 直接 hidden，文案恢复与显隐两条路径靠时序对齐；竖屏全屏网格仍未见真机验证记录。 |
| N9 SW 残留 | **一半，换了个病** | 网络优先统一代际、5xx 回退缓存、query 剥离、未知路径离线给 503——实证全对。但 fetch 无超时：实证网络挂起（fetch 永不 resolve）时导航/app.js 全部卡死，明明缓存里有 index。404 不回退（实证导航 404 直接给用户，缓存里有好版本也不用）。非导航未知 GET 一律入缓存且剥 query：实证 data.json?id=1 在线被存、离线请求 id=1 返回的是 id=2 的缓存体。见 M5。 |
| N10 无固定步长 | **没修** | 实证同跳顶点 dt=1/30→146.7px、1/60→154.0、1/120→157.7，与二轮数字一字不差。低帧率玩家跳得矮、<20fps 慢动作，碰撞不隧穿仍靠 dt clamp 的数值巧合。 |
| N11 性能 | **基本没修** | 实证 cssW=2560/DPR2 backing 仍 5120×2048（scale 只封 DPR 不封总量）。HUD 有进步（setText 缓存后 getElementById 只在值变化时查），但低耐力 boxShadow 每帧写、每帧渐变/emoji/雪花全在；renderUpgrades 仍直写 hud-best 绕过 hudCache（双写不一致的潜伏条件还在，只是当前调用顺序凑巧对齐）。 |
| N12 无障碍 | **一半** | jump/duck 补了 click detail=0 键盘激活、空格不劫持按钮焦点、prio≥2 flash 进 aria-live 且节流——真进步。REDUCED_MOTION 仍只读一次无 change 监听，极光/彩虹 hue/雪花（12 颗）/驯鹿起伏在 reduced 下照常（app.js:4、easter.js draw 无 reduced 判断）。 |
| N13 测试含金量 | **一半** | state.js 长到 74 条断言、handler 可真触发，这是真的。但 harness getElementById 对任何 id 自动造元素（test/state.js:18），index.html 里根本不存在的 continue-btn 在测试里「存在」，动态建按钮的生产路径零覆盖；升级购买仍是手写算术假测试（state.js:56 注释自己承认「购买逻辑走同一路径模拟」）；smoke/soak 的 `overlay 显示 \|\| running` 近恒真断言原样保留；SW/records/落盘失败/pendingFinish 刷新零测试。见 M13。 |
| N14 records clamp | **一半** | 升级卡片 clamp 了（实证 up=99 显示 Lv.10/8/5、圆点封顶、已满级）。但 totalLv 用未 clamp 的原值（实证 99+99+99 显示总等级 297，卡片却说 10+8+5）、best/points 无上限（实证 best=99999、points=8888888 照单全收，主游戏 clamp 到 4219/999999）。bestEndless 和 runs 战绩页根本不读不显示——无尽模式跑出的纪录在战绩页不存在。见 M8。 |
| N15 start 重入/HUD | **修好（字面）** | start() 有 running 守卫、finalizeRun 结算前 updateHud，state.js 有断言。但守卫只挡 running：pendingFinish 时空格/↑/jump-btn 全部走 start() 静默落账重开，无尽选择被一脚踹掉。见 M2。 |

小结：真修好 3 条（N1/N15 及 N8 主路径）、基本修好 4 条（N4/N6/N8/N13 的一半）、一半 6 条（N2/N3/N5/N7/N9/N12/N14 里挑）、没修 2 条（N10/N11）。P1 原样残留没有了，但无尽模式新造了一个 P1（M1）和一个 P2（M2），且都在「完赛」这个玩家情绪最高点上。

---

## 二、新问题（按严重度）

### M1. [P1] pendingFinish 未落账中间态：完赛结算页刷新/关页，整局全丢
- 位置：app.js:297-317 finishLine（只置 pendingFinish=true、running=false，不 persist、不 checkAchievements）、323 finalizeRun（唯一落账点）、256（只有 start() 重开时才补落账）。
- 实证：干净状态冲线（coins 含 4219 宝箱），结算页 storage 里只有 `{"best":0,"points":0,"runs":1,...}`，成就档根本不存在。刷新、关标签页、手机切后台被系统回收、点页脚「我的战绩」再回来（非 bfcache 时）——4219 最佳、全部积分、全部成就、完赛用时，一起蒸发，只剩 runs+1 证明你跑过。继续无尽后刷新同理，且更亏：连 4219 那份也还没落账。
- 这不是边缘情况：完赛结算页正是玩家最可能截图、分享、切出去发群的时刻。share 按钮复制的成绩，存档里却不存在。
- 改法：finishLine 当场落账 4219 部分（best/points/achievements 先记），无尽增量结束时再补记差额（需防成就 totals 重复计数）；或把 pending 快照（dist/coins/hits/time/…）persist，加载时发现未落账快照自动 finalize。beforeunload 补落账只能当兜底，不能当主路径（移动端不可靠）。

### M2. [P2] 完赛结算页空格/↑/跳跃键 = 静默重开，无尽选择被误触吃掉
- 位置：app.js:127（keydown Space/ArrowUp：running?jump:start）、168（jump-btn pointerdown 同逻辑）、finishLine 把焦点放在 overlay-title（非按钮，空格不走原生激活）。
- 实证：pendingFinish 时按空格 → running=true、dist=0、pendingFinish=false，积分静默落账、新局已开，成就解锁文案永远没机会显示；点 jump-btn 同样。冲线瞬间玩家手还在空格/跳跃键上连按、或想按 ↑ 输 Konami（实证第一个 ↑ 就重开），无尽模式入口当场消失且无任何提示。
- 改法：pendingFinish 时 keydown/jump-btn 不许 start（只认 start-btn/continue-btn 显式点击），或至少给 1 秒防误触窗 + overlay 文案写明空格会重开。顺带：结算页（非完赛）空格重开是老行为可以留，完赛页有二选一就不能再一键定生死。

### M3. [P2] 成就原子性残留：落盘失败时文案撒谎、回调照庆祝、反向丢分
- 位置：achievements.js:168-170、app.js finalizeRun 成就段。
- 实证三连：① 成就档 quota 时 overlay 写「🏆 成就解锁：第一步、热身完毕、千米里程碑、毫发无伤。」但奖励 0 分且下局会重新「解锁」一遍——玩家看到解锁、没拿到分、下一局又解锁一次。② unlockCallbacks 在 persisted=false 时照常触发（API 契约说「本次解锁不算数」，回调却当算数）。③ 主存档 quota 时成就记账成功、积分/最佳落盘失败，刷新后成就在、分不在，永不补发；persist() 返回 void，finalizeRun 根本不知道自己没存上。
- 改法：app 看 newly.persisted 决定文案（失败写「成就记录失败，下局重新判定」或干脆不展示）；回调只在 persisted 时触发；persist() 返回布尔，失败时至少 flash 警告玩家别刷新。根治还是 M1 的同档同写。

### M4. [P2] duck 共用定时器互杀：click-duck 后下滑，蹲伏卡死
- 位置：app.js:157（pointermove swipe clearTimeout）、163（endPointer 设 swipe 释放定时器）、177（duck-btn click 设 button 释放定时器）——三个来源共用一个 duckTimer。
- 实证：键盘激活 duck-btn（button=true，500ms 后自动释放）→ 画布下滑（clearTimeout 把 button 的释放杀了，swipe=true）→ 抬指（400ms 后 swipe 释放）→ 900ms 后 sources=`{button:true}`、duckHeld=true，无人按住却一直蹲，耐力消耗 ×1.4、躲鸟姿态常驻，直到暂停/切后台/再按 duck-btn 才清。反向（swipe 释放待触发时 click-duck）同理卡 swipe 源。
- 改法：每来源一个定时器（duckTimers[source]），或释放时只清自己来源的。分源计数修了布尔 clobber，定时器没跟着分源，等于修了一半。

### M5. [P2] SW 网络优先无超时：弱网挂起时有缓存也白屏；404 不回退；未知 GET 污染缓存
- 位置：sw.js:99-116。
- 实证：fetch 永不 resolve 时导航与 app.js 全部挂死（探针 300ms 超时，缓存里明明有 index）——地铁/电梯/ captive portal 这种「连着但不动」的网络正是 PWA 最该救的场景，现在比 SWR 时代还差（旧版至少先给缓存）。服务器回 404 时直接把 404 给用户（5xx 才回退，404 不回退，部署路径写错一位就全员看 404 而不是缓存版）。非导航未知 GET 全入缓存且剥 query，离线时 id=1 拿到 id=2 的体——本游戏暂时没这种请求，但 SW 作用域内任何同源 GET 都中招。
- 改法：网络优先加超时竞速（如 2.5s 未回就给缓存、后台继续更新）；导航 4xx 也回退缓存（至少 index/records）；mayCache 收紧到 PRECACHE 清单内路径，query 只对已知静态资源剥。

### M6. [P2] 异常隔离仍漏两处：finalizeRun 裸 DOM、draw 非 theme 部分盲跑
- 位置：app.js:350 renderUpgrades() 在 try 外、finalizeRun/finishLine 一串裸 `$()`；draw() 只守 skyGradient/aurora。
- 实证：删 #points 后 gameOver 抛错、overlay 不显示、running=false——N3② 的「看不到结算」换个元素又回来了，只是这次要 index 改 id 才触发。真删 ctx.ellipse 后 draw 每帧抛 TypeError、loop 靠 finally 继续、dist 继续涨——老浏览器缺 ellipse/roundRect 以外任一 API 都是盲跑撞死。start() 里 finalizeRun(false) 抛错还会连带新局开不了。
- 改法：finalizeRun 的 DOM 段整体包 try、overlay 显示放 finally 等价位置；draw 整体包一层 try（单帧绘制失败跳过本帧并计数，连续失败降级），或启动时做 canvas API 能力探测。

### M7. [P2] 动态 continue 按钮：生产路径测试零覆盖、无 CSS、焦点序垫底
- 位置：app.js:272-283 continueBtn()；index.html 无此按钮；style.css 无 #continue-btn 任何规则。
- 实证（忠实 DOM）：页面加载后按钮不存在，第一次 start() 时被动态建出并 hidden，完赛时显示、真 click handler 能进无尽、双击无害——功能本身通。但 test/state.js 的 harness 自动造元素，`$("continue-btn")` 在测试里永远「存在」，createElement/appendChild/_endlessWired 这条生产路径从未被仓内测试执行过（state.js 只直调 continueEndless() 函数）。按钮只有内联 flex 样式：移动端 .overlay-actions 是 nowrap（style.css:368），start/share 有媒体查询 flex 规则、continue 没有，三按钮挤一行时它靠内联 min-width:0 硬撑，文案 nowrap 可能溢出/被压。DOM 序在 share 之后，键盘 Tab 顺序是「再跑一次→复制成绩→继续无尽」，主推动作垫底。
- 改法：按钮写进 index.html（hidden 初始）+ style.css 正式规则 + 合理 DOM 序，动态创建只留作兜底；测试 harness 改为只认 index.html 里真实存在的 id（见 M13）。

### M8. [P3] records clamp 半套 + 无尽纪录在战绩页不存在
- 位置：records.html:219-232、268-285。
- 实证：up 三项 99 时卡片显示 Lv.10/8/5 已满级，页眉总等级却显示 297（totalLv 用未 clamp 原值，分享文案也带 297）；best=99999/points=8888888 照单全收（主游戏 clamp 4219/999999），两页对同一存档继续各说各话。bestEndless/runs 战绩页不读：无尽跑到 5000 米，战绩页只字不提，完赛后「刷新纪录」的目标在战绩页不可见。
- 改法：records 与 app 共用 clamp 口径（best≤4219、points≤999999、totalLv 用 clamp 后等级）；战绩页加无尽最佳 + 总局数展示。

### M9. [P3] 无尽入口的账目观感：死在终点线也能刷 bestEndless、积分/升级在结算页是旧的
- 位置：app.js update 末尾（dist≥4219 先于 stamina≤0 判定）、finishLine（不 renderUpgrades）。
- 实证：stamina 已负（-0.188）冲线仍进 pendingFinish，点继续无尽后一帧死亡，dist=4221、bestEndless=4221 落账——耐力在终点线前就归零，却刷出无尽纪录。finishLine 不刷新升级面板：实证结算页 points 显示旧值、升级按钮保持局中 disabled，本局积分没落账所以也不能先买升级再进无尽（handler 其实已放行 running=false，只是按钮 disabled 挡着，状态不一致）。无尽不回耐力（实证 stamina=2.8 带入），低耐力完赛者的无尽模式只有几秒，overlay 文案却写「挑战更远」。
- 改法：冲线判定与耐力判定同帧时明确优先级并写进文案；finishLine 刷新 points 显示（哪怕只显示预计积分）；无尽入口给一点保底耐力或文案如实提示当前耐力。

### M10. [P3] 完赛庆祝冻结在 overlay 后；Konami 蓄力路径键盘走不到
- 位置：easter.js update/draw、app.js update 末尾顺序（egg update → draw → finishLine）、keydown ArrowUp=start。
- 实证：冲线帧 egg update 触发 4219 横幅 + 190 个粒子，随即 running=false、主循环停，横幅 t=0 冻结在 overlay 后面，玩家永远看不到完赛烟花（进无尽才继续播，重启直接清掉）——N18 的老问题在完赛这个最该庆祝的时刻原样复发。Konami 未开局蓄力（rainbowPending）靠键盘触发时第一个 ↑ 先 start() 开局，pending 恒 false，蓄力分支是死代码（只有没接线的 onInput 触屏入口能走到）。
- 改法：finishLine 后让 egg update/draw 在 overlay 后继续跑几秒（或把横幅/烟花画到 overlay 上层）；Konami 序列识别要么在 app keydown 里对序列键让行，要么删掉蓄力分支别留死代码误导集成方。

### M11. [P3] 共享 AudioContext：beep 缓存已关闭的 ctx，音乐恢复了音效永久哑火
- 位置：app.js:41 `audioCtx = audioCtx || ArisuMusic.getContext()`、music.js ensureContext（closed 时重建）。
- 实证（fake AudioContext）：start 后 beep 与音乐共用 1 个 ctx（这点修好了）；ctx.close() 后 stopMusic+startMusic，音乐重建第 2 个 ctx 恢复，app 的 audioCtx 仍指着已关闭的旧 ctx，beep 每次 createOscillator 抛错被 catch 吞掉——音效永久消失且无任何提示，刷新才好。浏览器回收/系统音频路由切换关 ctx 不是纯理论场景。
- 改法：beep 每次经 ArisuMusic.getContext() 取（或判 audioCtx.state==="closed" 就丢弃重取），别自己缓存一份。

### M12. [P3] 跳跃缓冲与下滑返还打架；swipe 慢手势仍先跳
- 位置：app.js:98 jumpBufferT、150-160 pointermove 返还逻辑（只在 activePointer.jumped 时清 buffer）。
- 实证：二段跳用完、落地前按跳进缓冲、随即下滑躲鸟：duckHeld=true 但 jumpBufferT 仍 0.12，落地瞬间自动起跳——玩家明明做了躲避手势却被弹起来撞鸟。另：下滑判定要求 300ms 内，慢下滑只返还不成立、跳跃照吃（代码如此，未实证时序）。
- 改法：swipe 判定成立时无条件 jumpBufferT=0（与 jumped 分支解耦）。

### M13. [P3] 测试对新功能的覆盖是「函数级」不是「路径级」
- 位置：test/state.js harness（自动造元素、createElement 返回 id="x"、appendChild 空函数、rAF stub 恒 1）、test/smoke.js/soak.js。
- 具体盲区：① 动态 continue 按钮的创建/接线/点击（M7）；② pendingFinish 的刷新丢账、空格误触重开、start-btn 补落账（state.js 只测 continueEndless 直调 + 死亡落账 happy path）；③ 成就落盘失败双向（M3）；④ SW 全部策略（M5，本轮靠仓外探针）；⑤ records clamp（M8）；⑥ duck 定时器互杀（M4）；⑦ 升级购买真实 click handler（仍手写算术，handler 本身从未被触发——而 fire() 工具明明已经有了）。soak 12 局完赛 0/12 且无距离下限断言，经济改坏了它也绿。
- 改法：harness 改忠实 DOM（id 只认 index.html、appendChild 真注册）；把本轮探针的 PF/SW/records/落盘失败用例搬进仓；soak 加种子 + 中位距离下限断言。

---

## 一句话总结

二轮的伤大体愈合，但无尽模式把完赛做成了未落账中间态：刷新全丢（M1）、空格误触重开（M2），两刀都砍在玩家最开心的一秒。先修 M1+M2（落账前移 + 结算页防误触），再补 M4/M5 这两个「修一半」的新坑，最后把 harness 改忠实——否则第四轮评审还是靠仓外探针抓仓内测试测不到的路径。
