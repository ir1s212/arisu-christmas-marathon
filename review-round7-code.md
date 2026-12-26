# 圣诞马拉松评审 Round 7 — 代码质量 / S1–S15 复查 / 变异测试

评审对象：HEAD `2f4b7a5`（loop round6）。先读 `review-round6-code.md` S1–S15 与 `git show HEAD`。
只评审、不改代码（本文件除外）。评审期间工作区有他人未提交改动（easter/scenery/theme 及
round7 gameplay/visual 报告、test/visual-modules.js），不是我改的；下文探针涉及的
app/effects/sw/achievements/index/test 均为 HEAD 版，ctx 调用计数含工作区 scenery/theme，
只作量级参考。

实跑（亲自跑，探针未入仓）：

- `node --check` 全部 JS 全过；smoke/state/failure-paths/soak/balance-sim 全绿
  （soak 0/12 完赛）。
- 自写探针（复用 state.js boot harness + failure-paths 的 SW harness）：
  drawIsolated 不平衡 save/restore 与 filter/shadowOffset 泄漏、effects 双喂帧时与
  >120ms 拒收、stopMusic/isMuted/setMuted 抛错、beep getContext 抛错、fxAnimUntil
  死亡不武装/flash 冻结/缺模块空转、双解锁行、pending 双 key quota 后刷新、
  stamina HUD 缓存先写、resize 时 game-shell 抛错、index 信息带 null/旧 id、
  SW 根缓存/跨缓存影子/窗口过期/跨 client 冻结/waitUntil 抛错/核心预缓存部分失败、
  双标签陈旧存档覆盖、flash info 合并膨胀、blur 自动暂停、Konami 蓄力提示。
- 变异测试（/tmp 副本，逐个跑 state+failure-paths）：12 个变异 **6 个照样绿**
  （见第三节）。标「实证」的都是探针输出。

总评：这一轮是真修了不少——S4/S5 干净，S1/S2/S3/S6/S7/S8 主干都动了，state.js 也
终于给 S1–S7 写了回归。但 S9/S10/S11/S14 **四个原样保留**，连探针结果都和上轮一字不差；
S12/S13/S15 只修一半。更难看的是新坑的成色：音频全局函数抛错能吃掉完赛结算并冻屏（T3）、
双标签能把 245 分覆盖成 10 分（T7）、质量档被双喂帧时且最卡的时候永不降档（T2）。
修旧坑的手法已经成熟，防新坑的意识还是没有——每一处「守卫」都只守到上轮探针打到的那一点为止。

---

## 一、第六轮 S1–S15 逐条复查

| # | 判决 | 证据 |
|---|------|------|
| S1 部分抛错双画+状态泄漏 | **主干修好，栈不平衡仍漏** | 逐实体隔离+回退、drawIsolated save/restore+变换捕获+标量重置，仓内三条回归真断言。但模块多 save 两次再抛错：栈深净 +2 泄漏进后续帧；模块多 restore 两次：两帧栈深 −4，把 shake 的 save 一起弹掉。resetCtxState 不重置 filter/shadowOffsetX/Y，实证 blur(9px)+77 原样留到帧末；clip 若在模块 save 之前下，restore 弹不到它（T1）。 |
| S2 reducedMotion 死接线 | **基本修好** | app 监听 matchMedia change、同步 sprites/scenery、逐调用 opts、effects 每帧传，仓内有断言。残留：effects 的 reduced 只在 update 里更新——首帧 draw（loop 未跑）和暂停中切换偏好后的手动 draw 都用旧值，菜单雪花/暂停画面不跟随；scenery 被 app 同步置为 manual 后自带 mq 监听失效，app 监听注册若失败则 scenery 永久停在初始值。 |
| S3 自动质量档死接线 | **接上了，接错了** | frameMs 确实喂了（仓内断言）。但 effects.draw 自己还按 t 间隔喂一次（effects.js:544），app 真实路径每帧双喂：33ms 帧时降档 16 帧触发（设计 30 帧），升档 900 帧变 ~450、冷却 180 变 ~90，注释里的防抖参数全部减半。且 feedFrameMs 拒收 >120ms：持续 121/200ms 帧（约 5–8fps，最该降档时）跑 600 帧 quality 纹丝不动。降到 0 档典型帧 ctx 调用只少约 10%（5393→4852，渐变 21→3），scenery/sprites 仍无 quality 入参（T2）。 |
| S4 fanfare 双响/beep 延迟补响 | **修好** | 4219 宝箱一声不响、beep 查 state!=="running" 放弃，仓内双断言。小刺：<4219 宝箱的 140ms 第二声 setTimeout 不查暂停/结算，暂停中照样响；fanfare 因 250ms 节流返回 false 时 beep 回退会叠在上一声号角上——都是音量级小事，不算未修。 |
| S5 暂停切后台被结算 | **修好** | visibilitychange 只自动暂停（长局/暂停局/短局都保命），pagehide 仅 running 未暂停 dist>100 结算，仓内四条断言，与 README 口径一致。代价写明了：暂停中真关页面整局不落账——这是选择不是 bug，但 README 没提，玩家暂停后关页会丢一局。 |
| S6 非 DOM 段抛错死局 | **主干修好，同族残留** | start/continueEndless/togglePause 恢复段 scheduleLoop 进 finally，setRunningLock 逐项隔离，仓内断言。但同族入口还有三个裸奔的：applyViewportWidth 的 game-shell/stage-wrap toggleClass 不在 try 里，resize 时抛错则 fitCanvas/draw 永不到达（实证，T5）；finishLine/finalizeRun 的 stopMusic 裸调用在结算之前（T3）；sound-btn 的 setMuted 裸调用（T3）。 |
| S7 update 每帧抛错僵尸局 | **修好** | 连续 30 帧抛错强制 finalizeRun，仓内断言（35 帧后 finalized+结算页）。小刺：updateErrorStreak 暂停/恢复不清零，29 次抛错后暂停再恢复，一次偶发异常就强制结算（实证 streak 暂停后仍 29）；强制结算的 dist 含 30 帧半步推进，量级可忽略。 |
| S8 SW 根缓存白存/跨缓存影子 | **修好，但零仓内覆盖** | cachedFallback 只读 CACHE_NAME、根/index 双 key 兜底，探针复核：index 404 只剩根条目时离线导航 200，v9 ANCIENT 不再影子。可是 failure-paths 一个 S8 场景都没加——把 cachedFallback 改回 caches.match 的变异照样绿（M9）。修了没测，下一轮重构就能无声退回去。 |
| S9 同代际窗口三漏法 | **原样保留** | 探针复核与上轮一致：慢导航给旧 index 后等 16 秒，app.js 拿网络新版混搭；client-1 窗口期间 client-2 拿到 NEWAPP2 但缓存里仍是 OLD，更新被跨 client 冻结静默丢弃；activate 删旧缓存+skipWaiting 的换代清零代码未动。15 秒窗口和全局冻结一个字没改。 |
| S10 pending 双 key 同挂 notice 说谎 | **原样保留** | storePending 仍不返回落盘结果，notice 仍写「累计已暂存，下次结算补记」。实证双 key quota 后刷新+下一局：4219 段 totals 整段消失，只剩新局 500m。failure-paths 仍全程同一 vm 从不模拟刷新，删 pending key 写入变异照样绿（M5）。R1 的核心卖点连续两轮没人测。 |
| S11 fxAnimUntil 半成品 | **原样保留** | 实证三条全中：普通死亡 fxAnimUntil 未武装、粒子冻在结算页后；续播 10 帧 flashT 1.6 纹丝不动；ArisuEffects 缺失时里程碑照样武装、空转重绘 2.6 秒。附带 R8 尾巴：pendingFinish 输 Konami 蓄力成功，进无尽 rainbowT=30 生效，但 clearFlashState 把提示清掉，flash 只剩「无尽模式」——玩家不知道光环已开。 |
| S12 信息带计数/ null 存档 | **一半** | 白名单计数做了，但：存档为 "null" 时 render 仍抛 TypeError（save.best 读 null），setInterval 每 4 秒抛一次、信息带永久冻结（实证）；旧 id 迁移不认——drinks-10/coins-250 的玩家墙面亮 3 个、信息带显示 2/22（实证，且 drinks-9:'x' 垃圾值被当已解锁计数）；bestEndless 仍不 clamp，实证显示 99999999 m。信息带还是不走 loadAchievements 的清洗，口径第四次漂移。 |
| S13 music 混搭整页陪葬 | **一半** | isMuted 加了 typeof 守卫、beep getContext 返回 null 回退自建。但 isMuted 本身抛错时 app.js:158 初始化直接死（实证 boot DIED）；beep 的 getContext 抛错被 catch 后 audioCtx=null，下次重试同一抛错、永不自建 AudioContext，三次 beep 自建计数 0（实证）。守卫守住了「没有」，没守住「有但坏」。 |
| S14 双解锁行/雪球重排比例 | **原样保留** | 实证终局 overlay 仍两行「🏆 成就解锁：」（冲线段一串+无尽段 endless-6000），appendAchText 只去重 notice。lastSpawnTravel 仍按 vNew/vOld 缩放（app.js:95），雪球实体按 (v+roll) 比，720→640、roll=170 时实体比 0.910、travel 比 0.889，注释「到达节奏守恒」继续不成立。 |
| S15 测试假绿面 | **一半** | 进步真实：12 个变异里 6 个被抓（完赛 fanfare、frameMs、streak 结算、resetCtxState、暂停守卫、里程碑 fanfare——最后一个是靠 4219 beep 顺带抓的）。但 harness 三件套原样：raf 恒返回 1（删 scheduleLoop 双循环守卫绿）、getElementById 自动造元素（hud-coins 拼错绿）、ctx Proxy 万能。fx 续播、pending key、arpeggio、SW caches.match 四个变异全绿（M4/M5/M6/M9）。 |

小结：真修好 2 条（S4/S5）、主干修好 6 条（S1/S2/S3/S6/S7/S8）、一半 3 条（S12/S13/S15）、
原样保留 4 条（S9/S10/S11/S14）。保留的四条不是没排上——S10/S14 都是几行改动，
S11 是武装条件一行的事。它们被跳过，说明修复清单是按「探针打疼的」排的，不是按问题排的。

---

## 二、变异测试（harness 体检）

/tmp 副本逐个变异，跑 `node test/state.js` + `node test/failure-paths.js`：

| 变异 | 结果 |
|------|------|
| M1 删 scheduleLoop 双循环守卫 | **绿（漏）** raf 恒 1，测不出双循环 |
| M2 `hud-coins` 拼错 | **绿（漏）** getElementById 自动造元素 |
| M3 删完赛 fanfare | 红 S4 断言抓到 |
| M4 删 fxAnimUntil 续播重排 | **绿（漏）** 只断言武装、不断言续播 |
| M5 删 pendingTotals 独立 key 写入 | **绿（漏）** 从不模拟刷新 |
| M6 删 arpeggio 调用 | **绿（漏）** 拾取音效无 spy |
| M7 删 frameMs 喂入 | 红 S3 断言抓到 |
| M8 删 streak 强制结算 | 红 S7 断言抓到 |
| M9 cachedFallback 改回 caches.match | **绿（漏）** S8 修复零覆盖 |
| M10 删 drawIsolated 的 resetCtxState | 红 Q8 断言抓到 |
| M11 删里程碑 fanfare | 红 靠 4219 beep 顺带抓到 |
| M12 删 settleOnHide 的 paused 守卫 | 红 S5 断言抓到 |

6/12。上轮 8/8 全绿，这轮长了记性，但漏的全是「行为存在性」而非「数值正确性」：
循环是否双跑、续播是否真跑、跨刷新是否真存、SW 是否真读对缓存——harness 测不了
「发生了几次/存没存下」，因为它把 raf、DOM、storage 都 stub 成了永远成功且不计数。

---

## 三、新问题（按严重度）

### T1. [P2] drawIsolated 防不住不平衡 save/restore，filter/shadowOffset 照样泄漏
- 位置：app.js drawIsolated/resetCtxState（1177–1212）。
- 实证一：drawPlayer 内 save 两次再抛错，帧末栈深 +2（基线 0）——泄漏的 save 层
  跨帧累积，之后每帧的 restore 都弹错层。实证二：drawPlayer 多 restore 两次且不抛错，
  两帧栈深 −4，shake 的 save 被弹掉、变换隔离失效。实证三：模块设
  filter='blur(9px)'、shadowOffsetX=77 后抛错，帧末原样保留——resetCtxState 只重置
  alpha/composite/shadowBlur/shadowColor/textAlign/textBaseline/lineDash，
  filter、shadowOffsetX/Y、fillStyle、font、lineWidth 全不在单子上（后三者靠后续代码
  恰好重设才没爆）。clip 在模块 save 之前下时同样弹不掉。
- 改法：要么承认隔离只防「守规矩的模块抛错」并把注释改老实，要么 resetCtxState
  补全标量单子（filter/shadowOffset 等），栈平衡则需记录深度差并补 restore——
  canvas 无深度查询，只能靠包装 ctx 计数。S1 的修法把「状态泄漏」从整帧降到了
  「不平衡模块专属」，但注释写的是「不许泄漏」，话说过头了。

### T2. [P2] 质量档双喂帧时 + 最卡时永不降档 + 降档只省一成
- 位置：app.js:948 frameMs 喂入、effects.js:544 draw 内再喂、effects.js:202 拒收 >120ms。
- 实证：33ms 帧时 app 真实路径（update+draw）16 帧降档，设计值 30 帧；持续
  121ms/200ms 帧各 600 帧 quality 恒 2——5fps 的机器画质一步不退，恰是降档
  最该救的机器。frameDt 在 loop 里 clamp 到 0.25s，250ms 样本被拒收是必然的，
  不是边角。降到 0 档典型帧 ctx 调用 5393→4852（−10%），scenery/sprites 无
  quality 入参，大头不在 effects 手里。
- 改法：二选一喂帧时（effects 头注释本来就写了「省略则用 draw 间隔」，集成方
  两样都给了）；>120ms 不要拒收、clamp 到 50ms 样本照常计（切后台的大间隔靠
  lastTs 重置和 visibility 暂停挡，不靠拒收）；scenery/sprites 至少接一个
  quality 开关砍星星/垂帘/雪粒。否则「自动降档」在低端机上是装饰。

### T3. [P2] 音频全局函数抛错吃结算/冻屏/杀启动，守卫只防缺失不防坏
- 位置：app.js:618 finishLine 的 stopMusic、671 finalizeRun 的 stopMusic、
  158 isMuted()、454 sound-btn 的 setMuted。
- 实证一：stopMusic 抛错时冲线 update 直接抛，pendingFinish=true、running=false、
  points=0、finishSettlement 未生成、overlay 没打开——玩家对着冻屏，空格被
  pendingFinish 挡住，只能刷新，4219 段积分成就全丢。实证二：gameOver 时
  stopMusic 抛错，finalized=true 已置位、points=0，结算页靠 catch 打开但账
  永久丢（finalized 守卫防了重结，也防了补结）。实证三：isMuted 抛错 app 初始化
  直接死。实证四：setMuted 抛错 soundOn 已翻转、按钮文案停在旧状态。
  music.js 内部全包 try，所以这只在版本混搭/旧 music 时触发——但 S1/S13 的
  整个威胁模型就是版本混搭，视觉模块守到逐实体，音频入口反而裸奔。
- 改法：stopMusic/setMuted/isMuted 全部走 tryDom 式隔离（或统一 safeCall），
  结算顺序把落账放音频之前。音频是装饰，装饰不许吃账——这句话 music.js
  头注释自己写了，app 没执行。

### T4. [P3] stamina HUD 缓存先写后画，style 抛错后永久陈旧
- 位置：app.js updateStaminaHud（1153–1165）。
- 实证：stamina-fill 的 style getter 抛错时 hudCache.stamina 已记为 80，
  pct 文案停在 50%；style 恢复后同 pct 再 updateHud，因缓存相等直接跳过，
  文案和宽度永久停在 50%，直到 pct 变化。setText 是「成功后才记缓存」，
  这里反着来，Q7 的教训只应用了一半。
- 改法：DOM 写完再记 hudCache.stamina，或 catch 里清缓存。

### T5. [P3] applyViewportWidth 的 DOM 段裸奔，resize 抛错断 fitCanvas
- 位置：app.js:74–75 toggleClass($("game-shell")/$("stage-wrap")) 不在 try 里，
  且 applyViewportWidth 在初始化（145 行）与 resize handler 里裸调用。
- 实证：game-shell 的 getElementById 抛错时 onViewportResize 直接抛，
  fitCanvas/draw 永不到达，W 已改、backing 没改，画面拉伸且不自愈
  （下一次 resize 同样抛）。S6 修了 start/continueEndless 的 game-shell，
  同一个元素在 viewport 路径上还是裸的。
- 改法：两处 toggleClass 各自 tryDom，与 setRunningLock 同口径。

### T6. [P2] SW 核心文件预缓存失败仍装机，离线打开是坏页；waitUntil 抛错丢响应
- 位置：sw.js install（54–68）逐个 catch、putIfOk（104）event.waitUntil 无 try。
- 实证一：app.js 404、其余全成功，install 照常完成+skipWaiting；离线请求
  app.js 得 503——SW 装了一个离线必坏的版本，还把旧的好缓存 activate 删了。
  S8 建议过「核心文件预缓存失败应让 install 失败重试」，没做。实证二：
  putIfOk 的 event.waitUntil 抛 InvalidStateError 时 respondWith 直接 reject，
  已到达的 200 响应被连带丢掉（R4 残留，上轮提过，这轮实证）。
- 改法：index/app/style 等核心文件任一失败则 install 整体失败（保留旧 SW）；
  putIfOk 的 waitUntil 包 try。

### T7. [P2] 双标签陈旧存档互相覆盖，积分/最佳整段回滚
- 位置：app.js 存档只在启动时读入 save 对象，persist 全量写回，无 storage 事件同步。
- 实证：两标签同开，A 跑 3500m 结算存 points=245/best=3500；B（启动时 points=0
  的陈旧副本）跑 350m 结算，存档被覆盖成 points=10/best=350。A 的一局整段消失，
  无任何提示。PWA 装机+浏览器标签、或手机上开两个标签都是现实场景；
  achievements 每结算重读所以 totals 不丢，唯独主档（积分/升级/最佳）裸奔。
- 改法：persist 前重读合并（points/best/bestEndless 取 max、up 取 max、runs
  取 max）或监听 storage 事件刷新 save。取 max 不完美（升级花分会被另一标签
  的旧 points 顶回来），但比整段回滚强；正解是结算时以 storage 为准重算增量。

### T8. [P3] flash info 合并无上限，一条横幅能拼到 572 字
- 位置：app.js queueFlash（845–863）全 info 队列满时合并进最后一条。
- 实证：连发 20 条 info，队列最后一条 text 长 572 字符；showFlash 时
  fillText 用 maxWidth=W−48 硬压，572 字压成一团不可读，且 aria-live
  会把整串读出来。info 不过期（V11）+ 合并无上限，两个各自合理的决定
  叠出了这个。
- 改法：合并设长度上限（如 60 字）或条数上限，超限丢最旧 info 并在文案里
  不假装全播了。

### T9. [P3] blur 自动暂停无文档无测试，可见窗口失焦也暂停
- 位置：app.js:1577 blur handler。README 只承诺「切到后台会自动暂停」，
  blur 在窗口仍可见时也触发：点第二块屏、开 devtools、系统通知抢焦、
  全屏切换的焦点变化，都会把局暂停且需手动继续。探针实证 blur 后 paused=true。
  这可能是有意防挂机，但没写进 README、没进测试、和 visibility 双注册的
  幂等性也没人验过——下次改暂停逻辑的人不知道它存在。
- 改法：要么写进 README+补测试，要么删掉只留 visibilitychange。

### T10. [P3] 每帧布局读 + 逐实体 getTransform，性能账没算过
- 位置：app.js drawInner 三处 canvas.clientWidth（1226/1471/1480，雪花回退还有
  一处），loop 里 updateHud 先写 DOM（textContent/width/boxShadow）再 draw 读
  clientWidth——写后读强制同步布局，每帧至少一次。drawIsolated 每实体一次
  getTransform（分配 DOMMatrix）+ save/restore + setLineDash([]) 分配，
  典型帧十余次。量级都不大，但 S3 刚为帧时接了质量档，帧内固定开销
  没人量过，低端机上布局抖动比粒子更伤。
- 改法：clientWidth 在 fitCanvas 时缓存、resize 时更新，draw 只读缓存；
  drawIsolated 的变换捕获可只在模块真改变换时……无从判断，那就至少
  setLineDash 只在 dash 非空时清。

---

## 一句话总结

S4/S5 干净、S1/S2/S3/S6/S7/S8 主干真修，但 S9/S10/S11/S14 四条原样保留、
S12/S13/S15 半修，变异 6/12 照样绿；新坑里 T3（音频抛错吃结算冻屏）、
T7（双标签覆盖存档）、T2（质量档双喂+最卡不降）最该先修。
这一轮的病根和上轮一样：守卫只守到探针打到的那一点，清单外的同族入口
（stopMusic、viewport、双标签）继续裸奔——第八轮先把 S9–S11/S14 清掉，
再谈新功能，否则保留清单只会越滚越长。
