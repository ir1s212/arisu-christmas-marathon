# 无障碍与性能审计 — 爱丽丝的圣诞马拉松

审计时间：2026-12-25 21:24 CST（coding marathon 并行任务，只写文档不改代码）
审计对象：`index.html`（60 行）、`style.css`（209 行）、`app.js`（377 行）审计时快照；并行任务正在改这三个文件，行号可能漂移，以函数名/选择器为准。
严重程度：🔴 高（挡住一类用户或明显掉帧/出错）→ 🟠 中 → 🟡 低。

---

## 🔴 高

### 1. 禁止缩放：`user-scalable=no`
- 位置：`index.html:5` viewport meta。
- 问题：低视力用户无法双指放大页面，违反 WCAG 1.4.4（Resize Text）。游戏已用 `touch-action: none/manipulation` 防误触，禁缩放没有必要。
- 改法：删掉 `, user-scalable=no`，只留 `width=device-width, initial-scale=1`。

### 2. Canvas 游戏对屏幕阅读器完全不可见，结算不播报
- 位置：`index.html:31` `<canvas id="game">` 无 `role`/`aria-label`；HUD `index.html:20-28` 无 live region；`app.js` `gameOver()` 写 overlay 文本后不移焦点、不播报；flash 提示（撞击/里程碑/道具）只画在 canvas 上。
- 问题：读屏用户不知道游戏在跑、耐力多少、结算成绩是多少；键盘用户结算后焦点还停在已隐藏的 overlay 按钮上（焦点丢失到 body）。
- 改法：
  - canvas 加 `role="img" aria-label="圣诞跑酷游戏画面，空格跳跃，下方向键躲避"`；
  - HUD 距离/耐力加 `aria-live="off"` 不行、太吵——用一个 visually-hidden 的 `role="status"` 只播报里程碑和结算；
  - `gameOver()` 后 `overlay-title` 加 `tabindex="-1"` 并 `.focus()`，或给 overlay 加 `role="alertdialog"`；
  - 耐力条改 `role="progressbar" aria-valuemin/max/now`，`updateHud` 节流更新 `aria-valuenow`（见第 6 条节流）。

### 3. 全局空格劫持破坏键盘操作
- 位置：`app.js` keydown 监听（约 55-59 行）：`Space/ArrowUp` 一律 `preventDefault()` 并跳跃/开局；`ArrowDown` 一律 `preventDefault()`。
- 问题：焦点在「开始跑/升级/音效」按钮上按空格，本应激活按钮，却变成开局/跳跃；页面无法用方向键滚动（升级区在下方）。键盘用户被困。
- 改法：仅当 `running` 为真、或事件目标是 body/canvas 时才拦截；`if (!running && e.target.closest('button')) return;`。开局后把焦点移到 canvas（给 canvas `tabindex="0"`）再拦截。

### 4. 暂停/继续可产生双 rAF 循环（游戏变速）
- 位置：`app.js` `togglePause()`（约 68-75 行）+ `loop()`（约 177-182 行）。
- 问题：继续时无条件 `requestAnimationFrame(loop)`；若在上一帧执行前快速 暂停→继续→暂停→继续，会排进两个 loop，`paused=false` 时两个都在跑，`update` 每帧跑两次（dt 被拆小但生成/碰撞判定翻倍，实际变速且费电）。`start()` 同理无防重入（目前靠 overlay 隐藏挡住，脆弱）。
- 改法：加 `rafId` 守卫：`if (rafId) return; rafId = requestAnimationFrame(...)`，loop 开头清 `rafId=0`；或用 generation 计数器让旧 loop 自杀。

---

## 🟠 中

### 5. `prefers-reduced-motion` 只停了装饰，没停游戏动效
- 位置：`style.css:204-209` 只停 garland/按钮/stamina 过渡；`app.js draw()` 的屏幕震动 `shake`、70 片雪花、玩家 bob、彩灯式闪烁都不受影响。
- 问题：前庭敏感用户最难受的恰是 shake 和全屏雪花。
- 改法：JS 读 `matchMedia('(prefers-reduced-motion: reduce)')`，为真时 shake=0、雪花减到 0-15 片、bob=0。

### 6. 每帧写 DOM：HUD 五处 textContent + 带 transition 的 width
- 位置：`app.js updateHud()`（约 276-283 行），每帧调用；`style.css:84` `#stamina-fill { transition: width .15s }`。
- 问题：每帧改 `style.width` 且 transition 不断重启，浏览器每帧做 style recalc + 合成；低端安卓上这是最容易掉帧的一处。textContent 每帧写同值也触发无谓工作。
- 改法：缓存上次值，只在变化时写（距离整数变化才写）；耐力条改 `transform: scaleX()` + `transform-origin:left` 并去掉 transition，合成器直接处理不走 layout。

### 7. 触屏跳跃与下滑躲避互相打架
- 位置：`app.js` canvas `pointerdown` 立即 jump（约 62 行），`touchmove` 下滑 >36px 才 duck（约 64-67 行）。
- 问题：想下滑躲飞鸟，玩家先触发 pointerdown 跳起来，正好撞鸟。运动障碍/手抖用户更明显。
- 改法：pointerdown 后延迟 ~120ms 再判跳，或 touchstart 记录、touchend 时按位移判跳/躲；或只用下方大按钮操作、canvas 点按不绑跳。

### 8. 只靠颜色/emoji 传达状态
- 位置：耐力条渐变色（`style.css:82`）无数字；`#buffs`（`index.html:27`）纯 emoji 串；flash 文案 canvas 绘制。
- 问题：色觉障碍用户看不出耐力危险程度；emoji 在不同平台字形/读法不一（🛼🛡️ 读屏可能念全名或跳过）。
- 改法：耐力旁加数字或百分比；buffs 每个图标带 `title`/visually-hidden 文字；耐力 <25% 时加闪烁边框或图标（不只变色）。

### 9. 对比度：页脚和禁用态偏低
- 位置：`style.css:188` footer `--faint:#7e97b3` 13px，压在渐变底 `#1a3350` 上约 4.3:1，低于 WCAG AA 正文 4.5:1；`.upgrade:disabled` opacity .45（`style.css:177`）文字更淡（禁用控件虽豁免，但「还差多少分」是关键信息）；`.points #9db6cf`、`.sub --muted` 约 6:1 以上没问题，金色 `--gold` 在深底上也没问题。
- 改法：footer 提到 `#93aec9` 或字号 14px；禁用升级按钮保留文字不透明、只降边框/背景，或在按钮文案里写「还差 X 分」。

### 10. Canvas 固定 900×360、无 DPR 适配
- 位置：`index.html:31`，`app.js:4` 直接取 `canvas.width/height`。
- 问题：桌面大屏 CSS 拉宽到 ~888px 接近原生还行；但高分屏（DPR 2-3）上画面发糊，emoji 边缘明显。反过来低端手机每帧画 900×360 再缩小，白费填充率。
- 改法：按 `clientWidth × min(devicePixelRatio,2)` 设 backing store 并 `ctx.scale`，逻辑坐标不变；或至少 DPR 上限 1.5 兼顾帧率。改时注意 `W/H/GROUND` 要改成逻辑常量。

### 11. 每帧 emoji fillText + 字体切换
- 位置：`app.js draw()`（约 285-360 行）：远景树 7 个、金币/道具/障碍/玩家逐个 `fillText`，中途多次改 `ctx.font`。
- 问题：彩色 emoji 是位图字形，逐个绘制在低端安卓上是 Canvas 最贵的操作之一；改 font 还会让浏览器重查字体。当前实体量（障碍 ~4、金币 ~15）60fps 大概率没问题，但磁铁吸金币+雪花+震动叠加时低端机可能掉到 30。
- 改法：预渲染常用 emoji 到离屏 canvas 精灵图后 `drawImage`；或把同字号的绘制分组减少 font 切换。先测再改，别过度优化。

---

## 🟡 低

### 12. 音效节点频繁创建、AudioContext 不 resume
- 位置：`app.js beep()`（约 19-29 行）；金币每枚一个 oscillator+gain，磁铁期一秒可十几个。
- 问题：节点用完靠 GC 回收，无泄漏但有 GC 压力；`audioCtx` 若被浏览器挂起（iOS 切后台回来）从不 `resume()`，音效会静默消失。
- 改法：beep 前 `if (audioCtx.state==='suspended') audioCtx.resume();`；金币音效节流到每 60ms 最多一个。

### 13. setTimeout 不随暂停/重开清理
- 位置：touchmove 躲避 420ms 后 `setDuck(false)`；里程碑第二声 beep 140ms。
- 问题：暂停期间躲避被自动解除；重开后旧定时器可能影响新局（影响小）。
- 改法：存 timer id，`reset()`/`togglePause()` 时清掉；或躲避改用时间戳在 update 里判。

### 14. 每帧数组 filter 分配
- 位置：`update()` 里 obstacles/items/coinList 三次 `filter` + 多个闭包（约 215、245、258 行）。
- 问题：每帧分配三个新数组，长时间跑 GC 抖动。量级小，属锦上添花。
- 改法：原地压缩（读写指针）或对象池；实体量涨上去再做。

### 15. 存档无校验
- 位置：`app.js:9` `Object.assign(save, JSON.parse(...))`。
- 问题：存档被改坏/旧版本字段缺失时 `save.up.stamina` 可能 undefined → NaN 耐力，游戏直接坏且无自愈。
- 改法：逐字段 `Number.isFinite` 校验后合并，坏了回退默认。

### 16. 其他小项
- `index.html:31` canvas 无 fallback 文本（不支持 canvas 的环境一片空白）：加一句提示文字在 canvas 标签内。
- 升级按钮初始为空文本（靠 JS 填充）：JS 加载失败时是三个空按钮；把默认文案写进 HTML。
- `.garland i` 16 个元素无限 box-shadow 动画（`style.css:44-54`）：box-shadow 动画走 paint，低端机持续耗电；改 opacity/transform 或只动 transform。
- overlay `backdrop-filter: blur(3px)`（`style.css:107`）盖在动画 canvas 上，显示期间每帧模糊合成；结算时游戏已停，影响小，低端机可去掉。
- 触屏目标大小本身达标：touch-btns 高约 50-57px、宽 ≥60px（360px 屏估算），升级按钮 ≥44px，符合 WCAG 2.5.8/Apple HIG；保持别改小。
- 已做对的：`lang="zh-CN"`、语义化 main/h1/h2、按钮 `type="button"`、`:focus-visible` 金色描边、`touch-action: manipulation` 防双击缩放延迟、safe-area 内边距、tabular-nums 防 HUD 抖动。

---

## 内存泄漏结论

无明显泄漏：事件监听只绑一次；obstacles/items/coinList 每帧过滤出界实体；`milestonesHit` 每局重置；rAF 在 gameOver 后停止（`running=false` 且不再排帧）；AudioContext 单例。唯一相关风险是第 4 条双 rAF 循环（费电/变速，非泄漏）和第 12 条音效节点 GC 压力。

## 移动端帧率结论

桌面和中端手机应可 60fps；低端安卓风险点排序：每帧 HUD DOM 写 + width transition（第 6 条）> emoji fillText 量（第 11 条）> 900×360 backing store 填充（第 10 条）> garland box-shadow 动画。先修第 6 条收益最大。
