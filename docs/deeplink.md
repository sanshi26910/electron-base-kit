# deep link

用户点邮件里的链接、从浏览器跳回应用、或者扫码打开 `myapp://order/123`，都要落到具体页面。要处理三件事：注册协议、冷启动时 URL 在 ready 之前就到、二次启动时 URL 藏在 `argv` 里。三个平台的路径还不一样。

这份文档定义本包怎么接 deep link。

## 接口

```ts
import { app } from 'electron'
import { bootstrap, deepLink } from '@thirty-coder/electron-base-kit'
import config from '../app.config.json'

// 必须在 app.whenReady() 之前，macOS 冷启动的 open-url 在 ready 前就触发了
deepLink.init(config.protocol)

app.whenReady().then(() => {
  if (!bootstrap(config)) return

  deepLink.onUrl((url) => {
    // url 是原始字符串，解析交给业务
    const { pathname } = new URL(url)
    win.webContents.send('navigate', pathname)
  })
})
```

| 方法 | 说明 |
|---|---|
| `init(protocol)` | 注册协议、绑定事件。幂等，重复调用无副作用。`protocol` 为空时什么都不做 |
| `onUrl(listener)` | 订阅，返回取消函数。注册时会把 `init` 之后缓存的 URL 立刻派发一遍 |

`init` 只调一次就够了。`bootstrap` 里会兜底调 `init(config.protocol)`，但那样 macOS 冷启动的 URL 会丢——因为 `open-url` 在 `ready` 之前就触发了。

## 平台差异

| | macOS | Windows / Linux |
|---|---|---|
| 协议注册 | `Info.plist` 的 `CFBundleURLTypes`，打包时写入 | 运行时写注册表 / `.desktop` |
| 冷启动 | `open-url` 事件，**早于 `ready`** | `process.argv` 里带 URL |
| 已有实例 | `open-url` 事件，系统直接转给主进程 | 新进程 → `second-instance` 的 `argv` |

macOS 上 `app.setAsDefaultProtocolClient()` 永远返回 `false`，系统不认运行时注册，只能靠 `Info.plist`。所以打包配置必须写 `protocols`，见下面「打包」。

Windows / Linux 上开发模式要特殊处理，`process.defaultApp` 为真时得把 Electron 可执行文件和脚本路径一起传：

```ts
if (process.defaultApp) {
  app.setAsDefaultProtocolClient(protocol, process.execPath, [resolve(process.argv[1])])
} else {
  app.setAsDefaultProtocolClient(protocol)
}
```

本包内部按这个分支处理。

## 冷启动的 URL 不能丢

时序是这样的：

```
用户点链接 → 系统启动应用 → open-url 触发 → app ready → bootstrap → 业务调 onUrl
```

`open-url` 比 `onUrl` 早得多。所以 `init` 之后收到的 URL 全部缓存，`onUrl` 注册时按顺序派发，然后清空缓存。

多个订阅者都能收到同一批缓存。之后再来的 URL 实时派发。

## 配置

`app.config.json`：

```json
{
  "protocol": "myapp"
}
```

脚手架按项目名生成，`my-app` → `myapp`。为空或没写就是不启用，`init` 直接返回。

以 `protocol` 有没有值为准，不看 `features.deeplink`。那个开关在 `FeatureFlags` 里留着是为了兼容，实际不参与判断——想关掉 deep link 就把 `protocol` 删掉。

协议名只允许小写字母、数字、`+`、`-`、`.`，不能以数字开头。写错了 `setAsDefaultProtocolClient` 返回 `false`，本包会记一条 warn。

## 打包

`electron-builder.yml` 必须加，否则 macOS 上系统不认识这个协议：

```yaml
protocols:
  - name: My App
    schemes:
      - myapp
```

Windows / Linux 不需要这段，运行时注册就够了。

## 不做什么

- 不解析 URL 结构。`myapp://order/123` 拆成什么，业务自己定
- 不做「URL 路由到具体窗口」。多窗口场景由业务在回调里决定发给哪个窗口
- 不拦 `open-url` 的 `event.preventDefault()`。本包内部已经调了，业务不用管
- 不做 Windows 上「默认应用」的引导提示
- 不做单实例的唤起。那是单实例锁的事，本项只管把 URL 交出来

## 验收

`init` 的时机是重点，先确认模板里的调用位置在 `app.whenReady()` 之前。

下面用 `myapp` 当协议名，换成你 `app.config.json` 里 `protocol` 的实际值。脚手架按项目名生成，`my-app-1` 对应 `myapp1`，不是 `myapp`。

### 0. 协议有没有注册

Windows 上协议关联只可能来自两处：安装程序写注册表，或者应用运行时调 `setAsDefaultProtocolClient`。所以下面这些情况都会导致「没有应用可以打开」：

- 直接跑 `release` 目录里的 exe，从来没启动过 → 运行时注册没发生
- 没走 NSIS 安装包，只是解压运行 → 安装时注册没发生
- 用管理员权限启动过 → 注册写进了管理员的 `HKCU`，普通账户读不到

先查注册表：

```cmd
reg query HKCU\Software\Classes\myapp\shell\open\command
```

有输出说明注册了，看它指向哪个 exe。报「系统找不到指定的注册表项」就是没注册。

macOS 上没有这个命令，协议靠 `Info.plist`，只能打包后测：

```bash
plutil -p /Applications/demo.app/Contents/Info.plist | grep -A 3 CFBundleURLSchemes
```

### 1. 打包后冷启动

先确认第 0 步注册成功，再完全退出应用：

```bash
open -a /Applications/demo.app "myapp://order/123"      # macOS
start myapp://order/123                                 # Windows
xdg-open "myapp://order/123"                            # Linux
```

- 应用启动
- `onUrl` 收到完整 URL
- 日志里能看到

### 2. 已有实例时

应用已经在跑，再执行一次第 1 条的命令。

- 不产生第二个实例
- 主窗口被唤起并聚焦（单实例锁的功劳）
- `onUrl` 收到 URL

### 3. 连续多次

连点三个不同链接。

- 三次回调都收到，顺序和点击顺序一致
- 没有丢的

### 4. 多个订阅者

注册两个 `onUrl`，触发一次。

- 两个都收到

### 5. 取消订阅

```ts
const off = deepLink.onUrl(cb)
off()
```

再触发一次，回调不再执行。

### 6. protocol 为空

`app.config.json` 里 `protocol` 删掉，重启。

- 不崩
- `init` 不注册任何东西
- `onUrl` 注册后永远收不到

### 7. 开发模式

```bash
pnpm dev
open "myapp://order/123"
```

- 开发模式下也能唤起（`process.defaultApp` 分支生效）
- 如果系统提示「没有应用可以打开」，说明协议没注册成功，看终端有没有 warn

## 后续

渲染进程要接收 URL，需要一条 IPC 通道。等 IPC 契约能力做完，这步会简化成 `ipc.send('navigate', pathname)`，现在先手写 `webContents.send`。
