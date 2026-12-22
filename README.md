# @thirty-coder/electron-base-kit

Electron 桌面应用的基础能力，业务项目以 npm 依赖引入。

## 包含什么

16 项运行时能力，开箱即用。

| 能力 | 说明 | 开关 |
| --- | --- | --- |
| 窗口管理 | 创建、多屏适配、记忆位置和尺寸 | 常开 |
| 单实例锁 | 二次启动唤起已有窗口，不开第二个 | 常开 |
| 安全基线 | contextIsolation、CSP、外链拦截、禁用 webview | 常开 |
| 日志 | 分级、落盘、按天轮转、一键导出 | 常开 |
| 崩溃捕获 | 主进程 + 渲染进程，本地留存 | 常开 |
| IPC 契约 | 类型安全的通道定义，不手写 channel 字符串 | 常开 |
| 配置存储 | 用户配置持久化，区分用户可改与只读 | 常开 |
| 自动更新 | Windows 静默更新，macOS 未签名时引导下载 | `updater` |
| 授权校验 | 非对称签名、离线验签、机器绑定 | `license` |
| 系统托盘 | 托盘图标、右键菜单、未读角标 | `tray` |
| 系统通知 | 原生通知 + 点击回调 | `notify` |
| 全局快捷键 | 注册/注销、冲突检测 | `shortcut` |
| 文件对话框 | 打开、保存、选目录 | `dialog` |
| 剪贴板 | 文本、图片读写 | `clipboard` |
| 开机自启 | 登录项注册 | `autolaunch` |
| deep link | 协议注册与参数解析 | `deeplink` |

带开关的能力在 `app.config.json` 里控制，关掉就不会初始化。

## 用法

业务项目在 `electron/main.ts` 里调用：

```ts
import { bootstrap, createWindow } from '@thirty-coder/electron-base-kit'
import { join } from 'node:path'
import config from '../app.config.json'

app.whenReady().then(() => {
  if (!bootstrap(config)) return

  createWindow({
    preload: join(__dirname, '../preload/preload.js'),
    renderer: join(__dirname, '../renderer/index.html'),
  })
})
```

框架不读配置文件，config 由项目传入。`preload`、`renderer` 必须是业务传的绝对路径，因为本包装在 `node_modules` 里拿不到业务的目录结构。

`bootstrap` 返回 `false` 表示已有实例在跑，本进程正在退出，直接 `return` 别建窗口。

## 窗口

`createWindow` 接管了这些事：

- 记忆位置和尺寸，下次启动回到原处
- 窗口跑到屏幕外（拔掉副屏、改分辨率）时拉回可见区域
- `show: false` + `ready-to-show`，启动不白屏
- `contextIsolation`、`sandbox`、`nodeIntegration: false` 默认按安全基线配好

多窗口每个传一个 `id`，记忆数据按 `id` 分开存：

```ts
createWindow({ id: 'settings', preload, renderer, width: 640, height: 480, remember: false })
```

不传 `id` 就是 `main`。窗口尺寸和开关默认读 `app.config.json` 的 `window`，只有需要和主窗口不同的窗口才在参数里覆盖。

## 单实例

`bootstrap` 内部拿锁。二次启动时新进程直接退出，主进程收到 `second-instance` 后唤起 `main` 窗口：最小化就还原、隐藏就显示、然后聚焦。

窗口引用和唤起：

```ts
import { getWindow, focusWindow } from '@thirty-coder/electron-base-kit'

getWindow('main')     // BrowserWindow | undefined
focusWindow('main')   // 还原 + 显示 + 聚焦，返回是否找到
```

托盘、自动更新这些能力用 `getWindow` 拿主窗口。窗口已经关掉时返回 `undefined`，要重建就自己监听：

```ts
app.on('second-instance', () => {
  if (!getWindow('main')) createWindow({ preload, renderer })
})
```

锁以 `userData` 为界，改 `userData` 就能跑多个独立实例。macOS 上双击图标是系统保证单实例，验证本能力要用 `open -n`。

## deep link

```ts
import { deepLink } from '@thirty-coder/electron-base-kit'

// 必须在 app.whenReady() 之前，macOS 冷启动的 open-url 早于 ready
deepLink.init(config.protocol)

app.whenReady().then(() => {
  if (!bootstrap(config)) return

  deepLink.onUrl((url) => {
    // url 是原始字符串，解析交给业务
  })
})
```

`init` 注册协议、绑定 `open-url` 和 `second-instance`。`onUrl` 注册时会把 `init` 之后缓存的 URL 补发一遍，冷启动那次不会丢。

协议名从 `app.config.json` 的 `protocol` 读，为空就不启用。打包时 `electron-builder.yml` 必须有 `protocols` 段，否则 macOS 不认：

```yaml
protocols:
  - name: My App
    schemes:
      - myapp
```

macOS 走 `open-url` 事件，Windows / Linux 走 `argv`，本包内部已经分开处理。

## 安全

`bootstrap` 里自动接管，业务不用调：

- 新窗口一律拒绝，`http` / `https` 转系统浏览器
- 页面导航只放行应用自身，外部地址转浏览器
- webview 挂载直接阻止
- 权限请求默认全拒，白名单在配置里：

```json
"security": { "permissions": ["media"] }
```

`media` 是摄像头和麦克风合并的权限名，Electron 里没有单独的 `camera` / `microphone`。

CSP 写在 `renderer/index.html` 的 `meta` 里，不是本包注入的。改之前先看 [docs/security.md](./docs/security.md)。

## 崩溃捕获

`bootstrap` 里自动接管，不订阅也有日志：

```ts
import { crash } from '@thirty-coder/electron-base-kit'

crash.onCrash((report) => {
  // 弹窗、上报、重载页面，业务自己决定
})
```

抓五类：主进程未捕获异常、未处理的 Promise 拒绝、渲染进程消失、子进程消失、preload 报错。前四类写进日志（`[crash]` 标签），子进程崩溃只记 warn 不回调。

主进程未捕获异常后默认 `app.exit(1)`——状态不可信，继续跑可能写坏数据。开发模式不退出。改这个行为：

```json
"crash": { "exitOnUncaught": false }
```

细节和验收见 [docs/crash.md](./docs/crash.md)。

## IPC 契约

主进程侧注册，`bootstrap` 之后调：

```ts
import { ipc } from '@thirty-coder/electron-base-kit'
import { CH } from '../shared/ipc'

ipc.handle(CH.appVersion, () => app.getVersion())

// 向窗口推送，窗口不存在时返回 false
ipc.send('navigate', { path: '/order/123' })
```

handler 的返回值会被包成 `{ ok, data, error }`，抛错时堆栈留在日志里、不传给渲染进程。通道名必须是 `域:动作`，不合规或重复注册在启动时直接抛错。

preload 必须一个通道一个方法，**不要暴露通用的 `invoke(channel, payload)`**——那等于把主进程全部通道交给任何 XSS。解信封的代码在模板的 `preload.ts` 里，通道名和类型放 `shared/ipc.ts`。

细节和验收见 [docs/ipc.md](./docs/ipc.md)。

## 自动更新

`features.updater` 打开后 `bootstrap` 自动初始化，启动 10 秒后查一次，有新版本后台静默下载，Windows 退出时自动装好：

```ts
import { updater } from '@thirty-coder/electron-base-kit'

updater.onStatus((status) => {
  // 推给界面：idle / checking / available / downloading / downloaded / ...
})

await updater.check()   // 手动检查
updater.skip()          // 跳过当前版本，写入 settings
updater.install()       // 已下载后立即重启安装（Windows）
```

- `update.url`（或 github 的 `owner` / `repo`）没填时不启用，记一条 warn，应用照常启动
- macOS 和 Linux 非 AppImage 不自动安装，状态是 `manual-download`，带下载页地址
- 打包配置要有 `publish` 段才会生成 `latest.yml`，产物传到 R2；细节和验收见 [docs/updater.md](./docs/updater.md)

## 授权校验

`features.license` 打开并填好 `license.publicKey` 后生效。Ed25519 离线验签，可绑定机器：

```ts
import { license } from '@thirty-coder/electron-base-kit'

license.status      // { valid: true, license } 或 { valid: false, reason }
license.machineId   // 本机机器码，用户购买时发给你

try {
  license.activate(token)   // 失败抛错，err.code 是 LICENSE_EXPIRED 之类
} catch (err) {
  console.log((err as Error).message)
}

license.clear()
```

- 授权码格式 `base64url(载荷 JSON).base64url(Ed25519 签名)`，公钥支持 base64 SPKI DER 或 PEM
- 签发脚本独立于本包，私钥不进仓库；格式和参考脚本见 [docs/license.md](./docs/license.md)
- 授权无效时应用照常启动，拦不拦由业务定

## 系统托盘

`features.tray` 打开后，业务传图标路径创建：

```ts
import { tray } from '@thirty-coder/electron-base-kit'

tray.create({ icon: join(__dirname, '../../resources/tray.png') })  // 默认菜单：显示主窗口 / 退出，左键唤起主窗口
tray.setMenu([{ label: '设置', click: openSettings }, { type: 'separator' }, { label: '退出', click: () => app.quit() }])
tray.setBadge(3)   // macOS 写 Dock 角标，Windows / Linux 拼进悬停提示
tray.destroy()
```

图标读不到时记 error 返回 `false`，不抛错。菜单项的 `click` 抛错会被接住。细节见 [docs/tray.md](./docs/tray.md)。

## 系统通知

`features.notify` 打开后，主进程发通知、收回调：

```ts
import { notify } from '@thirty-coder/electron-base-kit'

notify.show({ id: 'order-123', title: '新订单', body: '订单 A123 已付款' })

notify.onClick(({ id }) => {
  focusWindow('main')
})
```

- 标题为空、平台不支持、底层抛错都返回 `false` 并记日志
- 通知实例由本包保留到点击或关闭，不会因为 GC 丢点击事件
- Windows 上 `bootstrap` 自动设 `AppUserModelId`，否则打包后通知不显示
- 细节见 [docs/notify.md](./docs/notify.md)

## 全局快捷键

`features.shortcut` 打开后，主进程注册系统级快捷键，退出时自动注销：

```ts
import { shortcut } from '@thirty-coder/electron-base-kit'

shortcut.register('CommandOrControl+Alt+Space', () => {
  focusWindow('main')
})

shortcut.unregister('CommandOrControl+Alt+Space')
shortcut.isRegistered('CommandOrControl+Alt+Space')
```

- 写法不对、被其他应用占用、重复注册都返回 `false` 并记日志，不抛错
- 回调抛错会被接住，不影响快捷键本身
- Linux 只有 X11 可用，Wayland 下注册返回 `false`；macOS 媒体键需要辅助功能授权
- 细节和验收见 [docs/shortcut.md](./docs/shortcut.md)

## 文件对话框

`features.dialog` 打开后，主进程调用，渲染进程通过 IPC 转发：

```ts
import { dialog } from '@thirty-coder/electron-base-kit'

const file = await dialog.openFile()          // 单个文件，取消 null
const files = await dialog.openFiles()        // 多个文件，取消 []
const dir = await dialog.selectDirectory()    // 目录，取消 null
const target = await dialog.save()            // 保存路径，取消 null
```

- 默认记住上次选择的目录（`settings` 的 `dialog.lastDir`），传 `defaultPath` 覆盖，`remember: false` 关闭
- 有聚焦窗口时挂在窗口上（macOS 是 sheet）
- 只返回路径，不读写文件；能力没开或底层抛错返回空值并记日志
- 细节和验收见 [docs/dialog.md](./docs/dialog.md)

## 剪贴板

`features.clipboard` 打开后生效，基于 Electron 45 的异步剪贴板 API：

```ts
import { clipboard } from '@thirty-coder/electron-base-kit'

await clipboard.writeText('hello')
await clipboard.readText()

await clipboard.writeImage(dataUrlOrFilePath)   // PNG dataURL 或本地文件绝对路径
await clipboard.readImage()                     // 返回 PNG dataURL，没有图片返回 ''

clipboard.clear()
```

- 图片统一用 PNG dataURL 进出，能直接跨 IPC、塞进 `<img>`
- 日志只记长度不记内容，剪贴板里可能是密码
- 能力没开或底层抛错返回空值（`''` / `false`）并记日志
- 细节和验收见 [docs/clipboard.md](./docs/clipboard.md)

## 开机自启

`features.autolaunch` 打开后生效，主进程调用，渲染进程通过 IPC 转发：

```ts
import { autolaunch } from '@thirty-coder/electron-base-kit'

autolaunch.isEnabled()
autolaunch.enable()
autolaunch.disable()
autolaunch.set(true)
autolaunch.supported
```

- 开发模式（`!app.isPackaged`）不写入，返回 `false` 并记 warn，避免把 Electron 可执行文件写进登录项
- macOS / Windows 走 `app.setLoginItemSettings` 并回读确认；macOS 13+ 需要用户批准时返回 `false`
- Linux 自己写 `$XDG_CONFIG_HOME/autostart/<appId>.desktop`，AppImage 用 `APPIMAGE` 环境变量作为启动路径
- 细节和验收见 [docs/autolaunch.md](./docs/autolaunch.md)

## 配置

`app.config.json` 由业务项目维护，结构对应 `AppConfig` 类型：

```json
{
  "appId": "com.example.my-app",
  "productName": "My App",
  "protocol": "myapp",
  "features": {
    "updater": true,
    "license": false,
    "tray": false
  },
  "update": {
    "provider": "generic",
    "url": "https://dl.example.com/myapp"
  },
  "license": { "publicKey": "" },
  "log": { "level": "info", "maxDays": 7, "console": true },
  "security": { "permissions": [] },
  "crash": { "exitOnUncaught": true },
  "window": { "width": 1200, "height": 800, "minWidth": 900, "minHeight": 600, "remember": true, "ensureVisible": true }
}
```

`updater` 打开后要填 `update`，`license` 打开后要填 `publicKey`。

## 配置存储

`app.config.json` 是只读的项目配置。用户数据（窗口尺寸、上次打开的目录）用 `settings`：

```ts
import { settings } from '@thirty-coder/electron-base-kit'

settings.get('window.bounds', { width: 1200, height: 800 })
settings.set('window.bounds', { width: 1440, height: 900, x: 100, y: 80 })
settings.has('window.bounds')
settings.remove('window.bounds')
settings.all()
settings.onChange('window.bounds', (bounds) => { /* ... */ })
settings.filePath
```

键是点分字符串，平铺存在 `<userData>/settings.json`。读走内存，写防抖 100ms，退出前同步落盘。文件损坏会改名成 `settings.bad.json` 留档，按空数据启动。

`bootstrap` 之后才能用，提前访问会抛错。

## 日志

```ts
import { logger } from '@thirty-coder/electron-base-kit'

logger.info('窗口已创建', { id: 'main' })
logger.warn('配置项缺失，使用默认值')
logger.error('写盘失败', err)

const log = logger.child('window')
log.debug('bounds 已保存', bounds)

logger.dir                              // <userData>/logs
logger.file                             // 当天文件绝对路径
await logger.exportTo('/tmp/logs.txt')  // 所有日志拼成一个文件
```

写 `<userData>/logs/2026-12-04.log`，一行一条：

```
2026-12-04 11:57:10.123 INFO  [window] 窗口已创建 {"id":"main"}
2026-12-04 11:57:11.045 ERROR [settings] 写入失败 Error: EACCES: permission denied
    at writeNow (...)
```

同步追加，崩溃前最后几条一定在文件里。按天换文件，启动时删掉超过 `maxDays` 天的。`Error` 会展开成 `name: message` 加堆栈，循环引用、BigInt 之类序列化失败降级成 `String`，不抛错。

`level` 默认打包后 `info`、开发时 `debug`；`console` 默认打包后关、开发时开。`warn` / `error` 无论配置都打终端。

## 升级

```bash
pnpm up @thirty-coder/electron-base-kit
pnpm dev
```

## 开发

```bash
pnpm build        # 产出 dist
pnpm typecheck    # 只做类型检查
pnpm test         # 构建并跑测试
```

本包怎么改见 [MAINTAINING.md](./MAINTAINING.md)。
