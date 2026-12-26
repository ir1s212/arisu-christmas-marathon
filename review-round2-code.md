# 圣诞马拉松评审 Round 2 — 代码质量 / 回归 / 剩余问题

评审对象：HEAD `1d1f57e`（loop round1 三评审 52 条修复）。先读了 `review-round1-code.md` 19 条与 `git show HEAD` diff，再通读现行 app/easter/achievements/music/theme/sw/index/style 与 test/。

实跑（本轮亲自跑，不是看报告）：

- `node --check` 全部 JS（app/achievements/easter/music/theme/sw + test 四件）：全过。
- `node test/smoke.js` → SMOKE OK（dist=1119）；`node test/state.js` → STATE OK；`node test/soak.js` → 12 局 1625–3957m、完赛 0/12，exit 0；`node test/balance-sim.js 200` 能跑完（无断言）。
- 另写两支一次性探针（/tmp/probe2.js、/tmp/probe-app.js，未入仓）实证：easter 损坏存档 8 种形状、彩蛋门控、成就清洗与积分发放、SW fetch 逻辑（mock caches/fetch 真跑 handler）、音乐异常隔离、app 事件竞态（捕获真实 handler 触发）、HUD DOM 调用计数、canvas backing 尺寸、不同 dt 跳跃高度。结论写进对应条目，标「实证」的都是探针输出，不是推测。

总评：第一轮 P0/P1 大部分真修了，这点认。但修法里埋了新坑（静音按钮状态反转、成就积分非原子双发、异常隔离只做一半），P3 基本没动，测试还是抓不住上面这些。只评审、不改代码。

---

## 一、第一轮 19 条逐条复查

| # | 判决 | 证据 |
|---|------|------|
| 1 easter 存档形状 | **基本修好，隔离没做** | 实证：`"null"`/`"5"`/`"\"str\""`/`[]`/`{"found":"x"}`/垃圾键/`__proto__`/坏 JSON 8 种全不抛，月亮照常发 12 币，垃圾键不计数；localStorage get/set 全抛也不抛。但 app.js:242 `const eggs = initEasterEggs(...)` 仍无 try/catch——实证 init 抛错时加载期直接炸、之后 `start()` 抛 `ReferenceError: Cannot access 'eggs' before initialization`（TDZ，连 reset 里的 typeof 都救不了）。形状防住了，模块级异常仍能陪葬。见新问题 N3。 |
| 2 SW 串页 | **修好（主路径）** | 实证 mock handler：导航 records 只写 `./records.html`、index 带 query 只写 `./index.html`、离线 index/records 各回各家。残留：服务器回 500 时把错误页直接给用户、不回退缓存（putIfOk 只防写坏，不防读坏）；未知路径离线 `respondWith(undefined)`；静态资源带 query 会另存一份缓存条目。见 N9。 |
| 3 彩蛋刷分门控 | **基本修好，有 600ms 窗口** | 实证：未开局点 15 次月亮 + 输 arisu = 0 币 0 耐力；局内月亮封顶 12、arisu 每局 1 次（+5）。但 app 从没传 `isRunning`、togglePause 也没转发 `eggs.onPause`，门控靠 update 心跳推断（easter.js:44,119-126）：实证暂停后立即（心跳未过期）补完 arisu 序列照样 +5 耐力；反过来正常跑动中卡顿 >600ms，合法点月亮/arisu 被拒。Konami 未开局也能触发并 discover，开局 onStart 又把 rainbowT 清零——白发现一次、效果浪费。见 N4。 |
| 4 成就文案死代码 | **修好** | app.js:176-183 achText 已拼入 overlay 且含奖励分；state.js 有断言查结算文案。实证结算文案含「🏆 成就解锁：…（成就奖励 +90 分）」。 |
| 5 roundRect 冻死 | **修好** | app.js flash 处有 `if (ctx.roundRect)…else rect`，loop 有 try/finally 保 scheduleLoop。但 draw 里其他裸标识符（aurora/auroraAlpha）抛错时是「更新继续、画面全盲」的新形态，见 N3。 |
| 6 音乐异常打断状态机 | **修好** | 实证：AudioContext 构造抛错时 startMusic/setMuted 全不抛、playing=false 可重试。startMusic 仍在 scheduleLoop 之前调用（app.js:155-156），但模块内部全包 try 后这不再是问题。 |
| 7 成就累计污染 | **修好** | 实证：totals `{runs:"x",totalCoins:-50,bestDist:"abc"}` 清洗为 0/0/0，垃圾 unlocked 键丢弃、chests-4 旧档迁移 chests-3；负 dist/NaN coins 入参不扣 totalDist。积分发放的原子性是新问题，见 N2。 |
| 8 触屏 110ms 延迟 | **修好，引入竞态** | 实证：两次 pointerdown 立即 jumps=1→2，无延迟。代价是下滑手势必然先起跳再快速下落，见 N6。 |
| 9 空中按 ↓ / duckingNow | **基本修好** | duckHeld 与 player.ducking 分离、落地自动蹲、jump/reset 同步 eggs.onDuck、onStart 重置 duckingNow。但 duckHeld 是单布尔，多输入互相 clobber，见 N5。 |
| 10 dt 封底/慢动作 | **一半** | dt 已 clamp 到 [0, 0.05]，30fps 不再半速。但仍无固定步长：实证同一跳跃 dt=1/30 顶点 146.7px、1/60 为 154.0、1/120 为 157.7，差约 7%——低帧率玩家跳得更矮；<20fps 仍整体慢动作。见 N10。 |
| 11 隧穿/等级上限 | **基本修好** | UP_MAX stamina10/speed8/luck5 三处统一（clamp、renderUpgrades、购买 handler 自查满级）；speed 封顶 720。最坏单帧位移 burst+雪球 (720×1.55+170)×0.05≈64px < 碰撞窗 80px，靠 dt 封顶勉强不隧穿——是数值巧合不是扫掠判定，改任一参数就破。hits 语义已明确：护盾/爆发/轮滑/无敌帧都不计 hits。 |
| 12 SW 更新策略 | **一半** | activate 只删自己前缀（实证：other-project 缓存保留、自己 v4 被删）、precache 逐个 catch、put 链 return + waitUntil。但版本混搭原样保留：导航 network-first 拿新 HTML、JS 走 SWR 给旧版（实证：第一次请求 app.js 返回 OLD、第二次才 NEW），发版首访仍是新 HTML+旧 JS；skipWaiting+clients.claim 无 controllerchange 提示。见 N9。 |
| 13 音频双上下文/静音 | **一半，且修出新 bug** | 静音持久化、取消静音自动续播、stopMusic 逐节点淡出、schedule 追赶保护（代码审查：while advanceNote 跳过过去音符 + snap 回近未来；探针 fake ctx 验证正常调度不爆音符）。但 beep 与音乐仍是两个 AudioContext；静音开局 startMusic 照样排一堆无声振荡器；最要命的是按钮初始状态反转，见 N1。 |
| 14 暂停 resize 空白 | **修好** | resize 100ms 防抖、尺寸不变不重分配、暂停中也 draw。残留：全屏切换无 fullscreenchange 监听，靠 resize 防抖后 100ms 才 fit，期间 backing 拉伸发糊。见 N8。 |
| 15 性能热点 | **没修** | 实证 cssW=2560/DPR2 时 backing 仍是 5120×2048（scale 只封 DPR 不封总量）；skyGradient 每帧新建渐变+90 星 arc、极光 3 渐变、地面渐变、45 雪花、几十个 emoji fillText 全在；updateHud 低耐力时 60 帧 130 次 getElementById + 每帧写 boxShadow。hud-best 仍被 renderUpgrades 绕过 hudCache 直写。见 N11。 |
| 16 无障碍 | **基本没修** | 实证 handler 清单：jump-btn/duck-btn 仍只有 pointerdown/up，无 click——键盘聚焦回车/空格激活无效；运行中空格仍全局劫持（焦点在暂停/音效/全屏按钮上也跳）；REDUCED_MOTION 只读一次，极光/星闪/彩虹 hue/驯鹿起伏照常；flash 不进 aria-live。只多了「未运行时焦点在按钮上不劫持」一小步。见 N12。 |
| 17 easter 键盘序列 | **修好** | repeat/ctrl/meta/alt 全挡、3 秒滑动窗、非映射键清序列、单例守卫。残留：Tab/Shift 等不打断序列（小）；单例第二次 init 静默忽略新 hooks（实证返回同一对象）——将来重初始化会绑着旧闭包不自知。 |
| 18 杂项卫生 | **一半** | gameOver 重入守卫有（实证重复调用不重复加分）；二段跳不再每次写 localStorage；theme 收进 IIFE 且 NaN 入参兜底（实证 themeStage(NaN)="黄昏"、auroraAlpha(NaN)=0，内部变量不外泄，只留 6 个约定全局）。没修：里程碑/easter 的 setTimeout 音阶暂停/结算后照响；完赛横幅/烟花仍冻在 overlay 后（eggs.update 不再被调用）；app.js 顶层对每个 `$("…")` 裸 addEventListener，index 改一个 id 全脚本加载期抛错。 |
| 19 测试盲区 | **一半** | state.js 新增了真断言（护盾/无敌帧 hits 口径、饮料溢出、擦身连击、结算文案、gameOver 重入、升级封顶）。但升级购买仍是手写算术假测试（makeEl.addEventListener 是空函数，真实 click handler 从未被触发——本轮探针能捕获 handler 证明这完全做得到）；rAF stub 恒返回 1 证不了单循环；soak 仍零断言、随机无种子；smoke 的 `overlay 显示 || running` 仍近恒真；ctx Proxy 仍掩盖兼容问题；SW/music/easter/achievements 损坏存档在仓内零测试（本轮全靠仓外探针）；balance-sim.js:86 自认 skate/hat 按 burst 近似，参数继续漂移；无 index script 列表 == SW PRECACHE 校验。见 N13。 |

小结：19 条里真修好 7 条（2/4/5/6/7/8/14，含主路径）、基本修好 6 条（1/3/9/11/17 及 18 的一半）、一半 5 条（10/12/13/18/19）、没修 2 条（15/16）。P0/P1 已无原样残留，但下面新问题里有两条 P1 是本轮修出来的。

---

## 二、新问题（按严重度）

### N1. [P1] 静音持久化后按钮状态反转：显示「音效开 🔊」，第一下点击是取消静音
- 位置：app.js:36（soundOn 读 ArisuMusic.isMuted）、index.html sound-btn 硬编码「🔊 音效开」、style.css:253 `#sound-btn::before{content:"🔊"}`（图标恒定）、app.js:128-134（点击才同步文案）。
- 实证：存档 `arisu-marathon-muted=1` 时加载，soundOn=false，但按钮文案从未被初始化同步（HTML 写死「🔊 音效开」、CSS 图标恒 🔊、font-size:0 只露图标）。用户看到开着、点一下想关，结果 soundOn 变 true、muted 存成 "0"——越点越开。暂停按钮同病：::before 恒 "⏯"，暂停/继续视觉无区别。
- 加载顺序本身没问题（index.html music.js 在 app.js 前，ArisuMusic 已就绪），纯粹是初始化时没把状态刷到 DOM。
- 改法：app 初始化后立刻按 soundOn 刷一次按钮文案/aria-label；图标改由状态类控制（.muted::before{content:"🔇"}、暂停同理），不要恒定 ::before。

### N2. [P1] 成就积分发放非原子：落盘失败就双发，顺序反了就吞分
- 位置：achievements.js:114-146（checkAchievements 先 persist 成就档、再返回 pointsTotal）、app.js:168-178（先 persist 里程分、后加成就分再 persist）。
- 实证：让 achievements 的 setItem 抛 quota（其余正常），两局各 1200m：积分 114 → 228，即每局成就奖励 +90 重复发放（成就档没存上，下局重新解锁重新发）。反之成就档存上、主存档 persist 失败（app persist 静默 catch），成就已解锁但分永远丢了。两个 localStorage key 无事务，中间任何一步失败/关页都对不齐。
- 正常路径没问题（实证同局重入不双发、第二局 pointsTotal=0），这是故障路径的经济漏洞。
- 改法：积分发放与解锁记录放同一存档同一写；或 checkAchievements 返回前确认 persist 成功、失败则 pointsTotal=0 并下局重试；至少 app 侧把 earned+pointsTotal 合并一次 persist。

### N3. [P1] 异常隔离只做了一半：eggs/成就/theme 任一抛错仍能让游戏假死或全盲
- 位置：app.js:242（eggs 初始化无 try）、app.js:175-183（checkAchievements/renderAchievements 无 try）、app.js:416（draw 只守 skyGradient 存在、裸用 aurora/auroraAlpha）。
- 实证三连：① initEasterEggs 抛错 → app 加载期抛、start() 抛 TDZ ReferenceError，游戏全死；② checkAchievements 抛错 → gameOver 中途炸，running=false 但 overlay 保持 hidden，玩家看不到结算也点不到「再跑一次」（只能空格重开）；③ 只有 skyGradient、缺 aurora（SW 版本混搭时完全可能）→ dist>1400 每帧 draw 抛 ReferenceError，loop 的 finally 保住循环、update 继续推进——画面冻住但游戏在盲跑，撞死都不知道。
- 改法：eggs 初始化包 try/catch 回退 null（且引用处统一 `eggs &&`，reset 里别用 typeof 探 TDZ）；gameOver 里成就段包 try、overlay 显示放 finally 等价位置；draw 里 theme 三件套要么全查要么走 ArisuTheme 命名空间整体判存。

### N4. [P2] 彩蛋门控靠心跳猜暂停：暂停瞬间能刷、卡顿瞬间误拒
- 位置：easter.js:44,119-126（FRAME_FRESH_MS=600 心跳推断）；app.js 初始化没传 isRunning、togglePause 没转发 onPause（easter 头注释里写了推荐接法，集成方没接）。
- 实证：暂停后立即补完 arisu 序列 +5 耐力（预输入 aris、暂停、按 u）；心跳过期 5 秒时合法月亮/arisu 全拒——正常跑动中一次 >600ms 卡顿（低端机 GC/切后台回来）同样误拒，且不占次数也不提示，玩家只觉得彩蛋失灵。Konami 未开局触发 discover 后 onStart 清掉效果，见复查表 #3。
- 改法：app 传 `isRunning: () => running && !paused`（接口现成），心跳只作无 hook 时的兜底；Konami 未开局时只提示不 discover，或把 rainbowT 带进下一局。

### N5. [P2] duckHeld 单布尔多输入竞态：松开任一输入就取消全部下蹲
- 位置：app.js:85-96（setDuck）、114-118（duck-btn pointerup/leave/cancel）、108-113（swipe duckTimer 420ms 自动 setDuck(false)）、576-577（visibility/blur）。
- 实证：空中按住 ↓（duckHeld=true、快速下落），触发 duck-btn pointerup → duckHeld=false，落地不蹲——键盘还物理按着，repeat 又被吞，玩家只能松开重按。swipe 的 420ms 定时器同理能 clobber 键盘/按钮的持续按住；visibilitychange 暂停不清 duckHeld，隐藏期间松开 ↓ 的 keyup 丢失，恢复后可能 stuck 蹲（或反之）。
- 改法：按输入源计数（keyboard/touchBtn/swipe 各一标志，任一为真即 duckHeld）；暂停/隐藏时清全部标志。

### N6. [P2] pointerdown 立即起跳 + 下滑快速下落的事件竞态
- 位置：app.js:98-113。
- 问题：每次下滑躲鸟必然先触发 pointerdown 起跳（第一段跳被吃掉），再靠 touchmove>36px 把 vy 砸到 900 快速下落——躲鸟动作变成「先跳后砸」，起跳帧若正贴鸟反而撞上；快速下落 vy 无上限叠加重力，落地冲击帧位移大。swipe 后 420ms 自动松蹲，手指还按着也站起来。点月亮彩蛋同时触发 jump（转发后无条件 jump），连点 5 次月亮=连跳。canvas pointerdown 不查 e.button/pointerId：右键点击也跳、双指触摸瞬间二段跳用完。
- 改法：pointerdown 查 `e.button===0` 并跟踪单 pointerId；月亮区点按不触发 jump（或明确接受并写进说明）；swipe 判定改 pointerup 位移或给起跳加极短宽限只对下滑手势生效——别把 #8 的延迟以另一种形式请回来，先想清手势状态机。

### N7. [P2] 无敌帧窗口过大且标记语义粗糙：0.9 秒等于白送一段路
- 位置：app.js:315-330（o.hit 标记、invuln 0.9s/护盾 0.5s）。
- 实证/算术：burst 速度 1116px/s 下 0.9s 无敌帧覆盖约 1004px、护盾 0.5s 覆盖 558px，障碍最小间隔约 0.62s——真撞一次后下一只障碍大概率在无敌帧内被穿过且不计 hits、不清连击，「零撞击」成就的含金量被稀释；无敌帧内穿过的障碍被标 o.hit，连擦身连击也不给（实证 combo 不变、passed 不触发），惩罚和奖励一起没了。护盾挡下再叠 0.5s 无敌同理。
- 改法：无敌帧只豁免「同一障碍重复判定」或缩到 0.35s；无敌穿过至少不标 hit、允许计连击，或明确写进成就说明这是设计。

### N8. [P2] game-shell 全屏：失败提示在非运行状态看不见，方向锁不释放
- 位置：app.js:135-141（full-btn）、style.css:70-112（:fullscreen 网格）。
- 实证：未开局点全屏且 requestFullscreen 拒绝（iOS Safari 无元素全屏、requestFullscreen 本身 undefined 同样进 catch）→ flashText 已设置但 running=false 无 draw 循环，提示永远不显示，用户只觉得按钮没反应。flashT 只在 update 里衰减，暂停时点全屏失败同理要等恢复才闪一下。另：orientation.lock("landscape") 成功后退出全屏不 unlock，页面被锁横屏；无 fullscreenchange 监听 fitCanvas（靠 resize 防抖 100ms）；竖屏全屏网格四行（hud/stamina/stage/controls）但 stage 宽度公式仍只预留 132px，矮屏 overflow:hidden 可能裁掉 controls。
- 改法：全屏失败走 overlay/按钮文案等常驻 DOM 提示，或 flash 后若 !running||paused 立即 draw()；监听 fullscreenchange 做 fitCanvas+draw+orientation.unlock；竖屏全屏预留高度按四行重算并真机验 390×844/844×390。

### N9. [P2] SW 残留：版本混搭、500 不回退、query 缓存污染
- 位置：sw.js:63-98。
- 实证：静态 SWR 第一次给 OLD app.js、第二次才 NEW——配合导航 network-first，发版首访必是新 HTML+旧 JS 混搭（N3③ 的 aurora 缺失就是这么来的）；导航遇 500 直接把错误页给用户（有缓存也不用）；未知路径离线 respondWith(undefined)；`app.js?v=9` 另存一份缓存条目，query 变体可无限堆。
- 改法：导航 5xx 时回退缓存；静态资源 cache-first + CACHE_VERSION 统一代际（或 HTML/JS 同走 SWR）；缓存 key 剥 query；考虑 controllerchange 时提示刷新。

### N10. [P2] 无固定步长：跳跃高度随帧率变，低帧率仍慢动作
- 位置：app.js:255-262（loop dt clamp）、update 物理积分。
- 实证：同一次跳跃顶点 dt=1/30→146.7px、1/60→154.0、1/120→157.7（差约 7%），120Hz 屏玩家跳得比 30fps 玩家高一截，躲鸟/吃道具判定随设备漂移；dt 上限 0.05 意味着 <20fps 设备游戏时间流速打折、耐力消耗同步打折，等于自动降难度。碰撞不隧穿也依赖这个 clamp 的数值巧合（见复查 #11）。
- 改法：固定步长累加器（1/60 update、渲染插值可省），单帧最多补 3 步防螺旋死亡；碰撞顺带改扫掠判定脱离数值巧合。

### N11. [P3] 性能原样：5120px backing、每帧渐变/emoji、updateHud 每帧摸 DOM
- 位置：app.js:7-13（fitCanvas）、386-413（updateHud）、draw 全体、theme.js skyGradient/aurora。
- 实证：cssW 2560 backing 5120×2048；低耐力 60 帧 updateHud 130 次 getElementById（hud-dist/hud-best 整数变化即查+写、stamina-fill 每帧查+写 boxShadow、buffs 每帧拼字符串比较）。setText 的缓存只省了写、没省查；元素引用从不缓存。renderUpgrades 直写 hud-best 与 hudCache 双写不一致仍在（局内买升级后 hud-best 短暂显示 save.best 而非当前距离）。
- 改法：scale 总量封顶（backing 宽 ≤1920）；HUD 元素引用一次性缓存、hud-best 单一写入路径、低耐力脉冲改 CSS animation；静态天空层离屏缓存、emoji 预渲染。

### N12. [P3] 无障碍原样：按钮键盘激活无效、空格劫持、reduced-motion 半套
- 位置：app.js:4,91-118。
- 实证 handler 清单确认 jump/duck 无 click。运行中焦点在任何工具按钮上按空格=跳跃，按钮永远按不了；REDUCED_MOTION 加载时读一次、无 change 监听，极光流动/星闪/彩虹 hue/驯鹿起伏/雪花（只减到 12 颗）照常；flash 事件提示不进 aria-live，读屏用户不知道撞击/增益。
- 改法：jump/duck 补 click 并与 pointerdown 去重；空格劫持仅当焦点不在交互元素；matchMedia change 监听 + reduced 时停极光/闪烁/hue；重要 flash 节流 announce。

### N13. [P3] 测试仍抓不住本轮问题，balance-sim 继续漂移
- 位置：test/state.js（makeEl.addEventListener 空函数、rAF stub 恒 1、升级购买手写算术）、test/soak.js（零断言、无种子）、test/smoke.js（近恒真断言）、test/balance-sim.js:86（skate/hat 按 burst 近似自认漂移）。
- 本轮 N1/N2/N4/N5 全部是仓外探针抓的，仓内测试对事件 handler、SW、音乐、彩蛋门控、成就落盘失败、静音初始化零覆盖——绿灯的含金量没变。探针证明捕获 handler 真触发、mock SW handler、注入抛错 localStorage 都不难。
- 改法：抽共享 harness（handler 可触发、rAF 可泵帧、localStorage 可注入故障）；soak 加距离下限/NaN 断言+固定种子；补 easter/achievements 损坏形状、SW 导航/SWR、静音初始化、成就双发回归测试；加 index script 列表 == SW PRECACHE == 文件系统校验；balance-sim 参数从 app.js 抽常量或标注失效日期。

### N14. [P3] records.html 存档清洗与主游戏不一致
- 位置：records.html 内联脚本 num() 无上限、up 等级不 clamp。
- 问题：存档 up.stamina=99 时战绩页显示 Lv.99、耐力上限 1585、99 个圆点，主游戏却 clamp 到 10——两页对同一存档给出不同真相。raw 为 `"null"` 时靠 catch 兜底（能跑，但和 app 的归一化口径不一致）。
- 改法：与 app.js 共用同一套 clamp 口径（best≤4219、up 按 UP_MAX 封顶），或抽共享小脚本两页同引。

### N15. [P3] start() 无重入守卫，结算帧 HUD 不刷新
- 位置：app.js:150-157（start 不查 running）、update 末尾 gameOver 前 return 跳过 updateHud。
- 问题：start-btn 聚焦时按回车（overlay 已隐藏但焦点可能残留）或任何新调用方在局中调 start()，直接 reset 重开、本局积分/成就全丢且无确认；gameOver 那一帧 updateHud 不执行，HUD 距离/耐力停在上一帧数值与结算文案对不上（小，但强迫症可见）。
- 改法：start() 加 `if (running && !paused) return`（或明确允许重开并先结算）；gameOver 前补一次 updateHud。

---

## 一句话总结

第一轮的病大体治好了，但治疗手法留了三处新伤：静音按钮状态反转（N1）、成就积分非原子双发（N2）、异常隔离半套（N3）；门控靠心跳猜（N4）和 duckHeld 单布尔（N5）是下一轮手感投诉的来源。性能（N11）、无障碍（N12）、测试含金量（N13）三笔旧账一分没还。先修 N1–N3，再把探针里验证过的测法搬进仓内测试，否则第三轮评审还是靠仓外脚本抓虫。
