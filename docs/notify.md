# 系统通知

订单来了、后台任务跑完了、有新消息，得让用户从别的窗口切回来。Electron 的 `Notification` 在三个平台上都能弹原生通知，但有几个坑：Windows 要设 AppUserModelID 才显示、实例不保留引用会被 GC 导致点击回调不触发、点击事件没有业务标识。

这份文档定义本包怎么包一层。

## 接口

可选能力，`features.notify` 打开后 `bootstrap` 初始化。主进程发通知，点击回调也在主进程：

```ts
import { notify } from '@thirty-coder/electron-base-kit'

notify.show({ id: 'order-123', title: '新订单', body: '订单 A123 已付款' })

notify.onClick(({ id }) => {
  focusWindow('main')
  // 按 id 路由到具体页面
})
```

| 成员 | 说明 |
|---|---|
| `show(options)` | 弹通知，成功返回 `true`。能力没开、标题为空、平台不支持、底层抛错都返回 `false` 并记日志 |
| `onClick(listener)` | 点击回调，收到 `{ id }`，返回取消函数 |
| `supported` | 当前平台是否支持系统通知 |

`NotifyOptions`：

| 字段 | 说明 |
|---|---|
| `title` | 必填，空标题直接返回 `false` |
| `body` | 正文，可省略 |
| `id` | 业务标识，原样带回给 `onClick`，比如订单号 |
| `icon` | 图标绝对路径 |
| `silent` | 静音，不播提示音 |

多个 `onClick` 订阅者都收到同一个事件。回调里同步抛错或返回 rejected Promise 都会被接住记 error，不影响其他订阅者。

## 实现要点

- **保留实例引用。** 通知对象不保留引用会被 GC 回收，`click` 事件就不会触发。本包在 `show` 之后把实例放进集合，`click` / `close` / `failed` 时移除
- **Windows 设 AppUserModelID。** `initNotify` 在 `win32` 上调 `app.setAppUserModelId(config.appId)`，不设的话打包后通知不显示。开发模式可能仍不弹，属于 Electron 在 Windows 上的已知行为
- **不用 `Notification` 的 `timeoutType`、`urgency` 这些平台特有选项。** 三个平台表现不一致，要调直接拿 Electron 原生 API

## 平台差异

| 平台 | 表现 |
|---|---|
| macOS | 走通知中心，需要用户在系统设置里允许本应用发通知；未签名应用可能不显示 |
| Windows | 走系统 Toast，必须设 AppUserModelID；装了 Focus Assist 时不弹 |
| Linux | 依赖桌面环境的通知服务（libnotify），没有的话 `Notification.isSupported()` 为 `false` |

## 日志

走 `logger.child('notify')`：

```
2026-12-21 19:00:00.000 INFO  [notify] 发送通知 {"title":"新订单","id":"order-123"}
2026-12-21 19:00:01.000 ERROR [notify] onClick 回调抛错 Error: boom
2026-12-21 19:00:02.000 WARN  [notify] 当前平台不支持系统通知
```

## 不做什么

- **不做通知权限申请。** 系统权限由 Electron 和操作系统管，没有统一 API
- **不做通知中心、历史记录。** 业务要留痕自己记
- **不做分组、替换同 id 通知。** 要更新同一条通知直接用 Electron 原生 `Notification`
- **不自动聚焦窗口。** 点击后要不要唤起窗口、跳哪个页面由业务在 `onClick` 里决定
- **不做定时通知。** 到点再调 `show`
- **不支持自定义按钮和回复输入。** macOS / Windows 有 action / reply 事件，跨平台一致性差，需要就用原生 API

## 验收

发送参数、点击回调、异常隔离、不支持平台、Windows AppUserModelID 由 `pnpm test` 覆盖（`test/notify.test.cjs`，用 electron 桩）。

真机弹窗要手动验证：

### 1. 发送通知

模板选上 notify 生成项目，`pnpm dev`，首页点「发送测试通知」。

- 系统弹出通知，标题「测试通知」，正文是模板里写的文案
- 日志有 `INFO [notify] 发送通知`

### 2. 点击回调

点通知本体。

- 主窗口被唤起并聚焦
- 页面上显示「点击了通知：test」

### 3. 静音

把 `silent: true` 加到 `show` 的参数里再发一次。

- 没有提示音

### 4. 打包后（Windows）

`pnpm build:win` 安装后发通知。

- 正常弹出（验证 AppUserModelID 生效）

### 5. 不支持通知的桌面环境（Linux）

在没有通知服务的环境下启动。

- `notify.supported` 为 `false`
- `show` 返回 `false`，日志有 warn，应用不崩
