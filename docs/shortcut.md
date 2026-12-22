# 全局快捷键

应用缩在后台、窗口最小化了，还想让用户按一下就回来或者直接触发某个动作。Electron 的 `globalShortcut` 能注册系统级快捷键，但注册失败只返回 `false`，不告诉你是被别的应用占了还是写法不对；回调抛错也没人接。

这份文档定义本包怎么包一层。

## 接口

可选能力，`features.shortcut` 打开后 `bootstrap` 初始化，退出时自动注销全部已注册快捷键。主进程注册：

```ts
import { shortcut } from '@thirty-coder/electron-base-kit'

shortcut.register('CommandOrControl+Alt+Space', () => {
  focusWindow('main')
})

shortcut.isRegistered('CommandOrControl+Alt+Space')  // true
shortcut.unregister('CommandOrControl+Alt+Space')
shortcut.unregisterAll()
```

| 方法 | 说明 |
|---|---|
| `register(accelerator, handler)` | 注册，成功返回 `true`。能力没开、写法不合法、本包已注册、被别的应用占用、底层抛错都返回 `false` 并记日志 |
| `unregister(accelerator)` | 注销，没注册过时忽略 |
| `unregisterAll()` | 注销本包注册的全部快捷键 |
| `isRegistered(accelerator)` | 当前是否注册成功 |

`accelerator` 是 Electron 的 Accelerator 字符串，比如 `CommandOrControl+Shift+Y`、`Alt+F1`。`CommandOrControl` 在 macOS 是 Command，其他平台是 Ctrl。

`handler` 无参数，同步抛错会被接住记一条 error，不会影响快捷键本身。

## 实现要点

- **只在注册成功后记入内部表。** 重复注册同一个快捷键返回 `false` 并记 warn，不覆盖原回调
- **`bootstrap` 里挂 `will-quit` 自动 `unregisterAll`。** 进程退出时系统会回收，但显式注销能避免开发热重载时旧进程占着不放
- **注册必须在 `app.whenReady()` 之后。** `bootstrap` 就是在这个时机调的，提前调直接返回 `false` 并记 error
- **快捷键格式错误不抛错。** 底层抛出的异常归一成 `false` + error 日志，业务在启动流程里调不会把应用带崩

## 平台差异

| 平台 | 表现 |
|---|---|
| macOS | 普通按键无需授权。媒体键（播放/暂停等）需要在「系统设置 → 隐私与安全性 → 辅助功能」里勾选本应用，否则注册失败 |
| Windows | 注册失败一般是被其他应用占用（输入法、聊天软件常见），换一个组合即可 |
| Linux | 只有 X11 可用；Wayland 下 `register` 直接返回 `false`，需要业务降级成应用内快捷键 |

## 日志

走 `logger.child('shortcut')`：

```
2026-12-22 10:00:00.000 INFO  [shortcut] 快捷键已注册 {"accelerator":"CommandOrControl+Alt+Space"}
2026-12-22 10:00:01.000 WARN  [shortcut] 快捷键注册失败，可能被其他应用占用 {"accelerator":"CommandOrControl+Alt+Space"}
2026-12-22 10:00:02.000 ERROR [shortcut] 快捷键回调抛错 Error: boom
2026-12-22 10:00:03.000 WARN  [shortcut] 快捷键能力未启用，features.shortcut 为 false
```

## 不做什么

- **不做快捷键录制界面。** 要用户自定义快捷键，界面自己录、校验格式，再把 Accelerator 字符串传给 `register`
- **不做快捷键与菜单项的绑定。** 应用内菜单快捷键用 `Menu` 的 `accelerator`，不走系统级注册
- **不做冲突时的自动换键。** 注册失败返回 `false`，换什么组合是业务决定
- **不持久化已注册列表。** 每次启动由业务代码重新注册，配置从 `settings` 读
- **不做长按、双击、组合序列。** Electron 只支持单次按下，复杂手势要自己监听后判断
- **不监听 Wayland 下的替代方案。** 平台限制，需要就降级到应用内快捷键

## 验收

未启用、空参数、重复注册、被占用、回调异常隔离、注销与退出清理由 `pnpm test` 覆盖（`test/shortcut.test.cjs`，用 electron 桩）。

真机要按下去看系统是否响应，需要手动验证：

### 1. 注册并触发

模板选上 shortcut 生成项目，`pnpm dev`，首页显示「全局快捷键 CommandOrControl+Alt+Space：已注册」。

- 最小化或关掉主窗口
- 按 `CommandOrControl+Alt+Space`（macOS 是 ⌘⌥空格，Windows / Linux 是 Ctrl+Alt+空格）

- 主窗口回到前台并获得焦点
- 日志有 `INFO [shortcut] 快捷键已注册`

### 2. 冲突检测

先启动模板项目，再启动另一个也注册了同一组合的应用（或改模板里换一个已被占用的组合，比如输入法切换键）。

- 启动日志有 `WARN [shortcut] 快捷键注册失败`
- 应用照常启动，不崩
- 首页显示「未注册」
- 按组合键触发的是先注册的那个应用

### 3. 退出释放

启动模板项目并确认快捷键可用，然后退出应用。

- 退出后再按该组合键不再唤起应用（说明 `will-quit` 注销生效，也没留下占用）
- 立即重新启动模板项目，快捷键仍能正常注册

### 4. 平台限制（按需）

- macOS：把组合换成媒体键 `MediaPlayPause`，未授权时注册失败并记 warn
- Linux（Wayland 会话）：`register` 返回 `false`，日志有 warn，应用不崩
