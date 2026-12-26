# 圣诞马拉松评审 Round 1 — 代码质量 / 测试 / 健壮性

评审方式：通读 app.js、achievements.js、easter.js、music.js、theme.js、sw.js 与 test/ 全部测试，并实际运行：

- `node --check` 全部 10 个 JS（含 test/balance-sim.js）：全过。
- `node test/smoke.js` → SMOKE OK；`node test/state.js` → STATE OK；`node test/soak.js` → 12 局距离 1598–4161、完赛 0/12，exit 0。
- 另用一次性 node 脚本实证了下面几条存档/刷分问题（结论写在对应条目里）。

绿灯归绿灯，问题不少。按严重度排序，只评审、不改代码。

---

## P0 / P1：会死机、串页、刷分、功能白做

### 1. [P0] easter.js 存档形状不对 → 整个游戏陪葬
- 位置：`easter.js:39-56`（loadStore / initEasterEggs）、`app.js:193` 附近（eggs 初始化）。
- 问题：loadStore 只防 JSON 语法错误，不防形状。实测：`arisu-marathon-eggs` 存 `"null"`、`"5"`、`"\"str\""` 时 initEasterEggs 直接抛 TypeError；`{"found":"x"}` 时 discover() 在 `store.found[id]=true`（easter.js:73，strict 模式）抛错。更毒的是 app.js 里 `const eggs = initEasterEggs(...)` 抛错后，eggs 绑定停留在 TDZ，之后 start()/jump() 里任何 `if (eggs)` 都抛 ReferenceError——不是彩蛋坏了，是游戏死了，且刷新多少次都死（坏存档还在）。achievements 和主存档都做了形状清洗，唯独这里没有。
- 改法：loadStore 后强制归一化：`if (!store || typeof store!=="object" || Array.isArray(store)) store={}; if (!store.found || typeof store.found!=="object" || Array.isArray(store.found)) store.found={}; store.doubleJumpsTotal = clampNum(...)`。同理 discover 里对 found 做防御。app.js 侧再包一层 try/catch，彩蛋模块任何异常都不许拖垮主游戏。

### 2. [P0] SW 把 records.html 缓存成 index.html，离线打开首页变战绩页
- 位置：`sw.js:51-60`（navigate 分支）。
- 问题：任何导航请求（包括去 records.html）都把响应 `cache.put("./index.html", copy)`，且不查 `response.ok`。玩家看一次战绩页，缓存里的首页就被战绩页覆盖；之后断网打开游戏，拿到的是战绩页。404/500 页面同样会被写进首页缓存。另外 `cache.put` 的 Promise 没 return/没 waitUntil，SW 可能在写入完成前被杀，写入成败全靠运气；put 拒绝（如 206）是 unhandled rejection。
- 改法：只缓存与 index 同路径的导航（或按 request.url 本身 put），加 `response.ok` 检查，把 put 链 return 进 respondWith 的 Promise 链。离线 fallback 也应按 URL 区分：records 导航回退 records 缓存，不要无脑回 index。

### 3. [P1] 暂停/未开局可无限刷金币和耐力（彩蛋无 running 门控）
- 位置：`app.js:76-84`（canvas pointerdown 先转发 onCanvasTap 再判 running）、`easter.js:181-194`（onCanvasTap）、`easter.js:110-114`（triggerArisu）。
- 问题：实测（从未开局）：点 15 次月亮 = +36 金币；输入 3 次 arisu = +15 耐力。暂停时同样有效：暂停 → 狂点月亮刷金币 / 狂敲 arisu 回满耐力 → 继续。金币直接进结算积分，这是经济系统漏洞，不只是彩蛋好玩。
- 改法：app.js 转发前加 `if (running && !paused)`；easter 内部也应自带门控（hooks 传 isRunning 或 update 时同步状态），别把正确性全押在集成方。arisu 至少加每局次数上限或冷却。

### 4. [P1] 成就解锁文案是死代码，结算界面永远不显示新成就
- 位置：`app.js:147-157`。
- 问题：`achText` 算好了（147-150 行），但 155 行拼 overlay-text 时根本没把 achText 拼进去。玩家解锁成就时结算屏毫无提示，只能自己滚到下面成就墙猜。典型的"写了但没接上"，且没有任何测试能抓到（测试只查 checkAchievements 返回值，不查 DOM 文案）。
- 改法：overlay-text 末尾 `+ achText`；补一条 state 测试断言结算文案包含新成就名。

### 5. [P1] ctx.roundRect 无守卫，老浏览器一闪提示就冻死整局
- 位置：`app.js:411`（draw 里 flash 绘制）。
- 问题：Safari 15 及更早没有 `roundRect`。flash 一出现（撞障碍/里程碑，必出现），draw 抛 TypeError；loop() 是 `update(); draw(); if (running) scheduleLoop();`，draw 抛错后 scheduleLoop 永不执行，running 还是 true，画面冻死、按键无效，只能刷新。easter.js:314 都记得守卫 `if (ctx.roundRect)`，app.js 反而没有。测试的 ctxStub 是 Proxy，任何方法都存在，永远测不出来。
- 改法：`if (ctx.roundRect) ctx.roundRect(...) else ctx.rect(...)`；更根本地，loop 里用 try/finally 保证 scheduleLoop 必达，单帧绘制异常不许杀死主循环。

### 6. [P1] 音乐模块异常能打断 start()/togglePause()，游戏假死
- 位置：`music.js:60-73`（ensureContext 里 `new AC()` 无 try）、`app.js` start() 与 togglePause() 中 `startMusic()` 在 `scheduleLoop()` 之前调用。
- 问题：beep() 有 try/catch，音乐没有。AudioContext 构造抛错（上下文数量上限、策略拦截等）时：start() 已把 running=true、overlay 隐藏，然后抛错，scheduleLoop 没执行——画面静止、空格只会 jump 不会重开。togglePause 恢复分支同理：paused=false 但没有循环。
- 改法：ensureContext/startMusic 内部全包 try/catch 返回 false；app.js 侧把 scheduleLoop 提前或放 finally。原则：音频是装饰，永远不许阻断游戏状态机。

### 7. [P1] achievements 累计数据不清洗，一次污染永久中毒
- 位置：`achievements.js:58-71`（loadAchievements 直接 Object.assign totals）、`78-89`。
- 问题：实测 totals 存 `{runs:"x", totalCoins:-50, bestDist:"abc"}` 后：runs 变 `"x1"`、`"x11"`……永远拼下去，first-run/runs-10 再也解锁不了；totalCoins 负数长期残留；bestDist 经 NaN→JSON null 部分自愈，但 runs 不会。unlocked 也不校验：塞一堆垃圾键，renderAchievements 的进度和 easter 的 `(n/7)` 计数都会被污染（easter 同病，discover 用 Object.keys(store.found).length 计数，垃圾键让它显示 9/7）。主存档 app.js:20-22 的 clampNum 做法是对的，这里没抄。
- 改法：totals 每字段 clampNum（非负整数、上限）；unlocked 只保留已知成就 id 且值为有限数字；checkAchievements 入参 dist/coins/bestCombo 同样 clamp（负数 dist 现在能把 totalDist 往下扣）。

---

## P2：手感 bug、状态竞态、策略问题

### 8. [P2] 触屏双击二段跳基本按不出来；每次点按还自带 110ms 延迟
- 位置：`app.js:76-84`。
- 问题：pointerdown 把 jump 延后 110ms 等下滑判定；第二次快速点按会 clearTimeout 掉第一次的 timer，两个 tap 只执行一次 jump。想二段跳必须"点—等 110ms 以上—再点"，高速时这 110ms 就是 ~100px 位移，触屏难度被人为抬高。键盘空格是即时的，触屏不是——双端手感不一致。
- 改法：第一次点按立即跳，下滑只取消"还没发生的第二次跳"或改用 pointerup 位移判定；至少把延迟降到 60ms 并允许 timer 队列（两次 tap 排两个 jump）。

### 9. [P2] 空中按住 ↓ 落地不下蹲；jump 后 easter 的 duckingNow 不复位
- 位置：`app.js:66`（setDuck 要求此刻接地）、`app.js:68-74`（keydown repeat 被忽略）、`app.js:60-64`（jump 里 ducking=false 但不通知 eggs.onDuck）、`easter.js:145-149`（onStart 不重置 duckingNow）。
- 问题：空中提前按住 ↓ 想落地躲鸟，落地后 ducking 仍是 false（repeat 事件被吞），鸟照撞——玩家会觉得"按键没反应"。反过来，蹲着起跳后 eggs 内部 duckingNow 仍为 true，duckHoldT 在空中/奔跑中继续累积，雪人彩蛋可以不蹲满 3 秒就触发；重开一局 duckingNow 也不清。
- 改法：维护 duckHeld（按键物理状态）与 player.ducking（生效状态）分离，落地帧若 duckHeld 则生效；jump()/reset() 里同步 eggs.onDuck(false)，onStart 里 duckingNow=false。

### 10. [P2] dt 只封顶不封底，且低帧率下游戏整体慢动作
- 位置：`app.js:203-209`（loop）、start()/togglePause() 里 `lastTs = performance.now()`。
- 问题：rAF 回调的 ts 是帧起始时刻，可能早于事件处理里取的 performance.now()，于是首帧 dt 为负：dist 倒退、stamina 回涨、各种 timer 变长。量小但真实存在。另外 dt 上限 0.033 意味着 30fps 设备（或卡顿帧）游戏速度直接减半——不是掉帧，是慢动作，耐力消耗也跟着减半，等于低端机自动降难度。
- 改法：`dt = Math.min(Math.max((ts-lastTs)/1000, 0), 0.05)`；若想保真实时间流速，用固定步长累加器（accumulator + 固定 1/60 update），渲染与逻辑解耦。

### 11. [P2] 高速升级后碰撞隧穿；速度/耐力等级上限 99 与幸运 5 不一致
- 位置：`app.js:20-22`（clamp 上限）、`app.js:47-49`（baseSpeed）、`app.js:256-285`（碰撞为点采样）。
- 问题：speed 升到 99 级 baseSpeed=2112，burst 1.55 倍时障碍每帧移动 ~108px，碰撞窗口直径只有 ~68px（hitW 34），直接穿过去不判定；金币/道具同理。幸运封顶 5 级、另两项 99 级，renderUpgrades 的 maxed 判断也只写了 luck——要么是没想清楚上限，要么是漏了。顺带：hits 在护盾/爆发/轮滑挡下时也 ++（app.js:266 附近先 hits++ 再分支），"零撞击"成就被护盾挡一次就没了，语义是否如此应明说。
- 改法：碰撞改扫掠判定（上一帧 x 与本帧 x 之间是否穿过玩家区间），或给 speed 设合理等级上限并在三处（clamp、renderUpgrades、购买 handler）统一；购买 handler 本身也要查 maxed，现在只靠按钮 disabled 挡。

### 12. [P2] SW 更新策略：版本混搭 + 删光同源其他项目的缓存
- 位置：`sw.js:28-41`（activate）、`sw.js:63-78`（SWR）。
- 问题：① activate 删除所有 `key !== CACHE_NAME` 的缓存——Cache Storage 是按 origin 共享的，GitHub Pages 用户站（ir1s212.github.io）下其他项目的缓存会被这个 SW 一锅端。② index 走 network-first 拿新 HTML，JS 走 stale-while-revalidate 给旧版：发版后首访是"新 HTML + 旧 JS"的混搭组合，id/接口对不上就白屏或报错，要刷新第二次才好。③ skipWaiting+clients.claim 让新 SW 立刻接管已打开页面，与内存中旧 JS 并存。④ cache.addAll 原子性：PRECACHE 里任一 URL 404，整个 SW 安装失败且静默（注册处 catch 吞掉）。
- 改法：activate 只删自己前缀的旧版本；静态资源改 cache-first + 版本号目录/文件名指纹，或导航与资源同走 SWR 保证同代；addAll 失败要有兜底日志；考虑 controllerchange 时提示刷新。

### 13. [P2] 音频双上下文 + 静音状态机不对称 + stopMusic 尾巴比注释长得多
- 位置：`app.js:29-41`（beep 自建 AudioContext）、`music.js:60-73`（音乐另一个）、`app.js:104-108`（sound-btn）、`music.js:155-159`（stopMusic 注释称最多再响 0.25s）。
- 问题：① 两个 AudioContext 各自为政，从不 suspend/close；soundOn 不持久化，刷新重置。② 开局时静音 → startMusic 不调用；中途取消静音只 setMuted(false)，音乐不会自己响起来，要等下一局或暂停恢复。③ stopMusic 只清定时器，已排音符的实际时长：4 拍音符 ~1.8s、低音 3.6 拍 ~1.6s，暂停/结算后音乐还会拖 1.5s+，且 resume 时 startMusic 从头排，与旧尾巴叠音。④ schedule() 无"追赶"保护：定时器被节流/长任务延迟后，nextNoteTime 落后 currentTime 很多时，while 循环会把一堆过去时刻的音符瞬间全排出去（爆音+一帧建几十个振荡器）。visibilitychange 自动暂停能挡大部分，但窗口失焦未隐藏等场景仍在。
- 改法：共用一个 AudioContext（beep 接到音乐的 master 或反之）；sound-btn 取消静音时若 running&&!paused 则 startMusic；stop 时用 master gain 快速淡出或记录已排节点统一 stop；schedule 开头 `if (nextNoteTime < ctx.currentTime) nextNoteTime = ctx.currentTime + 0.05;`。

### 14. [P2] 暂停中 resize/全屏切换 → 画布空白；resize 无防抖反复重分配
- 位置：`app.js:7-13`（fitCanvas + resize 监听只在 !running 时 draw）。
- 问题：暂停时 running=true，resize 后 canvas 被清空（改 width 即清屏）但不重绘，暂停画面变空白，直到恢复。手机浏览器地址栏伸缩、旋转屏幕、全屏进出都会触发 resize，每次都重设 canvas 尺寸（整块 backing store 重分配），无防抖。
- 改法：resize 后只要不在"正在跑且未暂停"就 draw()（含 paused）；resize 做 rAF 合并/100ms 防抖，尺寸没变不重设。

---

## P3：性能热点、无障碍、代码卫生

### 15. [P3] 全屏桌面端 backing store 爆炸；每帧 emoji + 渐变 + DOM 写
- 位置：`app.js:7-12`（fitCanvas）、draw() 全体、`app.js:310-325`（updateHud）。
- 问题：scale = min(2,DPR) × cssW/900，2560 宽全屏时 scale≈5.7，canvas 变成 5120×2048，每帧全屏渐变天空（theme.js skyGradient 每帧新建渐变+90 颗星 arc）+ 极光 3 条渐变路径 + 三四十个 emoji fillText（emoji 光栅化是出了名的贵）+ 45 颗雪花 arc。低端机必掉帧。updateHud 里 dist 每帧变，setText 每帧 getElementById + 写 textContent；hud-best 还被 renderUpgrades（app.js:427）绕过缓存直接写，与 hudCache 双写不一致（局内买升级后 hud-best 短暂显示旧值，直到 dist 整数变化才被缓存逻辑纠正）。
- 改法：scale 总量封顶（如 ≤2.5 或 backing 宽 ≤1920）；静态层（天空/远山）离屏缓存、按 dist 分段重绘；emoji 预渲染到 offscreen canvas 后 drawImage；HUD 元素引用缓存、hud-best 单一写入路径。

### 16. [P3] 无障碍：跳跃/躲避按钮键盘激活无效，空格被全局劫持，reduced-motion 只做一半
- 位置：`app.js:68-74`（keydown）、`app.js:90-94`（jump-btn/duck-btn 只有 pointerdown）、`app.js:4`（REDUCED_MOTION 只读一次）。
- 问题：① jump-btn/duck-btn 没有 click 监听，键盘 Tab 聚焦后按空格/回车触发的是 click——什么都不发生。② 运行中焦点在任何按钮上按空格，preventDefault+jump，按钮永远按不了（暂停按钮同理）；非运行时 guard 又让空格去点按钮，与"空格开始"的提示冲突。③ prefers-reduced-motion 只关了抖屏/雪花/ bob，极光流动、星星闪烁、彩虹光环 hue 旋转、驯鹿起伏照常；且只在加载时读一次，系统设置中途改了不生效。④ flash 提示（撞击/增益）不进 aria-live，读屏用户只知道里程碑和结算。
- 改法：按钮补 click（或 keydown）路径并与 pointer 去重；空格劫持只在焦点不在交互元素时；matchMedia 加 change 监听，reduced 时停极光/闪烁/ hue 旋转；重要 flash 同步 announce（节流）。

### 17. [P3] easter 键盘监听：repeat/修饰键/无超时，序列可跨局拼凑
- 位置：`easter.js:116-141`。
- 问题：keydown 不查 e.repeat——按住 ↑ 就能刷出 Konami 的两个 up；不查 ctrl/meta——Ctrl+A 也算 "a"；seqBuf 无时间窗， mapped 按键之外的输入不清空，序列可以隔几分钟、跨局慢慢拼。监听器注册后永不移除，initEasterEggs 调两次就双份触发（现在只调一次，但接口没防）。
- 改法：`if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;`；序列加 3 秒滑动窗或非映射键清空；init 做单例守卫。

### 18. [P3] 杂项状态与卫生
- `app.js` gameOver 无重入守卫：被重复调用会重复加积分、成就 runs 重复计数。现在靠 loop 单线勉强安全，但 update() 里 stamina 与 dist 两个出口、以及未来任何新调用方都可能踩。加 `if (!running) return;` 在 gameOver 开头（注意 running 已在函数内先置 false，守卫要放在置位之前判断原值）。
- 里程碑 setTimeout beep、easter 的 setTimeout 音阶：暂停/结算/静音后照样响（beep 只查 soundOn）。要么接受并注释，要么带 token 校验局次。
- 完赛横幅/烟花（easter.js:221-225）触发后 app 同帧 gameOver，eggs.update 不再被调用，粒子和横幅冻在第一帧被 overlay 盖住——庆祝效果等于没做。要么 gameOver 后继续跑一个纯渲染循环几秒，要么把横幅挪进 overlay。
- easter onJump 每次二段跳都同步写 localStorage（easter.js:162），主线程同步 IO 放在高频操作里；攒批或只在 discover/gameOver 时写。
- theme.js 顶层 const/function 全是词法全局（SKY_KEYS、lerp、smooth…），与 achievements/music/easter 的 IIFE 风格不一致，未来加脚本有重名即全灭的风险；auroraAlpha(NaN) 返回 1、themeStage(NaN) 返回"黎明"，边界没兜。
- app.js 顶层对每个 `$("...")` 直接 addEventListener，index.html 改一个 id 整个脚本在加载期抛错、后面初始化全停。至少关键元素做存在性检查或把绑定收进 init 并报错定位。

---

## 测试覆盖盲区（单独一节，因为绿灯给了虚假安全感）

### 19. [P1] 现有测试测不到上面大多数问题，且有几条是"假测试"
- `test/state.js:97-104` 升级购买测试：makeEl 的 addEventListener 是空函数，真实 click handler 根本没被注册，测试是自己手写一遍扣分算术再断言——handler 写错（比如 maxed 守卫缺失）永远测不出。暂停测试同理：requestAnimationFrame stub 恒返回 1，`rafId !== 0` 证明不了"只有一个循环"。
- `test/soak.js` 对 soak 本身零断言：12 局全跑 0 米也照样绿（只 print 不 assert），后半截是 smoke 的复制粘贴。随机数无种子，失败不可复现。smoke 的 `assert(overlay 显示 || running)` 几乎恒真。
- 三个测试都把五个文件拼成一坨 eval：测的不是浏览器真实加载方式——index.html 里 script 顺序/漏文件、SW 预缓存清单与实际文件是否一致，无人校验；ctxStub Proxy 让任何 ctx 方法都"存在"，roundRect 这类兼容问题被完美掩盖；localStorage stub 永不抛错、addEventListener 永不存 handler，于是事件、可见性、resize、音频、SW、music/theme/easter 的独立逻辑全部零覆盖。balance-sim.js 的参数已与 app.js 漂移（道具池少了🛼🎅、障碍间隔公式少了 600/speed 项、随机因子对不上），注释还写着"照抄"。
- 改法：抽共享 harness（handler 要能真触发、rAF 要能手动泵帧）；soak 加距离下限/NaN 断言并固定种子；补 easter/achievements 损坏存档形状测试、music schedule 追赶测试、sw 导航缓存测试（可对 fetch handler 做纯逻辑抽取后测）；加一条校验 index.html script 列表 == SW PRECACHE == 文件系统。

---

## 一句话总结

玩法层没大毛病，病全在边角：存档形状不设防（#1、#7）、SW 缓存串页（#2）、彩蛋门控缺失（#3）、成就文案没接上（#4）、异常不隔离（#5、#6）。先修 P0/P1 这七条，再谈手感和性能。测试需要从"跑得通"升级到"能抓 bug"，否则下一轮评审还会是同一批问题。
