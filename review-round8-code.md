# 第八轮代码评审（HEAD e6206d0，限时快扫）

## 测试：全绿
smoke / state / failure-paths / visual-modules（3523 checks）/ balance-sim 全部 exit 0。
pagehide 结算（finalized + runCounted 双守卫、dist>100）和双标签存档合并（points 增量、其余取 max、基线只消费一次）扫过，没找到重复落账/覆盖损坏。

## 🔴 高：SW 快照超时后，后台拷贝会把已删的 gen 缓存写回来（sw.js:169-205）
`snapshotGeneration` 用 `withTimeout(copy, 1500)` 竞速，但超时不取消拷贝：`caches.delete(genName)` 执行时 `copyOnce` 还在后台逐个 `gen.put`，delete 之后 put 会把 gen 缓存重新建出来——一个**残缺的钉**。随后子资源走 `hasGeneration=true` 只读快照、缺文件直接 503（sw.js:316-324），不回退主缓存/网络。触发条件不苛刻：慢网/离线导航用缓存 HTML + 13 个文件顺序 match+put 超过 1.5s（低端机很容易）。若 app.js 还没拷到，页面直接死。修法方向：拷贝加取消标志（超时后 copyOnce 每步检查并中止、且中止后由拷贝方自己删 gen），或钉的判定改为「快照完成标记存在」而非「缓存存在」。
附带：超时路径导航还要再等 delete 的 1.5s 竞速，慢网首屏最坏多拖 ~3s。

## 🟡 中：无尽段饮料不计入 totalDrinks（app.js:798-802）
achievements.js 注释约定增量模式由 app 传 `drinks: drinksEndlessDelta`，但 app 无尽段 `settleAchievements({...countRun:false})` 根本没传 drinks 字段。结果：4219 后喝的饮料永远不进累计，drinks-total-50 只能靠冲线前瓶数攒。不是存档损坏，但和本轮提交信息宣称的口径不符，测试也没覆盖到（state.js 测的是 achievements 侧收到增量时怎么算，没测 app 有没有传）。

## 结论
没有存档损坏级问题；SW 残缺钉是唯一可能让玩家白屏/死页的，发布前值得修。饮料增量一行补传即可。
