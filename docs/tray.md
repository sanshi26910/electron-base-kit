# 系统托盘

关掉主窗口后应用要还能用，就得有个托盘图标：右键菜单里能重新打开窗口、退出应用，任务栏不占地方。

这份文档定义本包怎么封装托盘：创建、菜单、未读角标、点击行为。

## 接口

可选能力，`features.tray` 打开后生效，`bootstrap` 只做启用标记和退出清理，图标由业务传：

```ts
import { tray } from '@thirty-coder/electron-base-kit'

tray.create({
  icon: join(__dirname, '../../resources/tray.png'),
  tooltip: 'My App',
  menu: [
    { label: '显示主窗口', click: () => focusWindow('main') },
    { type: 'separator' },
    { label: '退出', click: () => app.quit() },
  ],
})

tray.setMenu([...])      // 换菜单，比如语言切换后
tray.setBadge(3)         // 未读角标
tray.setTooltip('忙碌中')
tray.destroy()           // 主动移除图标
tray.isCreated           // 当前有没有托盘
```

| 方法 | 说明 |
|---|---|
| `create(options)` | 创建托盘，成功返回 `true`。已创建、图标读不到、能力没启用都返回 `false` |
| `setMenu(items)` | 替换右键菜单。托盘不存在时忽略 |
| `setBadge(count)` | 未读数量，`0` 清除，负数按 `0` |
| `setTooltip(text)` | 鼠标悬停提示 |
| `destroy()` | 销毁托盘，可再次 `create` |
| `isCreated` | 布尔值 |

`TrayOptions`：

| 字段 | 说明 |
|---|---|
| `icon` | 图标绝对路径，png / ico。读不到（文件不存在、空图）记 error，`create` 返回 `false` |
| `tooltip` | 悬停提示，默认 `app.getName()` |
| `menu` | 右键菜单，不传用默认菜单：`显示主窗口` / 分隔线 / `退出` |
| `onClick` | 左键点击回调。不传默认 `focusWindow('main')`；传 `null` 不响应 |

## 菜单

`TrayMenuItem` 是 Electron 菜单项的裁剪版：

```ts
export interface TrayMenuItem {
  label?: string
  type?: 'normal' | 'separator' | 'checkbox' | 'radio'
  checked?: boolean
  enabled?: boolean
  visible?: boolean
  click?: () => void
  submenu?: TrayMenuItem[]
}
```

- `click` 回调里的异常会被接住记一条 error 日志，不会影响托盘本身
- 每次 `setMenu` 都重新 `Menu.buildFromTemplate`，复选框的 `checked` 变化要重新传一次菜单才刷新
- 不支持 `role`、`accelerator`、图标：托盘菜单用不到，要自定义直接拿 Electron 原生 API

默认菜单里「退出」调 `app.quit()`，不走 `destroy`；「显示主窗口」调 `focusWindow('main')`，窗口已经关掉时什么都不做。

## 未读角标

`setBadge(count)` 的表现在平台不同：

| 平台 | 表现 |
|---|---|
| macOS | Dock 图标角标（`app.dock.setBadge`），`0` 清除 |
| Windows / Linux | 没有系统级角标接口，拼进悬停提示：`My App (3)` |

不做「图标上叠红点」——主进程没有画布，叠图要引入图片处理依赖或预生成一堆图标，收益不值。

## 平台差异

- 左键点击：Windows / macOS 派发 `click` 事件；部分 Linux 桌面环境（AppIndicator 模式）不派发，用户只能走右键菜单。需要点击行为的场景保证菜单里也有对应入口
- 图标尺寸：Windows 用 16×16 或 32×32 的 `.ico` / `.png`，macOS 用 16×16 / 32×32 的模板图（文件名带 `Template` 会自动适配深浅色菜单栏）
- 打包后图标要跟着产物走：`electron-builder.yml` 的 `files` 里包含图标所在目录，路径用 `__dirname` 相对定位

## 日志

走 `logger.child('tray')`：

```
2026-12-21 18:30:00.000 INFO  [tray] 托盘已创建 {"icon":"/app/resources/tray.png"}
2026-12-21 18:30:05.000 WARN  [tray] 托盘已创建，先 destroy 再重建
2026-12-21 18:30:06.000 ERROR [tray] 托盘图标不存在或无法读取 {"icon":"/app/resources/missing.png"}
2026-12-21 18:31:00.000 INFO  [tray] 托盘已销毁
```

## 不做什么

- **不做「关窗口最小化到托盘」。** 拦 `close` 事件藏窗口是业务逻辑，每个产品行为不一样（有的要提示、有的只隐藏一次）
- **不做气泡通知。** 用通知能力
- **不画带数字的托盘图标。** 见「未读角标」
- **不自动创建托盘。** 图标路径只有业务知道，必须显式调 `create`
- **不处理托盘图标的深浅色主题切换。** 交给系统模板图机制或业务自己换图标
- **不做多托盘。** 一个应用一个托盘，需要多个自己用 Electron 原生 API

## 验收

创建、默认菜单、自定义菜单、点击回调隔离、角标、销毁重建由 `pnpm test` 覆盖（`test/tray.test.cjs`，用 electron 桩）。

真机要看托盘图标和菜单的渲染，需要手动验证：

### 1. 托盘图标

模板里选上 tray 生成项目，`pnpm dev`。

- 菜单栏 / 系统托盘出现图标
- 悬停显示应用名
- 右键弹出菜单：显示主窗口 / 分隔线 / 退出

### 2. 显示主窗口

关掉主窗口（macOS 上 Cmd+W，Windows 上点关闭），右键托盘点「显示主窗口」。

- 主窗口重新出现并聚焦

### 3. 左键点击

点托盘图标左键（Linux 部分桌面环境不支持，可跳过）。

- 主窗口显示并聚焦

### 4. 退出

右键托盘点「退出」。

- 应用完全退出，托盘图标消失

### 5. 未读角标

在 `electron/modules/tray.ts` 里临时调 `tray.setBadge(3)`。

- macOS：Dock 图标右上角出现数字 3
- Windows / Linux：悬停提示变成 `应用名 (3)`
- 再调 `tray.setBadge(0)`：角标消失

### 6. 图标缺失

把 `icon` 改成不存在的路径重启。

- 应用照常启动，不崩
- 日志有 `ERROR [tray] 托盘图标不存在或无法读取`
