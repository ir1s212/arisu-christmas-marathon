# 新视觉模块评审：scenery.js / sprites.js / effects.js（性能与健壮性）

评审日期：2026-12-26。范围：`scenery.js`（1004 行）、`sprites.js`（1336 行）、`effects.js`（506 行），
并核对了与 `app.js` / `index.html` / `sw.js` 的集成面。**未改任何代码。**

## 量测方法

用 Node + 假 CanvasRenderingContext2D（Proxy 计数）实测：`calls` = 全部 ctx 方法调用
（含 moveTo/lineTo/quadraticCurveTo 等路径算子与 addColorStop），`fills+strokes` ≈ 光栅化操作数，
`sets` = 属性赋值次数（fillStyle/globalAlpha/lineWidth 等），另计渐变创建与 save/restore 对。
每场景跑 60–120 帧取平均（dist/t 逐帧推进）。这是调用量而非真机 GPU 时间；真机帧时仍需在
低端安卓 + DPR2 上实测，但调用量与过绘面积足以排序优化优先级。

### 每帧调用量（平均）

| 场景 | calls | fills | strokes | 渐变 | sets | save/restore 对 |
|---|---|---|---|---|---|---|
| scenery 背景+地面 W900 黄昏 | 3125 | 592 | 73 | 9.3 | 845 | 21.5 |
| scenery W900 夜晚 | 3420 | 586 | 90 | 11.7 | 854 | 22.5 |
| scenery W900 极光 | 3466 | 590 | 97 | 11.7 | 866 | 22.5 |
| scenery W900 黎明 | 3425 | 569 | 79 | 12.2 | 842 | 23.1 |
| scenery W560 极光 | 2451 | 451 | 68 | 11.0 | 653 | 16.6 |
| sprites 玩家（普通跑） | 632 | 77 | 63 | 0 | 284 | 4 |
| sprites 玩家（爆发+护盾+轮滑+帽+连击6） | 964 | 110 | 97 | 2 | 452 | 26 |
| sprites 障碍：树 / 猫头鹰 / 雪人 / 礼物 / 雪球 / 冰 / 岩 | 283 / 204 / 154 / 128 / 119 / 91 / 97 | — | — | 0–1 | — | — |
| sprites 道具（6 种） | 78–126 / 个 | — | — | 1 / 个 | — | 5–7 |
| sprites 金币 | 47 / 枚 | 4 | 5 | **2 / 枚** | 17 | 2.1 |
| effects draw+overlay W900 正常 | 963 | 185 | 38 | 3 | 317 | 40 |
| effects W900 reducedMotion | 372 | 86 | 13 | 3 | 135 | 16 |
| effects W560 正常 | 638 | 133 | 24 | 3 | 223 | 26 |
| effects 池打满（~420 粒子+速度线） | 2228 | 587 | 54 | 3 | 1169 | 40 |
| **组合典型帧 W900 极光**（scenery+effects+玩家+树+猫头鹰+1 道具+7 金币） | **5995** | **964** | **294** | **29** | **1854** | **94** |
| **组合最坏帧 W900**（池打满+全 buff 玩家） | **7566** | **1389** | **343** | **31** | **2850** | **116** |
| 组合典型帧 W560 极光 | 4424 | 748 | 216 | 28 | 1418 | 72 |

折算 60fps：典型帧约 36 万次 ctx 方法调用/秒、7.5 万次 fill/stroke/秒、1740 个渐变对象/秒、
11 万次属性赋值/秒。桌面与中端手机无压力；风险集中在低端安卓的过绘与状态切换，而非 JS 本身
（effects.update 实测约 22µs/次，满池 burst(140) 约 0.21ms/次，均可忽略）。

## 具体意见

### 1. [P1 集成] 三模块尚未接入，且接入时有双画与文档矛盾两个坑
`index.html` 仍只加载 achievements/easter/music/theme/app，`app.js` 无任何
ArisuScenery/ArisuSprites/ArisuEffects 引用；但 `sw.js` 已升 v10 并把三模块放进预缓存——
现在是白下载、白占缓存。接入时必须**删掉** app.js 旧的 skyGradient/极光/月亮 emoji/远山/
地面渐变/跑道虚线/45 朵旧雪花/实体 emoji，否则新旧两套同帧双画，调用量再叠一层且画面打架。
另 effects.js 头部自相矛盾：第 14–15 行说 draw() 插在「玩家与障碍之前」，第 18 行又写
draw 画雪尘/粒子「（在实体之后）」——集成者按哪句都会有一半错位（雪尘应在实体后、远雪应在实体前，
现在是同一个 draw()，需先定版再接入）。

### 2. [P1 reducedMotion] 只有 effects 认，scenery/sprites 完全不认
effects 的减量做得好（雪 142→49 朵、调用 963→372、关速度线、光晕不呼吸）。
但 scenery 无 reducedMotion 入参：极光波浪、星星闪烁、流星、路灯 7Hz 闪烁、炊烟、圣诞树彩灯
3.2Hz 闪烁照常；sprites 同样：护盾虚线环旋转、连击星芒环绕、翅膀扇动、道具浮动全开。
app.js 现行靠 `REDUCED_MOTION` 门控 bob/震屏/雪花，换成 sprites 后 bob 门控也会丢
（sprites 内部按 runPhase 算 bob）。建议三模块统一加 `reducedMotion` 入参（或 opts 字段），
scenery 至少停流星/闪烁/极光流动（保留静态带），sprites 停星芒/虚线旋转/浮动。
另外 app.js:4 的 `REDUCED_MOTION` 是加载时快照，系统设置中途切换不生效，建议加
matchMedia change 监听（effects 的 reduced 只在 update 时刷新，若暂停时不调 update，
burst/trail 还会沿用旧值——见第 10 条）。

### 3. [P1 过绘] 全屏渐变填充约 5 层等效，是低端机真正的帧时大头
一帧内大面积渐变填充：天空（全屏）+ 雾带×2 + 地面+高光带 + effects 雪面光泽带 +
色调（全屏）+ 顶部光晕（全屏 fillRect）+ 暗角（全屏）≈ 5 个全屏等效层。
app.js backing 上限 1920×768≈147 万像素 → 约 740 万像素/帧着色、60fps 约 4.4 亿像素/秒，
还没算极光 lighter 混合带与实体。且 scenery 调色板本身已按阶段染色，effects 的阶段色调
是**二次染色**，视觉收益低却占一整层全屏填充。建议：色调+光晕+暗角合并为一张按
(W,H,stage) 缓存的离屏图一次 drawImage（暗角已缓存渐变对象，但每帧仍全屏填充）；
或直接砍掉 tint 层。远景层（远山/丘陵/松林视差 0.1–0.5）也可条带离屏缓存后平移 drawImage，
这是把 scenery 的 ~690 次光栅操作降一个数量级的最大杠杆。

### 4. [P1 健壮性] W/H 有限但巨大时 scenery 直接挂死（已实测）
三模块对 NaN/Infinity/null/字符串/对象/负数防御优秀（见文末 fuzz），但只判 `>0`、无上界：
`drawBackground(ctx, 1e308, …)` 时栅栏立柱（步长 48）、极光（步长 24）、丘陵（步长 40）
循环次数正比于 W，实测 >10 秒不返回（评审脚本被挂死后手动杀掉）。真实入参只有 560/900，
但「入参清洗」既然做了就应做完：W/H clamp 到如 [0, 4096]/[0, 2048]，effects.syncView 同理。
同类：sprites 坐标 1e308 不挂（translate 后 canvas 自行裁剪），无碍。

### 5. [P2 渐变创建] 每帧 29 个，其中金币占 14 个，可缓存大半
组合典型帧 29 个渐变/帧：scenery 12（天空/极光×3/日/月/雾×2/路灯×2–3/地面/高光）、
effects 3（光泽/玩家光斑/顶部光晕，暗角已缓存是唯一缓存）、金币 2/枚×7=14、道具 1。
金币的径向柔光与横向线性渐变每枚每帧新建，而 7 枚金币同帧只有 rx 不同——柔光可预渲染
一张离屏小图 drawImage，币身渐变可降为纯色+已有高光弧。路灯径向光晕同形不同位，
可在原点建一次后 translate 复用（或同样预渲染）。天空/地面/雾渐变随 dist 平滑变色，
可按 dist 量化（如每 5m）缓存，肉眼无差。目标：渐变 ≤8/帧。

### 6. [P2 批处理] 同色雪花/粒子逐个 fill，save/restore 94 对/帧
effects 每层雪花 alpha 相同，却逐朵 beginPath+arc+fill（远层 72 次）；近层雪晶每朵
save/translate/rotate/stroke+arc+restore（24 朵，effects 全帧 40 对 save/restore 多源于此）。
远/中层圆点雪可合并为一条路径一次 fill（72+46 次 fill → 2 次）；粒子 drawParticles
两遍扫 420 池、逐粒子设 globalAlpha+fillStyle+arc+fill，满池时 587 fills 里大半是它，
可按 kind/color 分组或至少同色连续时跳过 fillStyle 赋值。sprites 的 sparkle/groundShadow
每次 save/restore，雪球雪雾 10 对/个——可用 globalAlpha 直接赋值+恢复常量代替 save/restore。
scenery 这方面是榜样：栅栏立柱、松树枝盘、积雪描边都合并单路径，星星用 fillRect 代替 arc。

### 7. [P2 分配] 静态表每帧重建 + 字符串拼接，sets 1854/帧
逐帧分配的静态数组：scenery 的 aurora bands（3 对象）、月亮 craters、cabin wins、
grooveYs、lampXs（背景+地面各一份新数组）、eachTile 每层一个新闭包（约 10 个/帧）；
sprites 的 wing blades（双翼各一份）、tree tiers/baubles/garland、snowball spots、
player 的 topPts/botPts+concat+slice+reverse、plateCols、eye/runLeg 闭包与骨架对象；
effects 的 counts/seen 数组（每次 update）。加上星星/雪粒/彩灯/雪花逐个拼
`"rgba(255,255,255,"+a.toFixed(3)+")"` 字符串。单帧量不大，但 60fps 下是持续 GC 压力，
低端机表现为周期性小卡顿。静态表全部提为模块级常量即可（bands/craters/tiers/baubles/
spots/blades 都是字面量），lampXs 改为回调式遍历免数组，alpha 字符串可量化到 0.01 步进缓存。

### 8. [P2 W560] 竖屏只省 29% 调用，固定成本占比高
scenery W900→560 调用 3466→2451（-29%），组合帧 5995→4424（-26%），不及宽度降幅 38%：
星星固定 110 颗、雪粒/冰斑/松林按 tile 迭代（tile 860–1900 > 视口宽，eachTile 每层迭代
2–3 个 tile 再逐个裁剪，W560 时迭代量与 W900 接近）、路灯/小屋/装饰树数量由间距决定。
effects 的 activeFlakes 有 0.6 下限，W320 仍画 86 朵雪（密度反而更高）。
竖屏手机恰是性能最弱的一端，建议：星星/雪粒数量按 W 缩放、activeFlakes 下限降到 0.35、
eachTile 起点改为 `-mod - margin` 少迭代一个 tile（需核对各层物体半宽与 margin 的关系）。

### 9. [P2 粒子上限] 池设计好，但饱和策略会误伤重要粒子
POOL_CAP 420 / LINE_CAP 64 预分配、满池覆盖游标处、无泄漏，量级合理：
常态存活估算雪尘 ~18（720 速时 27.7 个/秒×0.65s 寿命）+ 拖尾 ~70（70 次/秒×2×0.5s）+
拾取火花 <20，远低于上限；只有连放 3 枚 140 粒烟花才打满，此时 draw 成本跳到 2228 calls。
问题是覆盖不分优先级：满池后雪尘 spawn 会覆盖烟花光环/火花，画面上表现为重要粒子突然消失。
建议 spawn 时优先覆盖 dust/trail，或给 dust/trail 设子上限（如合计 ≤160）。
spawn 线性扫池 O(420)/粒、满池 burst(140) 约 5.9 万次迭代实测 0.21ms，可接受；
若做子上限可顺带维护 free-list 把它降为 O(1)。速度线 46 个/秒、寿命约 0.75s，
常态存活 ~35，64 上限基本不触发，合理。

### 10. [P2 集成时序] effects.update 调用频率与暂停语义需定版
头部说 update 可放固定步长子步进（app.js 是 120Hz、单帧最多 30 步）：那样 update 成本翻倍
（仍小），且雪尘/拖尾/速度线按 dt 积分结果正确；但若集成者改为每帧调用一次，
dt 被 clamp 到 0.05，帧率 <20fps 时粒子进入慢动作而游戏本体靠子步进保持实时，观感脱节。
二选一写进集成说明。另：暂停/未开始时若完全不调 update，雪花冻结（可接受）但
reducedMotion/playerX 停留在旧值，drawOverlay 的色调过渡却按墙钟 t 继续走；
建议暂停时也以 dt=0 调一次 update 同步 opts（现有代码 dt<=0 时仍更新 reduced/player，
设计上已支持，只差集成约定）。

### 11. [P3 NaN 防御] 整体优秀，三处小洞
fuzz 实测：三模块对 NaN/±Infinity/null/undefined/字符串/对象/数组/负数入参全部不抛错、
不向 ctx 传非有限数值、save/restore 配平、globalAlpha/compositeOperation 不泄漏；
冻结实体对象（phaseOf 写不进 _ph）有 try/catch 回退；dist/t 巨大值（1e9）无异常
（scenery t 取模 3600 是好习惯）。小洞：① effects.burst/trail 的 color 只验非空字符串，
非法颜色赋值 fillStyle 被 canvas 静默忽略、沿用上一色，表现为粒子串色不报错，建议简单校验
`#rgb/#rrggbb/rgba(` 前缀；② sprites 对原始值实体不抛错但会在原点画一只礼物盒
（drawObstacle(ctx,"x")），建议 `typeof o!=="object"` 直接返回；③ scenery 的 forcedStage
是模块级状态，drawGround 依赖「上一次 drawBackground 的 stage」——若集成顺序颠倒、
双 canvas 或预览工具单独调 drawGround，地面配色会跟错阶段，建议 drawGround 增加可选 stage 参数。

### 12. [P3 老浏览器] ellipse/setLineDash 回退齐全，渐变假设可接受
scenery.pathEllipse 有贝塞尔回退、sprites.ellPath 有缩放圆回退（含部分弧）、
sprites 两处 setLineDash 均有 typeof 守卫、圆角矩形手写 rrPath 不用 roundRect——
这部分是三模块里做得最扎实的。scenery/effects 未守卫 createLinearGradient/
createRadialGradient（sprites 守卫了）：实测无渐变 ctx 时两者抛 TypeError。
渐变是 Canvas2D 基线能力（远早于 ellipse），真实老浏览器不会缺，可接受；
但若集成层有 try/catch 包裹整帧 draw（app.js 现行如此），抛错只丢一帧不盲跑。
其余 ES6+ 依赖：Math.hypot（sprites 翼刃）、globalThis（仅 window 不存在时求值，
老浏览器有 window 不触发；老 Node/Worker 才会炸）、Array.isArray/Object.defineProperty
均为 ES5。未知道具 emoji 回退 fillText 在无彩色 emoji 字体的老设备上是豆腐块，
但已知道具全矢量，仅兜底路径，可接受。

### 13. [P3 可读性] overlay 压在实体之上的三层可能遮挡判定边缘
近层大雪花 alpha 0.82、半径至 5.6 且画在实体之上，爆发速度线同理，暗角在画面右缘
（障碍入场侧）压暗至 0.42——三者叠加时障碍刚入场的最关键几帧对比度最低，
W560 视野更窄、预警时间本就靠速度封顶补偿。建议暗角右缘减弱或整体降到 0.3，
近层雪 alpha 降至 0.6 左右；这与第 3 条合并离屏图可一并调整。

### 14. [P3 无自适应降级] 帧时变差时画质不退让
三模块除 reducedMotion 外无任何质量档位：低端机掉帧时仍全量画 110 星+90 雪粒+
极光垂帘（W900 约 31 条 stroke）+142 雪花。建议集成层做简单帧时 EMA，
持续 >20ms 时依次关：极光垂帘、雪粒闪光、近层雪晶改圆点、星星减半——
或给三模块加一个 `quality` 入参（0/1/2）。shadowBlur 三模块为零（仅注释提及），
光晕全走径向渐变/alpha，这是正确的取舍，保持住；接入时注意别让 app.js 旧代码的
shadowBlur 状态漏进新模块（现行 app.js 已有显式重置，删旧绘制时保留那行）。

## 值得保留的好设计（集成时别改丢）

- scenery：固定种子预计算布局、调色板 scratch 复用、合并路径（栅栏/松树/积雪）、
  fillRect 星星、视口裁剪、stage 中英文兼容与平滑插值、t 取模防精度漂移。
- sprites：坐标/判定对齐写进头部、相位戳防动画漂移、未知障碍/道具兜底不裸奔、
  save/restore 配平经 fuzz 验证。
- effects：粒子/速度线预分配池、dt clamp 防切后台跳步、速度基线 EMA 判爆发
  （正常加速不误触）、暗角渐变缓存、reducedMotion 减量幅度实在（-61% 调用）、
  横竖屏切换雪花等比缩放不挤团。

## 优先级小结

接入前必做：第 1 条（删旧绘制、定 draw 顺序）、第 2 条（reducedMotion 贯通）、
第 4 条（W/H 上界 clamp）。接入后第一轮优化：第 3 条（合并全屏层/砍二次染色）、
第 5 条（金币渐变预渲染）、第 6 条（雪花批处理）。其余为低端机体验与长期维护项。
