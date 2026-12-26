# 评审：UI 质感重构（style.css / records.html）+ music.js 编曲

范围：本轮未提交改动（`git diff`：style.css +459 行级、records.html、music.js），只读评审，未改代码。
方法：逐行读三文件 + 对照 index.html/app.js/achievements.js 接线；对比度用 WCAG 公式实算；390px 用盒模型算术；音乐用 Node 载入 music.js 数事件/振荡器。未做真机帧率实测，性能条目标为风险推断、给了验证方法。

总评：质感方向对（玻璃令牌统一、光晕分层、records 金色大数字），布局尺寸基本没被质感层污染，注释里的账大多对得上。主要风险不在"好不好看"，在三处：① 玻璃/模糊的**叠层成本**（大面积 backdrop-filter + 常驻 paint 动画）；② 两处**可达性回归**（跑动锁滚动锁死暂停态、<340px 成就墙单列）；③ music.js 新 API **没接线**，且音量账低估了垫子与泛音的叠加。

---

## 高优先级

### V1. fanfare / arpeggio 是死代码：app.js 零调用（music.js:605、650）
全仓 grep（排除 music.js 自身）`fanfare|arpeggio` 零命中。里程碑仍是 app.js:852 的双 beep、拾取仍是 962 行 70ms 节流的 990Hz beep、完赛仍是 532 行单 beep。也就是说本轮编曲的一次性音效（号角/琶音/duck）玩家一点都听不到，且 beep 直连 `ctx.destination`（app.js:139），不进 master、不被 duck、不经压缩——即使以后接上 fanfare，里程碑的 beep 也会和号角叠在一起双响。接线时注意 music.js 头注释自己写的顺序：完赛先 `stopMusic()` 再 `fanfare("finish")`，否则 stop 的 `silenceScheduled` 会把号角掐掉（app.js:501 先 stop 后结算，正好符合，但 fanfare 调用点要放在 501 之后）。

### V2. overlay 玻璃变透 + blur 10px 压在最亮的画布上，对比度与帧成本双输（style.css:380-382）
旧 `.55` 平涂 → 新渐变 `rgba(10,24,44,.52)→.66` + 顶部蓝色光晕 `.16`，blur 3px→10px 且加 saturate(1.35)。画布首帧是黄昏渐变（style.css:372：橙 `#f0965a` + 雪地 `#eef5fc`），overlay 正文 `#d7e5f2` 压在 `.52` alpha 混合的亮底上实算约 **3.5:1**（14–16px 正文需 4.5:1）；标题靠 text-shadow 撑得住，正文/kbd 行最吃亏。性能上 overlay 是全舞台面积（桌面 1350×540）的 backdrop-filter，结算/待机时画布若还在重绘（雪花/待机动画），每帧都要对整幅舞台做 10px 模糊+饱和度采样——这是全站最贵的一块玻璃。建议：alpha 回到 ≥.68 或只在底部雪地段加深；blur 降回 4–6px（3px 时的"透"感主要来自 alpha 不是 blur）。验证：390 与桌面各截结算屏，量正文与底的实际像素对比；Chrome Performance 录结算屏 5s 看 Raster/Paint 占比。

### V3. 跑动锁滚动把暂停态也锁死了（style.css:308-315 + app.js togglePause）
`html:has(#overlay[hidden]) { overflow:hidden }` 以 overlay 隐藏判"局中"，但暂停时 overlay 依然 hidden（togglePause 只切按钮文案+停音乐，不显示 overlay），于是**暂停后也无法滚动**——想暂停去看升级区/成就墙、或短屏/大字体下 controls 在折线下，都滚不下去，内容不可达。200% 缩放同理。app.js 已有 `body.is-running` 类（setRunningLock，暂停时未摘除，同样问题）。建议锁滚动条件改为"running 且未暂停"（如 `body.is-running:not(.is-paused)` 并让 app 在暂停时切类），或只锁 `overscroll-behavior` + canvas touch-action、放弃 overflow:hidden。另：iOS Safari 对 html/body overflow:hidden 的锁滚并不完全可靠，这条在 iPhone 上可能既锁不住误滑、又在某些版本锁死回弹——真机验一次。

### V4. 成就墙 <340px 退化单列（style.css:543-545）
`auto-fill minmax(160px,1fr)` 在 390px 是双列（列宽 185、文字列 119，注释账正确），但两列需要容器 ≥328px，即视口 ≥约 340px。320–339px（小屏安卓、折叠屏外屏、分屏）只剩一列，22 张卡单列堆叠、整墙翻倍长——旧版 ≤640px 显式双列没有这个问题，是本轮统一横卡时引入的回归。修法：`minmax(min(160px, 46%), 1fr)` 或 ≤380px 显式 `repeat(2, minmax(0,1fr))`。

## 中优先级

### V5. backdrop-filter 叠层：records 三层嵌套 + fixed 背景，滚动重绘风险（records.html:31、36、103-111、243-250）
records 一页同时有：`background-attachment:fixed` 多层径向渐变、两个 `position:fixed` 伪元素星空/雪光、三张 `blur(14px)` 大卡、卡内三张 `blur(10px)` 升级卡（**嵌套在已模糊的卡里再模糊一次**，视觉上几乎无增益、成本翻倍）、footer `blur(8px)`、返回钮 `blur(10px)`。`background-attachment:fixed` 在移动 Safari 是经典滚动掉帧源（且 iOS 上实际按 scroll 处理、表现不一致）。index 侧同类：HUD 三 pill、info 三格、buffs（压在动动画布上）、工具钮、升级钮各一块 blur(8px)——单块都小，但数量多且升级钮在滚动区。建议：records 去掉内层 upgrade-card 的 backdrop-filter、body 背景改 scroll（星空伪元素已是 fixed，氛围不丢）；index 侧 HUD/info 在静态星空底上其实不需要真模糊，半透明底色已够，可只给 buffs/toast/overlay 保留。验证：中端安卓 Chrome 滚动 records 全程录帧，看是否稳定 60fps。

### V6. 常驻 paint 动画四处，含离屏与待机（style.css:91-105、237-246、521-526；records.html:198、265）
- 彩灯 16 颗：`filter:brightness` 动画（新增）+ 双层大 box-shadow——filter 动画走 paint 不走合成器，16 个元素 1.6s 无限重绘；旧版只有 opacity/transform（可合成）。
- `#stamina-sheen`：background-position 无限动画，未开局/暂停/满耐力都在扫；耐力条每帧还要跟 width transition 叠加。
- `.upgrade:not(:disabled)`：box-shadow 呼吸动画，升级区在折线下也一直 paint（最多 3 个）。
- records：track-shine（background-position）+ affordable-glow（box-shadow）+ 彩灯，同理。
`prefers-reduced-motion` 已覆盖全部（style.css:834、records.html:348，好评），但普通用户在低端机上是持续耗电/掉帧源，尤其与 V5 的模糊叠加。建议：彩灯去掉 filter 只留 opacity/transform；sheen/glow 用 `animation-play-state` 绑 running 态或 IntersectionObserver 离屏暂停；box-shadow 呼吸可换成伪元素 opacity 呼吸（可合成）。

### V7. 音乐音量账低估：垫子双振荡 + 泛音叠加，实际峰值远超注释（music.js:273-290、327-356、484-500）
注释称"旋律峰值约 0.05~0.06"，但：旋律铃铛四泛音增益和 = 1.455×peak，副歌重音实际 ≈0.088；和弦垫每声部**双振荡同增益**（±4 音分），单声部峰值是 notePeak 的 2 倍，副歌四声部合计最坏 ≈0.095、主歌三声部 ≈0.063——**垫子比旋律基频还响**，三角波中频又正好压旋律区，听感上旋律容易被糊。低音八度叠加后 0.04→0.054；雪橇铃 0.034+金属泛音。副歌全开最坏同相叠加 ≈0.30，压缩器 threshold −20dB（≈0.1）ratio 3 会明显抽吸（music.js:198）。实际相位不同不会全同相，但 RMS 层面垫子偏重是确定的。建议：垫子 notePeak 砍半（或双振荡各 0.5 增益）、副歌动态主要靠雪橇铃+sparkle 已足够。验证：离线渲染（OfflineAudioContext）一小节副歌量峰值/RMS，与主歌比。

### V8. arpeggio 高连击音高冲出听觉舒适区 + 节点密度（music.js:650-678）
step 封顶 12 时三音为 MIDI 100/103/105（2637/3136/3520Hz），铃铛 5.4 倍泛音达 14.2/16.9/**19.0kHz**——19kHz 在 44.1kHz 采样下接近奈奎斯特、多数手机喇叭放不出、能放出的也刺耳；2.76 倍泛音 9.7kHz 同样尖。节流 60ms 但每发 3 音×4 泛音=12 个振荡器、衰减约 0.44s，磁铁吸金币串下并发约 80+ 节点持续创建/回收，低端机 GC 与音频线程压力都不小（且与 V1 的 beep 70ms 节流是两套，未来叠加更密）。建议：step 封顶降到 7–8（最高约 MIDI 93）、高音时砍 5.4 倍泛音、节流放宽到 90ms。

### V9. 暂停压暗用 filter 作用于含 backdrop-filter 的父级，玻璃效果会塌（style.css:296-305）
`.hud/.stamina-row/#buffs { filter:saturate(.55); opacity:.45 }`：filter 让父级成为 backdrop root，子 pill 的 backdrop-filter 只能采样父级组内内容、采不到页面背景，暂停瞬间 pill 玻璃感消失、底色跳变；transition 0.2s 期间还会逐帧重算。视觉上是"压暗"意图内的变化，未必难看，但与"暂停只是变暗"的预期有差，值得真机看一眼。另选择器靠 `:has(#pause-btn[aria-label*="继续"])` 与 `.is-paused` 双保险，app.js 两者都切（318-320），冗余但无害；老 WebView 无 :has 时静默不压暗，可接受。

### V10. 渐变文字无 forced-colors / 不支持 background-clip 时的兜底（records.html:94-99、136-145、170-176）
`h1 .accent`、`.best-num`、`.stat .v` 都是 `color:transparent` + background-clip:text。Windows 强制颜色模式（forced-colors）下背景被剥、文字透明 → **大数字直接消失**；极老 WebView 不支持 clip 时同理。加 `@media (forced-colors: active)` 回退 `color:var(--gold); background:none` 一行即可。对比度本身没问题：金色渐变最暗端 #f59e0b 对深蓝卡实算 7.4:1。

## 低优先级 / 细节

### V11. 390px 账目复核：大体过关，三处贴边
- records stats 格内容宽约 102.7px（390−20 wrap−28 卡 padding−16 gap 后三等分再减格 padding）：`999999 m`（best-endless 上限）在 19.5px 下约 86px 过关；但标签 `♾️ 无尽最佳（全程）`/`⏱️ 最佳完赛用时` 12px nowrap 必然 ellipsis 吃尾字——信息损失小（图标+前四字可辨），可把标签缩为"无尽最佳"/"完赛用时"。
- overlay 分享钮：内宽 350 时约 130.6px，文案 117+padding 8=125，余量约 5.6px；系统大字体/粗体渲染差异下会 ellipsis 吃"晒"字——已有 ellipsis 兜底不溢出，可接受但别再加字。
- records `.pips` 10 个约 129px 塞 142px 内容宽（注释账），● 字形宽度随字体浮动，个别安卓字体下可能贴边；`.pips` 是 nowrap 且卡 `overflow:hidden`，最坏截掉最后一颗——建议 letter-spacing 降到 0 或 font-size 11px 留余量。
- info-band 三格（style.css:276-290）：390 下每格约 120px，`🎖️ 成就进度` 12px 与 `0 / 22` 17px 都装得下；`.info-v` nowrap+ellipsis 兜底在。
- HUD 三 pill 390 下 font 14/strong 15：距离五位数+金币三位数+最佳五位数时总宽逼近 378，flex-wrap 会折成两行把舞台往下顶（竖屏有 info-band auto margin 吸收，局中折行仍会让舞台跳一下）。无尽长跑后期才触发，建议局中藏最佳 pill（横屏已藏，竖屏可同样）或 pill nowrap+ellipsis。

### V12. 小字对比度：主体达标，两处装饰性偏低
实算（深蓝底）：`--faint #a9c2da` 8.6:1、`--muted` 9.5:1、金 11.6:1、薄荷 11.0:1、`.points #9db6cf` 6.9:1——都过 4.5。贴边的是叠加透明度后：成就 meta 11px（卡 opacity .88 × 自身 .78）有效约 **4.8:1**，勉强过线但 11px 本就小；records `.pips .off #4d6d8f` 约 **2.6:1**（未点亮 pips，属状态信息不只是装饰，色弱/亮屏下难数清还差几级）；disabled 升级钮 opacity .62+saturate 后文字约 6.4:1 没问题。buffs 玻璃 alpha .62→.58 后压雪地时白字约 4.8:1，14px 粗体可接受。

### V13. 调度健壮性总体好，两个边角（music.js:234、511-538、605-648）
做得对的：lookahead 0.25s/100ms 双轨合并、后台节流后跳过过期音符且双轨同量平移保同步、guard 防死循环、stop 快速淡出已排节点、静音不排无声振荡器、单 ctx 复用、异常全吞。边角：① `resumeContext` 只处理 `suspended`，iOS 来电打断的 `interrupted` 状态不会恢复，音乐可能静默到下次 start；② fanfare/arpeggio 在 ctx suspended（无手势先调）时把音符排在冻结的 currentTime 上，之后 ctx 一恢复会**延迟补响**一记号角，且节流戳记在冻结时钟上——接线后里程碑场景 ctx 必在 running，影响小，但完赛 fanfare 若在 stop 后、ctx 被系统挂起时调用会中招。建议 fanfare/arpeggio 入口若 `ctx.state!=="running"` 且 resume 后仍非 running 直接 return false（app 可回退 beep，API 本就为此设计）。

### V14. 编曲细节两处听感提示（music.js:117-145、152-176）
- We Wish You 的进副歌填充：chorusStart=13，填充段是 beat10 的 G 和弦整小节（"happy new year"句），雪橇铃提前一小节渐强到 0.89，副歌"glad tidings"进来时动态台阶被填平一半；Jingle 的填充在 beat28 G 小节同理但那句是属和弦悬置、填充更合理。We Wish 可把填充 vel 上限压到 0.6。
- sparkle 固定取 pad[1]/pad[2] 高八度落在反拍（beat+1.5/+3.5），与旋律同为铃铛音色、音量 0.013，偶与旋律音重合时是同音叠加（变响）、相邻二度时（如 G 和弦 sparkle B5 对旋律 C6）会有短暂摩擦——音乐盒编曲常见手法，听感大概率是"闪"不是"错"，列此仅供试听时留意。
- 两首总长 30.0s + 13.2s 交替、尾部休止 Jingle 2 拍/We Wish 1 拍，循环点有呼吸，合理；harmony 覆盖 Jingle 64/66 拍（尾休止不排伴奏）、We Wish 全覆盖且末和弦 pad 拖进休止拍收束，对。

### V15. 杂项
- style.css:690 短竖屏全屏藏 info-band 的规则被后面 809 行起的竖屏全屏 `display:block` 同特异性覆盖（后写胜），短屏全屏实际仍显示信息带——与注释意图相反，二选一删一处。
- 自定义滚动条（style.css:54-60）：桌面 webkit 10px 定宽会改变可用宽度（与 overlay sticky 按钮等宽度账相关时留意）；`scrollbar-color` 与 webkit 双写无冲突。records 页没同步滚动条样式，两页观感不一致（小）。
- records `.card:nth-of-type(2/3)` 入场延迟靠 section 计数，当前 DOM 下恰好对（best 是第 1 个 section）；以后在卡前加 section 会错位，建议改 nth-child 或加类。
- garland 灯座 `::before` top:-4px（style.css:96-98）无 overflow 裁剪、不会溢出页面；390 下 16 颗 9px 灯 space-between 间距约 15px，正常。
- `.upgrade:disabled` 加 `filter:saturate(.55)` 与 affordable 呼吸动画互斥正确；`:active` 关动画防 box-shadow 冲突，细。

---

## 确认无回归的点（抽查）
- 玻璃令牌只管颜色/光影不参与尺寸，注释属实；HUD/耐力/controls/升级统一 900px、触控行 760/640 封顶的账与代码一致。
- 成就卡去 inline style 后 achievements.js 只写 class（386-412），CSS 无 !important 兜底残留；390 双列行高账成立。
- records 大数字/三格/actions 在 390 与上限数值（4219、999999、999999 m）下不溢出；overflow-x:clip 双保险在。
- reduced-motion 两页都覆盖新动画；focus-visible 金圈保留；安全区 padding 未被质感改动碰。
- music 双轨同步、切歌、静音持久化、duck 恢复（stop/start 都清 duck 残留）逻辑闭环；Node 载入无异常，事件表 Jingle 145 个伴奏事件/We Wish 62 个，同拍最多 3 个伴奏事件，无调度爆炸。
