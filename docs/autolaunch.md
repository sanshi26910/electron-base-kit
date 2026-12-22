# 开机自启

用户装了应用，希望开机自动跑起来，比如常驻托盘的工具、收消息的客户端。Electron 的 `app.setLoginItemSettings` 只支持 macOS 和 Windows；Linux 要自己往 `~/.config/autostart` 写 `.desktop` 文件；开发模式下调它还会把 Electron 可执行文件写进登录项。

这份文档定义本包怎么包一层。

## 接口

可选能力，`features.autolaunch` 打开后生效，只在主进程调用，渲染进程通过 IPC 转发：

```ts
import { autolaunch } from '@thirty-coder/electron-base-kit'

autolaunch.isEnabled()   // 当前是否已设为开机自启
autolaunch.enable()      // 开启，成功返回 true
autolaunch.disable()     // 关闭，成功返回 true
autolaunch.set(true)     // 等同于 enable / disable
autolaunch.supported     // 当前平台是否支持
```

| 成员 | 说明 |
|---|---|
| `enable()` | 写入登录项，回读确认生效后返回 `true` |
| `disable()` | 移除登录项，确认移除后返回 `true` |
| `set(enabled)` | 按布尔值调 `enable` / `disable` |
| `isEnabled()` | 读当前状态。开发模式下也能读，只是不写入 |
| `supported` | `darwin` / `win32` / `linux` 为 `true`，其余 `false` |

能力没启用、平台不支持、开发模式（`app.isPackaged` 为 `false`）、底层抛错都记日志并返回 `false`，不抛错。

## 实现要点

- **开发模式不写入。** 开发时 `process.execPath` 是 `node_modules/electron` 里的可执行文件，写进登录项后开机会弹出一个没有业务代码的 Electron。`enable` / `disable` 在 `!app.isPackaged` 时直接返回 `false` 并记 warn
- **写入后回读。** macOS 13+ 需要用户在「系统设置 → 通用 → 登录项」里允许，`setLoginItemSettings` 不抛错但可能没生效；`enable` 调完立刻 `getLoginItemSettings()` 回读 `openAtLogin`，以回读结果为准
- **Linux 自己写 `.desktop`。** 路径 `$XDG_CONFIG_HOME/autostart/<appId>.desktop`，没设 `XDG_CONFIG_HOME` 用 `~/.config`。`Exec` 优先取 `APPIMAGE` 环境变量（AppImage 运行时 `process.execPath` 指向挂载目录里的临时文件，重启后路径就失效），否则用 `process.execPath`，含空格时按 Desktop Entry 规范加引号转义
- **不缓存状态。** 每次 `isEnabled` 都读系统或文件，用户在系统设置里手动关掉也能反映出来

## 平台差异

| 平台 | 表现 |
|---|---|
| macOS | 走 `SMAppService`（Electron 45），应用需要是打包后的 `.app`，建议放「应用程序」目录。macOS 13+ 首次开启后系统可能要求用户确认，`status` 为 `requires-approval`，此时 `enable` 返回 `false` |
| Windows | 写注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`，路径指向当前安装位置的 exe。用户可在「任务管理器 → 启动应用」里禁用，禁用后 `isEnabled` 返回 `false` |
| Linux | 写 `autostart/*.desktop`。GNOME / KDE / XFCE 都认这个目录；精简桌面环境（只有窗口管理器）不会读取，属于桌面环境行为 |

## 日志

走 `logger.child('autolaunch')`：

```
2026-12-22 13:00:00.000 INFO  [autolaunch] 已开启开机自启
2026-12-22 13:00:01.000 INFO  [autolaunch] 已关闭开机自启
2026-12-22 13:00:02.000 WARN  [autolaunch] 开发模式下不写入开机自启，打包后生效
2026-12-22 13:00:03.000 WARN  [autolaunch] 开机自启未生效，可能需要在系统设置里允许 {"status":"requires-approval"}
2026-12-22 13:00:04.000 WARN  [autolaunch] 开机自启能力未启用，features.autolaunch 为 false
```

## 不做什么

- **不做「启动时隐藏窗口」。** 开机自启后是显示主窗口还是最小化到托盘，属于业务逻辑：读 `settings` 里的标记，或看命令行参数自己决定
- **不支持传入自定义启动参数。** Windows 的 `args` 只影响注册项匹配，跨平台不一致；需要带参数启动就直接用 Electron 原生 API
- **不写系统级服务 / LaunchDaemon。** 只做当前用户的登录项，不需要管理员权限
- **不做开机自启的引导弹窗。** 什么时候问用户、怎么引导去系统设置，由业务界面决定
- **不监听系统设置变化。** 用户在系统设置里改了状态，下次调 `isEnabled` 才看得到

## 验收

未启用、开发模式跳过、平台不支持、macOS / Windows 回读、Linux 写删 `.desktop`、异常归一由 `pnpm test` 覆盖（`test/autolaunch.test.cjs`，用 electron 桩和临时 `XDG_CONFIG_HOME`）。

真机要重启系统验证，需要手动验证：

### 1. 开启与状态

模板选上 autolaunch 生成项目，`pnpm dev`。

- 首页「开机自启」显示未开启
- 点开启按钮：开发模式下返回失败，页面提示未开启，日志有 `WARN [autolaunch] 开发模式下不写入开机自启`

### 2. 打包后开启（macOS）

`pnpm build:mac`，把生成的 `.app` 拖到「应用程序」，打开。

1. 首页点开启
2. 打开「系统设置 → 通用 → 登录项与扩展」

- 应用出现在登录项列表里，首页显示已开启
- 如果系统弹出确认，允许后重启应用，首页仍是已开启
- 重启电脑登录后应用自动启动

### 3. 打包后开启（Windows）

`pnpm build:win` 安装后打开。

1. 首页点开启
2. 打开「任务管理器 → 启动应用」

- 应用出现在列表里且状态为已启用
- 重启电脑登录后应用自动启动

### 4. 关闭

打包后首页点关闭。

- macOS 登录项列表里消失 / Windows 启动应用列表里变为已禁用
- 重启电脑后不再自动启动
- 日志有 `INFO [autolaunch] 已关闭开机自启`

### 5. Linux（可选）

打包成 AppImage 运行，开启后检查：

- `~/.config/autostart/<appId>.desktop` 存在，`Exec=` 指向 AppImage 文件本身而不是临时挂载路径
- 关闭后文件被删除
