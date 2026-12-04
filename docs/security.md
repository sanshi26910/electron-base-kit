# 安全基线

Electron 默认把渲染进程当可信页面，一个 XSS 就能顺着 `window.open`、外部导航、webview、权限请求这些口子拿到超出预期的能力。`contextIsolation`、`sandbox`、`nodeIntegration: false` 已经在 `createWindow` 里内置了，但还有四件事没人管。

这份文档定义本包怎么做剩下的部分。

## 接口

常开，`bootstrap` 里自动初始化，业务不调用任何 API。

`app.config.json` 只有一个可调项：

```json
{
  "security": {
    "permissions": []
  }
}
```

| 字段 | 默认 | 说明 |
|---|---|---|
| `permissions` | `[]` | 允许渲染进程申请的权限，值为 Electron 的权限名 |

常用值：`media`（摄像头 + 麦克风，Electron 合并成一个）、`geolocation`、`notifications`、`clipboard-read`、`display-capture`、`fullscreen`。完整列表看 Electron 文档的 `setPermissionRequestHandler`。

不在列表里的一律拒绝。请求和检查两条路都按这个白名单走——有些 API 先做权限检查再发请求，只拦一边会漏。

## 做了什么

| 项 | 做法 |
|---|---|
| 新窗口 | `setWindowOpenHandler` 全部 `deny`，http/https 转系统浏览器 |
| 页面导航 | `will-navigate` 只放行应用自身，其他转系统浏览器 |
| webview | `will-attach-webview` 直接 `preventDefault` |
| 权限请求 | `setPermissionRequestHandler` 和 `setPermissionCheckHandler` 都按 `permissions` 白名单，默认全拒 |
| CSP | 写在 `renderer/index.html` 的 `meta` 里，见下 |

统一挂在 `app.on('web-contents-created')` 上，所有窗口和未来的 webview 都覆盖到，不需要每个窗口单独配。

## 内部地址怎么判断

```ts
function isInternal(url: string): boolean {
  if (url.startsWith('file://')) return true

  const dev = process.env.ELECTRON_RENDERER_URL
  return Boolean(dev && url.startsWith(new URL(dev).origin))
}
```

开发时是 `http://localhost:5173`，打包后是 `file://`。两种情况之外都算外部。

外部地址只对 `http:` 和 `https:` 调 `shell.openExternal`。`file://`、`javascript:`、自定义协议一律丢弃——`openExternal` 对自定义协议会唤起别的应用，可能被利用。

## CSP

写在 `renderer/index.html`：

```html
<meta
  http-equiv="Content-Security-Policy"
  content="default-src 'self';
           script-src 'self';
           style-src 'self' 'unsafe-inline';
           img-src 'self' data: blob:;
           font-src 'self' data:;
           connect-src 'self' ws://localhost:* http://localhost:*;
           object-src 'none';
           base-uri 'none';
           form-action 'none'"
/>
```

几个字段的理由：

- `style-src` 必须带 `'unsafe-inline'`，Vue 和 antd 会注入内联样式
- `connect-src` 带 `localhost`，Vite 的 HMR 要用；打包后用不到，留着不影响
- `object-src`、`base-uri`、`form-action` 全关，堵住 `<object>` 注入和表单劫持

放在 HTML 里而不是用 `onHeadersReceived` 注入，是因为打包后页面走 `file://`，不走网络栈，响应头拦截不到。

`frame-ancestors` 在 `meta` 里不生效，需要的话只能靠响应头，本包不处理。

## 不做什么

- 不做导航白名单。需要内嵌外部页面（OAuth 登录之类）时，业务自己加 `will-navigate` 判断，或者改成 `webview` 并放开对应限制
- 不做证书固定、不做代理配置
- 不做加密存储。授权信息、token 的落盘加密属于授权校验和配置存储各自的范畴
- 不做 DevTools 禁用。打包后要不要开由业务在打包配置里定
- 不拦 `webContents.send` 的数据。那是 IPC 契约的事

## 验收

### 1. 新窗口

渲染进程控制台执行：

```js
window.open('https://example.com')
```

- 系统默认浏览器打开 example.com
- 应用里没有新窗口

### 2. 页面内链接

页面里放一个 `<a href="https://example.com" target="_blank">`，点击。

- 同第 1 条

### 3. 主动导航

```js
location.href = 'https://example.com'
```

- 浏览器打开
- 应用仍停在原页面，没有跳走

### 4. 权限

```js
await navigator.mediaDevices.getUserMedia({ video: true })
```

- 抛错，没有系统授权弹窗

把 `app.config.json` 的 `permissions` 改成 `["media"]`，重启再试。

- 出现系统授权弹窗

注意 Electron 把摄像头和麦克风合并成 `media` 一个权限，写 `camera` 或 `microphone` 都不生效。

### 5. webview

在页面里塞一个：

```html
<webview src="https://example.com"></webview>
```

- 不渲染，控制台有 `will-attach-webview` 被阻止的提示

### 6. CSP

DevTools Console 执行：

```js
const s = document.createElement('script')
s.textContent = 'window.__hacked = 1'
document.head.appendChild(s)
```

- 控制台报 CSP 违规，`window.__hacked` 是 `undefined`

### 7. 开发模式

`pnpm dev` 启动。

- 页面正常渲染，不白屏
- 改代码热更新正常
- 控制台没有 CSP 报错

### 8. 打包后

`pnpm build:mac` 或对应平台，打开应用。

- 前面几条表现一致
- 第 6 条同样被拦
