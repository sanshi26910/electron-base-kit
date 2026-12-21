# 自动更新

应用发出去就收不回来：用户装的是 0.1.0，修了 bug 得挨个通知重新下载安装。自动更新要解决的是这件事——后台检查、静默下载、用户退出时顺手装好。

这份文档定义本包怎么接更新：什么时候查、怎么下、什么时候装、装不了怎么办。

## 接口

可选能力，`features.updater` 打开后由 `bootstrap` 初始化，配置读 `app.config.json` 的 `update`。

```ts
import { updater } from '@thirty-coder/electron-base-kit'

updater.onStatus((status) => {
  // 状态变了，推给界面或记日志
})

await updater.check()   // 手动检查，启动 10 秒后也会自动查一次
updater.skip()          // 跳过当前可用版本
updater.install()       // 立即退出并安装（已下载完成时有效）
```

| 方法 | 说明 |
|---|---|
| `check()` | 立即检查，返回检查后的状态。检查中重复调用共用同一次请求 |
| `download()` | 手动下载，`autoDownload: false` 时用。下载中重复调用忽略 |
| `install()` | 退出并静默安装，Windows 上装完自动重启。状态不是 `downloaded` 时返回 `false` |
| `skip(version?)` | 跳过指定版本，省略参数取当前可用版本。写入 `settings` 的 `updater.skippedVersion` |
| `onStatus(listener)` | 状态变化回调，返回取消函数 |
| `status` | 当前状态 |

状态是一个可辨识联合：

```ts
export type UpdaterStatus =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'available'; version: string }
  | { state: 'downloading'; version: string; percent: number; transferred: number; total: number }
  | { state: 'downloaded'; version: string }
  | { state: 'not-available' }
  | { state: 'skipped'; version: string }
  | { state: 'manual-download'; version: string; url: string }
  | { state: 'error'; message: string }
```

`percent` 是 0–100 的整数，`transferred` / `total` 是字节数，`total` 拿不到时为 0。

`manual-download` 是当前平台装不了自动更新时的状态，`url` 是下载页地址。怎么引导（弹窗给链接、直接开浏览器、只显示版本号）由业务定。

## 状态流转

```
启动 → 10 秒后自动检查
         │
         ├─ 无新版本 → not-available，不打扰用户
         ├─ 版本已跳过 → skipped，不下载
         ├─ 有新版本 → available
         │      │  autoDownload 默认 true，直接进下载
         │      ▼
         │   downloading（进度回调）→ downloaded
         │                             ├─ 用户退出 → 下次启动已是新版本
         │                             └─ install() → 立即静默安装并重启
         ├─ 平台不支持 → manual-download
         └─ 网络/其他错误 → error
```

- **下载完不打断用户。** Windows 上退出时自动安装（electron-updater 的 `autoInstallOnAppQuit`），下次打开就是新版。想立刻装调 `install()`
- **只查一次，不轮询。** 启动后 10 秒查一次，之后靠业务调 `check()`
- **失败不自动重试。** 停在 `error`，下次启动再查
- 启动检查延迟 10 秒是为了不和首屏抢 IO；`autoCheck: false` 可以整个关掉
- `check()` 检查中再次调用返回同一个 Promise；`download()` 下载中再次调用直接忽略

## 平台差异

| 平台 | 行为 |
|---|---|
| Windows（NSIS） | 自动更新：静默下载、退出时静默安装、`install()` 立即安装并重启 |
| macOS | 检查照常（读 `latest-mac.yml`），有新版本给 `manual-download`。不做自动安装 |
| Linux | 仅 AppImage 走自动更新（运行时存在 `APPIMAGE` 环境变量）；deb / rpm 给 `manual-download` |

macOS 为什么不做自动安装：electron-updater 在 macOS 上靠 Squirrel.Mac 装更新，要求应用有有效代码签名，更新包必须是 zip。模板默认 ad-hoc 签名（`identity: "-"`），没有证书，走了也装不上。真到要自动更新的阶段再单开一项，v1 统一引导下载。

Windows 用默认的 per-user NSIS 安装，不需要管理员权限，静默安装才能全程无感。改成 perMachine 后安装会弹 UAC，`install()` 就不再静默。

## 配置

```json
{
  "features": { "updater": true },
  "update": {
    "provider": "generic",
    "url": "https://dl.example.com/myapp"
  }
}
```

| 字段 | 默认 | 说明 |
|---|---|---|
| `provider` | 必填 | `generic` 或 `github` |
| `url` | — | `generic` 必填。产物根地址，不含文件名 |
| `owner` / `repo` | — | `github` 必填 |
| `autoCheck` | `true` | 启动 10 秒后自动检查一次 |
| `autoDownload` | `true` | 发现新版本自动下载；`false` 时停在 `available`，等业务调 `download()` |
| `downloadUrl` | 见下 | `manual-download` 里的下载页地址 |

`downloadUrl` 不填时：`generic` 用 `url`，`github` 用 `https://github.com/<owner>/<repo>/releases/latest`。

配置缺项时不启用，记一条 warn，应用照常启动（脚手架生成的空项目就是这种状态）：

```
WARN  [updater] 未配置 update.url，跳过自动更新
WARN  [updater] 未配置 update.owner 或 update.repo，跳过自动更新
ERROR [updater] 不支持的 provider "s3"
```

这时所有方法变空操作：`check()` 返回 `{ state: 'idle' }`，`install()` / `skip()` 返回 `false`，不抛错。业务 UI 不用判断能力开没开。

开发模式（`!app.isPackaged`）不联网：记一条 debug，`check()` 返回当前状态。

`github` provider 走 GitHub API 查最新 release，未认证的请求每小时 60 次，按 IP 算。客户端多了会被限流，正式分发用 `generic` + 自己的域名。

## 跳过版本

用户不想升这个版本：

```ts
updater.skip()            // 跳过当前 available / downloaded 的版本
updater.skip('1.2.0')     // 指定版本
```

版本号写进 `settings` 的 `updater.skippedVersion`，重启还在。之后检查到同一个版本直接进 `skipped`，不下载不提示。发了更新的版本（1.2.1）跳过自动失效。

不带参数时从当前状态取 `version`；状态里没有版本（`idle` / `not-available` / `error` 等）返回 `false` 并记一条 warn。

## 日志

走 `logger.child('updater')`，electron-updater 自己的日志也接到这个 child 上：

```
2026-12-21 10:00:10.123 DEBUG [updater] 检查更新
2026-12-21 10:00:11.045 INFO  [updater] 发现新版本 {"version":"0.1.1"}
2026-12-21 10:00:14.201 INFO  [updater] 下载完成 {"version":"0.1.1"}
2026-12-21 10:00:20.500 INFO  [updater] 退出并安装 {"version":"0.1.1"}
2026-12-21 10:05:00.000 INFO  [updater] 跳过版本 {"version":"0.1.1"}
2026-12-21 10:06:00.000 ERROR [updater] 检查失败 Error: getaddrinfo ENOTFOUND dl.example.com
```

下载进度只走 `onStatus`，不落日志——每秒十几条会把文件刷满。

## 打包与产物托管

托管用 Cloudflare R2 + 自定义域名，`generic` provider。

`electron-builder.yml` 加 `publish` 段，不加不生成 `latest.yml`：

```yaml
publish:
  provider: generic
  url: https://dl.example.com/myapp
```

`url` 和 `app.config.json` 的 `update.url` 保持一致。Windows 打包后 `release/` 里要上传三个文件，放 R2 桶的同一前缀下：

```
latest.yml                      版本清单，客户端先拉这个
MyApp-Setup-0.1.1.exe           安装包
MyApp-Setup-0.1.1.exe.blockmap  差分下载用，有小版本升级只下几 MB
```

macOS 的包要加 `zip` 目标（`mac.target: [dmg, zip]`），把 `latest-mac.yml` 和 zip 一起传上去，否则 macOS 客户端检查不到新版本。

R2 侧两件事必须配：

- **`latest.yml` 不能缓存。** 自定义域名前面有 CDN 缓存时给 `latest.yml` 配 `Cache-Control: no-cache`（或上传后清缓存），否则客户端长时间看到旧版本号
- **桶允许匿名 GET。** electron-updater 请求不带认证头

`package.json` 的 `version` 必须递增，不然清单里的版本不比客户端高，永远是 `not-available`。

## 接入渲染进程

本包只有主进程 API，更新界面在渲染进程，用 IPC 契约接：

```ts
// shared/ipc.ts
updaterStatus: 'updater:status',
updaterCheck: 'updater:check',
updaterInstall: 'updater:install',

// electron/main.ts
ipc.handle(CH.updaterCheck, () => updater.check())
ipc.handle(CH.updaterInstall, () => updater.install())
updater.onStatus((status) => ipc.send(CH.updaterStatus, status))
```

脚手架模板默认把这三条通道和 `window.api.updater` 接好，渲染进程直接拿状态画界面。

## 不做什么

- **不做更新弹窗和更新页。** 什么时候提示、怎么提示是产品决定，本包只给状态
- **不做强制更新。** 要拦启动由业务在状态回调里自己拦
- **不做灰度、分批、渠道包。** R2 上是静态文件，所有客户端看同一份 `latest.yml`
- **不做定时轮询和失败重试。** 启动查一次 + 手动 `check()`，失败下次启动再说
- **不做 macOS 自动安装。** 需要证书签名和 zip 产物，统一引导下载
- **不校验安装包签名。** 完整性靠 `latest.yml` 里的 sha512，electron-updater 自己校验；Windows 代码签名是防 SmartScreen 的，属于打包配置
- **不处理 UAC 提权。** perMachine 安装的提权弹窗由系统决定，拦不了也静默不了

## 验收

状态流转、跳过、配置校验、开发模式跳过由 `pnpm test` 覆盖（stub 掉 electron-updater）。真更新必须发一轮真实产物，在 `.demo` 或测试项目里人工做。

### 1. 配置校验

`features.updater` 为 `true`，`update.url` 删掉，`pnpm dev`。

- 应用正常启动，窗口出来
- 日志有 `WARN [updater] 未配置 update.url，跳过自动更新`
- `updater.check()` 返回 `{ state: 'idle' }`，不抛错

### 2. 开发模式

配置填完整，`pnpm dev`。

- 日志有 `DEBUG [updater] 开发模式不检查更新`
- 没有发往 `update.url` 的网络请求

### 3. 真实更新一轮（Windows）

R2 桶和自定义域名先配好，项目 `version` 是 `0.1.0`。

1. `pnpm build:win`，把 `release/` 里的 `latest.yml`、`*.exe`、`*.exe.blockmap` 传到 R2
2. 安装这个 0.1.0，打开，日志应是 `not-available`
3. 把 `version` 改成 `0.1.1`，重新 `pnpm build:win`，上传覆盖
4. 启动已安装的 0.1.0，等 10 秒

- 日志依次出现 `检查更新` → `发现新版本 {"version":"0.1.1"}` → `下载完成`
- 界面收到 `downloading` 进度和 `downloaded`
- 退出应用再打开，版本变成 0.1.1

### 4. 立即安装

回到 0.1.0，等下载完成，调 `updater.install()`。

- 应用退出、静默安装、自动重启，重启后版本 0.1.1
- 日志有 `INFO [updater] 退出并安装 {"version":"0.1.1"}`

### 5. 跳过版本

装回 0.1.0，R2 上最新是 0.1.1。

1. 等到 `available` 或 `downloaded`，调 `updater.skip()`
2. 重启

- 状态是 `skipped`，不下载
- `<userData>/settings.json` 里有 `"updater.skippedVersion": "0.1.1"`
- 日志有 `跳过版本 {"version":"0.1.1"}`

再把 `version` 改到 0.1.2 打包上传，启动 0.1.0。

- 正常提示 0.1.2，跳过失效

### 6. 无更新

客户端版本和 `latest.yml` 一致。

- 状态 `not-available`，只有一条 debug 日志

### 7. 网络失败

断网，或把 `update.url` 改成不存在的域名，启动。

- 状态 `error`，`message` 是网络错误信息
- 日志有 `ERROR [updater] 检查失败 ...`
- 应用正常用，不弹窗，不反复重试

### 8. macOS 引导下载

macOS 打包 0.1.0（`mac.target` 带 `zip`），上传 `latest-mac.yml` 和 zip；把 `version` 改到 0.1.1 再打一份上传。

- 启动 0.1.0，检查后状态是 `manual-download`，`version` 是 `0.1.1`，`url` 是 `downloadUrl`（没填就是 `update.url`）
- 不下载、不退出
