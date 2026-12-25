# PWA 集成说明（给主爱丽丝）

新增文件（已就绪，无需改动）：

- `manifest.webmanifest` — 名称「爱丽丝的圣诞马拉松」，主题色 `#0a1626`（与 index.html 现有 theme-color 一致），图标为 🎄 emoji 的 SVG data URI（192/512 any + 512 maskable），`display: standalone`，`start_url`/`scope` 为 `.`（适配 GitHub Pages 子路径）。
- `sw.js` — 版本化缓存 `arisu-christmas-marathon-v1`，预缓存 `./`、`index.html`、`style.css`、`app.js`、`manifest.webmanifest`；导航走 network-first + 离线回退 index，静态资源 stale-while-revalidate；activate 清旧缓存。

## index.html 需要加的（共 2 处）

1. `<head>` 里、现有 theme-color 附近加一行：

```html
<link rel="manifest" href="manifest.webmanifest">
```

（可选，iOS 添加到主屏幕更完整，再加一行：
`<meta name="apple-mobile-web-app-capable" content="yes">`）

2. `</body>` 前、现有 `<script src="app.js"></script>` 之后加注册脚本：

```html
<script>
  if ("serviceWorker" in navigator) {
    addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
</script>
```

## 注意

- 之后每次改 index/style/app 并发布时，把 `sw.js` 里的 `CACHE_VERSION` 数字 +1，否则老玩家可能先看到旧缓存（导航是 network-first，页面本身会更新，但 app.js/style.css 是 stale-while-revalidate，会慢一拍）。
- Service Worker 需要 HTTPS 或 localhost，GitHub Pages 满足。
- 图标是 emoji SVG data URI，部分浏览器对 data URI 图标的安装提示支持有限；若之后想要更稳的安装体验，可换成真实 PNG 图标文件并改 manifest 的 icons。
