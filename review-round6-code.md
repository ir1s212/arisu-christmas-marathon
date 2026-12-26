# 圣诞马拉松评审 Round 6 — 代码质量 / R1–R12 复查 / 视觉集成

评审对象：HEAD `4d6844a`（loop round5+画面重构）。先读 `review-round5-code.md` R1–R12 与 `git show HEAD`。
只评审、不改代码（本文件除外）。**注意**：评审期间工作区出现了他人未提交的改动
（effects/music/records/scenery/sprites/style.css 被改、另有 round6 gameplay/visual 报告），
不是我改的；为免污染结论，关键探针在 `git archive HEAD` 的干净副本上重跑过，
下文数字以 HEAD 为准。

实跑（亲自跑，探针未入仓）：

- `node --check` 全部 JS 全过；`node test/smoke.js` SMOKE OK；`node test/state.js` STATE OK；
  `node test/failure-paths.js` FAILURE-PATHS OK；`node test/soak.js` 12 局完赛 0/12；
  `node test/balance-sim.js`（默认 2000）exit 0。
- 自写探针（复用 state.js boot harness + failure-paths 的 SW harness）：
  分段双解锁行、sprites/scenery 部分抛错的回退与 ctx 状态、4219 号角与 beep 时序、
  suspended ctx 上 beep 排程、暂停态 visibilitychange 结算、start/continueEndless 非 DOM 段抛错、
  update 每帧抛错的僵尸局、pendingTotals 双 key quota 后刷新、fxAnimUntil 续播与 flash 冻结、
  drawPlayer/effects.update 入参、W560 雪球重排比例、SW 根路径预缓存/跨缓存影子/跨 client 冻结/窗口过期。
- 变异测试（/tmp 副本）：删 scheduleLoop 双循环守卫、`hud-best` 拼错、删完赛 fanfare、
  删里程碑 fanfare、删 fxAnimUntil 续播、旧回退绘制抛错、删 arpeggio、删 pendingTotals 独立 key 写入
  ——**八个变异全部照样绿**。标「实证」的都是探针输出。

总评：R1/R3/R4/R7 的主干确实修了，failure-paths 入仓也是真进步。但视觉集成是「接上了、没接完」：
回退只防整模块缺失、防不住部分抛错（双画+状态泄漏），sprites 的 reducedMotion 和 effects 的
自动质量档都是死接线，fanfare 顺序注释说不双响、代码偏要双响。加上暂停被切后台直接结算、
update 抛错变僵尸局、SW 根路径缓存白存——这一轮新坑的质量不输上一轮。仓内测试对视觉/fanfare/fx
的覆盖基本是摆设，八个变异全绿就是证据。

---

## 一、第五轮 R1–R12 逐条复查

| # | 判决 | 证据 |
|---|------|------|
| R1 totals 分段蒸发 | **主干修好，双 key 同挂仍蒸发** | pendingTotals 内存+独立 key+pendingAppliedId 幂等，failure-paths 三个分段场景全过，bestCombo 一并补。残留：主档与 pending key 同时 quota（存储真满时最常见）只剩内存份，notice 却写「累计已暂存，下次结算补记」——实证刷新后 4219 段 totals 整段消失、下一局只剩 500m。且 failure-paths 从不重载 vm，删掉 pending key 写入变异照样绿，跨刷新补记零仓内覆盖（S10）。 |
| R2 persist 文案/升级警告/start 静默 | **修好** | 最后一次 persist 定文案、升级失败 DOM+aria、start flash，仓内断言+探针复核。但成就档成功、主档失败时奖励分刷新即丢的老窗口还在（achievements 头注释自认），文案对了、账没对。 |
| R3 SW 同代际被后台更新拆穿 | **一半** | 二次慢导航、按 client 分窗、窗口内缺失 503 都修了且有仓内测试。但根路径预缓存条目永远读不到、caches.match 跨缓存影子、窗口 15s 过期后慢子资源照样混搭、跨 client 冻结写入、SW 更新换代窗口清零——同代际还是漏的，只是漏法换了（S8/S9）。 |
| R4 cache.put 挂起/?v= 污染 | **修好** | put 转 waitUntil 后台、?v= 不写规范条目，仓内有测试。残留小刺：putIfOk 的 event.waitUntil 没 try 包裹，浏览器若抛 InvalidStateError，serveNetworkResult 连带把已到达的响应一起抛掉；shouldWrite 检查与 cache.put 之间不是原子的，窗口在 put 在途时开启仍能把新版写进缓存。 |
| R5 W560 重排只缩放距离 | **基本修好** | 按迎面速度比缩放距离、spawnT/itemT/coinT 旅行时间补偿都在。残留：雪球 lastSpawnTravel 按 vNew/vOld 缩放、实体本身按 (v+roll) 比缩放，实证 900→560 roll=170 时实体距离比 0.910、lastSpawnTravel 比 0.889，spawnInterval 据此把下一个障碍提前约 20ms 生成——小，但「到达节奏守恒」的注释不成立。爆发/轮滑在切换后立刻到期时到达时刻同样不守恒（按切换瞬间倍率算的）。 |
| R6 start/continueEndless DOM 顺序 | **一半** | overlay.hidden 提到最前、DOM 段逐项 try 都对。但 DOM 段之外的 setRunningLock/flash/announce 没隔离，抛错照样让 scheduleLoop 永不到达（S6 实证 running=true、rafId=0 的死局）。 |
| R7 loopAcc 异常膨胀 | **累加器修好，僵尸局留下** | 先扣后跑+封顶+catch 清零，仓内有断言。但 update 每帧在同一处抛错时，每帧仍推进一个子步进的 dist/stamina/runTime，冲线/死亡判定在抛错点之后永远到不了——实证 120 帧后 dist=4269、stamina=-3.94、running 仍 true（S7）。 |
| R8 Konami 蓄力进无尽/横幅冻结 | **蓄力修好，冻结没修** | onResume 消费 rainbowPending。但完赛横幅/彩蛋粒子/flash 在 fxAnimUntil 续播期间仍冻结（egg update 与 flashT 衰减都不在续播路径里，实证 flashT 10 帧纹丝不动，S11）；进无尽 clearFlashState 把蓄力提示一并清掉，玩家不知道光环已生效。 |
| R9 records 速度文案漂移 | **修好，又漂了新地方** | records 已是 -3%/级上限 -24%。但 index 信息带成就计数数的是 unlocked 原始键数，旧 id/垃圾键全算（S12），两页口径第三次漂移。 |
| R10 测试假绿面 | **一半** | failure-paths 把 SW/records/totals 失败路径搬进仓是真进步。但 harness 三件套（raf 恒 1、getElementById 自动造元素、ctx Proxy 万能）原样保留，视觉/fanfare/fx 覆盖是新摆设：八个变异全绿（S15）。 |
| R11 updateHud 每步进写 DOM | **修好** | HUD 每帧一次、boxShadow 量化缓存，仓内有断言。代价转移到了 draw：HEAD 典型帧约 6207 次 ctx 调用、31 个渐变/帧，自动降档接线是死的（S3）。 |
| R12 bestCombo 不进 totals/双解锁行 | **一半** | bestCombo 全程值进 totals 修了。双「🏆 成就解锁：」行原样保留，实证冲线段+无尽段各一行，玩家自己拼（S14）。 |

小结：真修好 4 条（R2/R4/R9/R11）、基本修好 2 条（R1/R5）、一半 6 条（R3/R6/R7/R8/R10/R12）。
没有一条是假修，但一半的条目都留了同类尾巴，且视觉集成新开了整整一排坑。

---

## 二、视觉集成专项（模块回退 / fxAnimUntil / fanfare 顺序 / 测试覆盖）

- **模块回退**：整模块缺失（404/未加载）回退成立，per-function typeof 守卫也对。
  部分抛错不成立：回退按「类」整类重画，已画的部分不擦——双画；catch 只重置 globalAlpha，
  composite/shadowBlur/transform/clip 泄漏进后续整帧（S1）。music 版本混搭更脆：
  `ArisuMusic.isMuted()` 在 app.js:127 无守卫调用，旧 music 缺这个方法整页陪葬（S13）。
- **fxAnimUntil**：里程碑武装、loop 续播的主干对。但只有里程碑武装（普通死亡粒子照冻）、
  续播只推进 effects 不推进 flash/横幅/彩蛋粒子、effects 缺失时照样空转重绘 2.6 秒（S11）。
  删掉续播逻辑变异照样绿，仓内只断言了 fxAnimUntil 被武装、没断言 loop 真续播。
- **fanfare 顺序**：finishLine 先 stopMusic 再 fanfare("finish") 是对的；
  但 4219 宝箱在 update 里先 beep(784)+140ms 后 beep(1047)，注释写「这里不双响」，
  实证 beep 与大号角同帧起、第二声 beep 正压在号角第三音上（S4）。
  fanfare/arpeggio 本身挡了 suspended ctx，app 的 beep 回退没挡，延迟补响换了个入口（S4）。
- **测试覆盖**：state.js 视觉段只断言模块存在、draw 不抛（draw 本就吞一切异常）、
  fxAnimUntil 武装；注释声称的 fanfare/arpeggio 路径一个 spy 都没有。
  删 fanfare/删 arpeggio/删 fx 续播/回退绘制抛错，四个变异全绿（S15）。

---

## 三、新问题（按严重度）

### S1. [P2] 视觉回退只防整模块缺失：部分抛错双画 + ctx 状态泄漏整帧
- 位置：app.js drawInner 各回退段（1091–1290）。
- 实证一：sprites.drawCoin 第 2 枚抛错 → 第 1 枚已矢量画出，回退把 3 枚全用 emoji 重画，
  第 1 枚双画。items/obstacles/player 同理（player 部分绘制后 emoji 跑者叠上去，实证）。
- 实证二：scenery drawBackground 设了 globalCompositeOperation="lighter"、shadowBlur=99 后抛错，
  且 drawGround 也抛错时，旧月亮/小树/实体全在 lighter+shadowBlur=99 下画（实证 fillText 时状态原样）。
  catch 只重置 globalAlpha=1；save/restore 配对、transform、clip、composite、shadow 全没兜底。
  draw() 外层 catch 只 restore 一次，模块内部 save 了几次根本不知道。
- 改法：每类回退前先 save/restore 隔离（模块调用包一层 ctx.save()…finally restore，
  并显式重置 composite/shadowBlur/alpha/textAlign）；或按实体逐个 try、失败只回退该实体。
  现在的「按类回退」在部分失败时是最差选择：既双画又泄漏。

### S2. [P2] sprites 的 reducedMotion 是死接线；三模块减动效口径不一致
- 位置：sprites.js:43 setReducedMotion / drawPlayer opts.reducedMotion；app.js 全文零调用、零传参（实证 drawPlayer opts 无 reducedMotion 字段）。
- scenery 自己听 matchMedia+change（好），effects 靠 app 每帧传 REDUCED_MOTION（加载时快照，
  系统中途切换不生效），sprites 谁都不听：减动效用户护盾虚线环照转、连击星芒照绕、翅膀照扇、
  无敌照闪烁（sprites 内部有 reduced 分支，永远走不到）。
- 改法：app 初始化调 ArisuSprites.setReducedMotion(REDUCED_MOTION) 并监听 matchMedia change 同步三处；
  或 drawPlayer/drawObstacle/drawItem/drawCoin 逐调用传 opts。模块把接口都写好了，集成方没接。

### S3. [P2] effects 自动质量档从未被喂帧时；HEAD 典型帧 6207 次 ctx 调用无降级
- 位置：effects.js:223 opts.frameMs 才 feedFrameMs；app.js:853 ArisuEffects.update 入参无 frameMs（实证）。
- 量测（HEAD 干净副本，计数 ctx，极光段+7 金币+道具+2 障碍+全 buff 玩家）：6207 次 ctx 方法调用/帧、
  31 个渐变/帧。effects 的 EMA 降档、雪花减量、速度线关停全是摆设，quality 永远停在 2；
  scenery/sprites 连 quality 入参都没有。低端机掉帧时画质一步不退，固定步长还把物理步数顶满。
- 改法：loop 把 frameDt*1000 作为 frameMs 喂进去（一行）；scenery/sprites 至少给一个 quality 开关
  （星星/雪粒/极光垂帘先砍）。别再写「自动降档」注释骗自己。

### S4. [P2] fanfare 顺序：4219 宝箱 beep 与大号角双响；beep 回退在 suspended ctx 上延迟补响
- 位置：app.js:913 宝箱音效、finishLine 的 stopMusic→fanfare、beep()。
- 实证：冲线帧时序 beep:784 → fanfare:finish，140ms 后 beep:1047 压在号角上。
  注释「4219 的号角交给 finishLine，这里不双响」与代码 `c.m>=4219 || !musicFanfare()` 直接矛盾：
  4219 时短路不调 fanfare、但照样 beep。beep 还直连 ctx.destination，不进 master、不被 duck、不经压缩。
- 实证二：fanfare/arpeggio 在 ctx 非 running 时正确返回 false，app 回退 beep 却把振荡器排在
  suspended ctx 的冻结 currentTime 上——ctx 一恢复，过时的一声补响。music 侧刚修好的
  「不在冻结时钟上排音」，app 侧 beep 原样复刻了这个 bug。
- 改法：4219 宝箱不 beep（或 fanfare 成功时取消已排的 setTimeout beep）；beep 入口查
  audioCtx.state!=="running" 直接放弃（与 fanfare 同口径）。

### S5. [P2] 暂停态切后台被直接结算：暂停不保命
- 位置：app.js:1420 settleOnHide 只查 running 与 dist>100，不查 paused。
- 实证：start 后 dist=500、togglePause 暂停、visibilitychange hidden →
  running=false、finalized=true、积分已落账。玩家暂停去回个消息，回来本局没了。
  V10「局中关页面落账」的本意是防蒸发，不是惩罚暂停；短局（≤100m）反而只暂停不结算，
  长局暂停更该保。pagehide 同理。
- 改法：settleOnHide 加 `!paused` 条件（暂停中切后台维持暂停）；真关页面时 pagehide
  是否结算暂停局可以再议，但 visibilitychange 不许动暂停局。

### S6. [P2] start/continueEndless 非 DOM 段抛错：running=true、rafId=0 的死局
- 位置：app.js:436/477 setRunningLock 在 tryDom 段之前且自身第三行
  `toggleClass($("game-shell"),…)` 不在 try 里；continueEndless:488 flash→announce 不在 try 里。
- 实证一：getElementById("game-shell") 抛错时 start() 抛出，running=true、rafId=0，循环永不启动，
  overlay 还盖着。实证二：sr-status 抛错时 continueEndless 抛出，pendingFinish 已消费、
  endless=true、rafId=0——无尽选择被吃掉、游戏不动，只能刷新。
- R6 修了 DOM 段顺序，却把 scheduleLoop 仍放在所有可抛代码之后。改法：scheduleLoop 放 finally，
  或 setRunningLock/flash 各自 try。异常隔离要隔离到「循环必达」为止，不是到 DOM 段为止。

### S7. [P2] update 每帧抛错变僵尸局：越过冲线/死亡线也永不结算
- 位置：app.js loop catch 只清 loopAcc；update 的 dist/stamina 推进在障碍循环之前，
  finishLine/gameOver 判定在障碍循环之后。
- 实证：障碍 x getter 每帧抛错，120 帧后 dist=4269（已过 4219）、stamina=-3.94、
  running 仍 true、pendingFinish/finalized 皆 false。画面在动、时间在走、账永远不结，
  玩家只能刷新。R7 修了累加器膨胀，没修「同一抛错点每帧推进半步」。
- 改法：update 连续抛错计数，超阈值（如 30 帧）强制 finalizeRun 或停局报错；
  或把冲线/死亡判定提到障碍循环之前。单帧异常隔离不能变成无限半步推进。

### S8. [P2] SW 根路径预缓存白存；caches.match 跨缓存影子
- 位置：sw.js PRECACHE_URLS 含 "./" 与 "./index.html"，但 cacheKey 把根导航归一到 indexUrl.href（164），
  cachedFallback 只 match index（195）。
- 实证一：预缓存时 index.html 404、"./" 成功（根条目在缓存里），离线导航 "/" 仍 503——
  根条目存了个寂寞，install 逐个 catch 允许 index 缺失、运行时却不认根条目。
- 实证二：v9 与 v10 缓存并存（activate 删除未跑/失败）时离线导航拿到 v9 的 ANCIENT index，
  因为 caches.match 搜全部缓存、按创建序返回第一个命中，根本不认 CACHE_NAME。
  put 只写当前缓存、读却读所有缓存，读写不对称。
- 改法：cachedFallback 用 caches.open(CACHE_NAME).match；根导航 cacheKey 与预缓存对齐
  （或 fallback 时也 match 根 URL）。核心文件（index/app）预缓存失败应让 install 失败重试，
  而不是装一个离线必 503 的 SW。

### S9. [P3] SW 同代际窗口的三个漏法：过期、跨 client 冻结、换代清零
- 实证一（过期）：慢导航给旧 index 后等 16 秒（窗口 15s 过期）再请求 app.js，
  网络新版 app 配旧 index——慢 3G 下子资源排队超 15 秒并不稀奇，混搭原样复活。
- 实证二（跨 client 冻结）：client-1 慢导航开窗期间，client-2 正常拿到 NEW app.js
  但写入被 anyGenerationWindowActive 冻结，之后离线回退仍是 OLD——一个标签页的慢导航
  让另一个标签页的缓存更新静默丢失，且无任何日志。
- 代码级：新 SW 版本 skipWaiting+activate 删旧缓存时，旧页面子资源改由新 SW 从新缓存供，
  代际窗口在旧 SW 内存里随之清零——发版瞬间正在加载的页面正是混搭高发期，窗口保护恰好不在场。
- 改法：窗口按「页面加载完成」而非固定 15s 失效（或延长到子资源静默期）；冻结只冻 index 类
  导航条目、子资源写入按 client 隔离；activate 删旧缓存前等旧 client 关闭（或保留上一代缓存只读）。

### S10. [P2] pendingTotals 双 key 同挂时 notice 说谎；跨刷新补记零覆盖
- 位置：achievements.js:203 storePending、notice 文案；test/failure-paths.js totalsTests。
- 实证：主档与 pending key 同时 quota 时 notice 写「累计已暂存，下次结算补记」，
  刷新后 4219 段 totals 整段消失（下一局 totals 只有新局 500m）。存储真满时两个 key
  一起挂是常态不是边角，内存份救不了刷新，文案却承诺了补记。
- 覆盖：failure-paths 的 totals 场景全在同一 vm 内（内存份一直在），从不模拟刷新；
  删掉 pending key 写入的变异照样 FAILURE-PATHS OK。R1 的核心卖点「跨刷新不蒸发」没人测。
- 改法：storePending 返回是否真落盘，notice 据此分两种说法（真暂存/仅本会话暂存、别刷新）；
  failure-paths 加「失败→新 vm 同 storage→补记」场景。

### S11. [P3] fxAnimUntil 续播半成品：普通死亡粒子照冻、续播中 flash/横幅冻结、缺模块空转
- 实证一：无里程碑的普通死亡 fxAnimUntil 未武装，loop 立停，拾取粒子/雪花冻在结算页后；
  里程碑后死亡则续播——同样是结算页，待遇看死前 2.6 秒内有没有过宝箱。
- 实证二：续播 10 帧 flashT 1.6 纹丝不动（flash 衰减在 update 里，续播不跑 update）；
  easter 横幅/粒子同理冻结，R8 的横幅冻结只是从「overlay 后冻」变成「续播着冻」。
- 实证三：ArisuEffects 缺失时 fxAnimUntil 照样武装，loop 对着静态场景全量重绘 2.6 秒
  （压在 overlay 的 backdrop blur 下），纯耗电。
- 改法：死亡/完赛统一武装续播（或统一不武装）；续播路径推进 flashT 与 egg update 的
  纯视觉部分；fxBurst 无模块时不武装 fxAnimUntil。

### S12. [P3] index 信息带成就计数数原始键；null 存档每 4 秒抛一次
- 位置：index.html:159 `Object.keys(ach.unlocked).length`、信息带 render。
- 实证：unlocked 含 coins-250/drinks-10/garbage/first-run/coins-200 时信息带显示 5，
  真实当前成就只有 2 个。achievements.js 辛辛苦苦做的白名单+迁移，信息带绕开全不用，
  旧玩家进度虚高、与成就墙对不上。bestEndless 还没 clamp（records/app 都钳 999999，信息带不钳）。
- 存档为 "null" 时 render 里 save.best 直接抛 TypeError，setInterval 每 4 秒抛一次、信息带永久冻结；
  app/records 都扛得住损坏存档，唯独信息带不扛。
- 改法：信息带用 loadAchievements() 的清洗结果计数；render 整体 try 或先归一化 save/ach 为对象。

### S13. [P3] music 版本混搭整页陪葬；beep 无 ctx 回退
- 位置：app.js:127 `ArisuMusic.isMuted()` 无 typeof 守卫（同文件 startMusic/stopMusic/setMuted 都守了，
  唯独这处没守）；beep 里 getContext 存在但返回 null 时不再尝试自建 AudioContext。
- 实证：ArisuMusic={}（旧版 music/混搭）时该表达式抛 "isMuted is not a function"，
  app.js 在定义任何东西之前就死，玩家对着加载看门狗的刷新按钮。视觉模块守卫写得那么细，
  音频模块入口反而裸奔。
- 改法：`typeof ArisuMusic.isMuted === "function"` 守卫；getContext 返回 null 时回退自建 ctx。

### S14. [P3] R12 双解锁行原样保留；R5 雪球重排比例不一致
- 实证：冲线段解锁一串、无尽段解锁 endless-6000，终局 overlay 两行「🏆 成就解锁：」，
  appendAchText 只去重失败 notice、不合并解锁行。R5 报告明确点了这条，修复只做了一半（bestCombo）。
- 雪球 lastSpawnTravel 比例 0.889 vs 实体 0.910（见 R5 复查），spawnInterval 提前约 20ms——
  注释「到达节奏守恒」在雪球上不成立。
- 改法：appendAchText 合并解锁行（或无尽段加前缀）；lastSpawnTravel 按 (vNew+lastRoll)/(vOld+lastRoll) 缩放。

### S15. [P2] 测试覆盖摆设：八个变异全绿
- 变异实证（/tmp 副本，逐个跑 state/failure-paths）：删 scheduleLoop 双循环守卫绿、
  `hud-best` 全拼错绿、删完赛 fanfare 绿、删里程碑 fanfare 绿、删 arpeggio 绿、
  删 fxAnimUntil 续播绿、旧回退绘制抛错绿、删 pendingTotals 独立 key 写入绿。
- 原因还是 R10 那三件套：raf 恒返回 1（双循环测不出）、getElementById 自动造元素（id 拼错测不出）、
  ctx Proxy 万能（回退画没画测不出，assert(true) 收尾）。视觉段注释写「fanfare 路径真跑」，
  代码里一个 spy 都没有——注释在替测试撒谎。
- 改法：raf stub 记录回调队列并断言长度；getElementById 按 index.html 真实 id 集建元素、未知 id 返回 null；
  视觉段给 fanfare/arpeggio/fx 续播/回退绘制加 spy 断言。先把 harness 修了，再谈覆盖率。

---

## 一句话总结

R1–R12 主干大半真修了，但视觉集成接了个半成品：部分抛错双画+状态泄漏（S1）、
reducedMotion 与自动质量档死接线（S2/S3）、fanfare 双响（S4），外加暂停被结算（S5）、
异常隔离漏到循环必达之外（S6）、僵尸局（S7）、SW 根缓存白存（S8）——
先修 S1/S5/S6/S15（回退隔离、暂停保命、循环必达、harness 去假绿），
否则第七轮还是探针在仓外抓、测试在仓内睡。
