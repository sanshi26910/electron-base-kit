# 窗口管理

每个 Electron 项目都要手写 `new BrowserWindow`，还要自己处理这些事：窗口上次开在哪、多大；用户拔掉副屏后窗口跑到屏幕外；启动时白屏闪一下。这段代码每个项目抄一遍，抄错一次就是用户投诉。

这份文档定义本包怎么创建窗口。

## 现状

`settings` 已经在 `bootstrap` 里初始化。窗口管理不同——它必须由业务主动调用才会生效，升级包不会自动改变现有窗口代码。

## 接口

```ts
import { bootstrap, createWindow } from '@thirty-coder/electron-base-kit'
import { join } from 'node:path'

app.whenReady().then(() => {
  if (!bootstrap(config)) return

  const win = createWindow({
    preload: join(__dirname, '../preload/preload.js'),
    renderer: join(__dirname, '../renderer/index.html'),
  })
})
```

| 参数 | 必填 | 说明 |
|---|---|---|
| `preload` | 是 | preload 脚本绝对路径 |
| `renderer` | 是 | 生产环境入口，绝对路径 |
| `id` | 否 | 窗口标识，默认 `main`。决定记忆数据存在哪个键下 |
| `width` `height` `minWidth` `minHeight` | 否 | 不传用 `app.config.json` 的 `window` |
| `remember` `ensureVisible` | 否 | 不传用 `app.config.json` 的 `window` |

尺寸和开关默认从 `app.config.json` 的 `window` 读，只有需要和主窗口不同的窗口才在参数里覆盖。

`window` 配置新增两个字段：

```json
{
  "window": {
    "width": 1200,
    "height": 800,
    "minWidth": 900,
    "minHeight": 600,
    "remember": true,
    "ensureVisible": true
  }
}
```

| 字段 | 默认 | 说明 |
|---|---|---|
| `remember` | `true` | 记忆位置和尺寸 |
| `ensureVisible` | `true` | 窗口跑到屏幕外时拉回来 |

`preload`、`renderer` 只能由业务传，因为本包装在 `node_modules` 里，拿不到业务的目录结构。

返回值和 `new BrowserWindow()` 一样，是 `BrowserWindow` 实例。

## 多窗口

每个窗口一个 `id`，记忆数据按 `id` 分开存：

```ts
const main = createWindow({ preload, renderer })

const settingsWin = createWindow({
  id: 'settings',
  preload,
  renderer: join(__dirname, '../renderer/settings.html'),
  width: 640,
  height: 480,
  minWidth: 640,
  minHeight: 480,
  remember: false,
})
```

主窗口存 `window.main.bounds`，设置窗存 `window.settings.bounds`，互不覆盖。

`id` 必须唯一。两个窗口用同一个 `id` 会互相覆盖，和单窗口没区别。

`remember: false` 的窗口不读也不写记忆数据，适合设置窗这种每次都固定居中的。

## 创建流程

1. 有记忆数据就先用记忆的 bounds，没有就用配置的宽高
2. 校验 bounds 可见性（见下）
3. 创建窗口，`show: false`，`backgroundColor: '#ffffff'`
4. 上次是最大化状态就 `maximize()`
5. `ready-to-show` 后再 `show()`
6. 加载内容：有 `process.env.ELECTRON_RENDERER_URL` 用 `loadURL`，否则 `loadFile(renderer)`

`show: false` + `ready-to-show` 是为了不白屏。`backgroundColor` 是兜底，防止极端情况下露白。

没有记忆数据时用 `center: true` 居中。

## 多屏适配

`ensureVisible` 为 true 时生效。

启动时用保存的 bounds 和所有屏幕的 `workArea` 求交集，取交集最大的那块：

- 交集面积 < 窗口面积的 30% → 判定为不可见，改用主屏 `workArea` 居中，宽高裁剪到不超过主屏
- 交集够大但窗口超出该屏 → 平移到屏幕内，宽高裁剪到 `workArea`
- 裁剪后小于 `minWidth` / `minHeight` 时，以 `workArea` 尺寸为准（屏幕比最小尺寸还小时，最小尺寸失效）

运行时也监听：`display-removed`、`display-metrics-changed` 触发后重新校验，窗口不在可见区域就拉回主屏。拔掉副屏不用重启。

## 记忆

每个窗口两个键，`<id>` 是窗口标识：

```json
{
  "window.main.bounds": { "x": 100, "y": 80, "width": 1440, "height": 900 },
  "window.main.maximized": false,
  "window.settings.bounds": { "x": 640, "y": 360, "width": 640, "height": 480 }
}
```

写入时机：

- 窗口显示后先记一次初始位置，业务不拖窗口也能在 `settings.json` 里看到这条记录
- `move` / `resize` 事件，300ms 防抖
- 窗口 `close` 时立即写一次，不等防抖
- `maximize` / `unmaximize` 时写 `maximized`

`before-quit` 和 `will-quit` 各落盘一次。`before-quit` 早于窗口 `close`，只挂它的话，退出时窗口最后写入的位置会丢。

最大化、最小化、全屏状态下**不写 bounds**，否则记住的是那些状态下的尺寸，还原后窗口就变形了。

`remember: false` 时不读也不写，并在创建窗口时清掉该 `id` 已有的记忆数据，避免关掉开关后旧位置还留着。

## 不做什么

- 不做窗口清单管理。本包不记录开了几个窗口，也不负责在退出时逐个关闭，业务自己持有引用
- 不做自定义标题栏、无边框窗口
- 不记忆全屏状态，全屏退出后回到窗口态
- 不做窗口动画、透明度、置顶
- 不恢复窗口的滚动位置、缩放比例，那是渲染进程的事

## 验收

窗口行为要真跑起来才看得见，这部分不进自动化测试。在 `electron-base` 仓库的 `.demo` 里做：

```bash
cd ~/Documents/ai-workspace/electron-base
pnpm demo
cd .demo && pnpm i && pnpm dev
```

清空数据用：

```bash
rm -f ~/Library/Application\ Support/demo/settings.json
```

### 1. 首次启动

清空 settings.json，`pnpm dev`。

- 窗口 1200x800，屏幕居中
- 启动过程不闪白
- `settings.json` 里出现 `window.main.bounds`

### 2. 记忆尺寸

拖右下角改成大约 1000x700，关闭应用，重启。

- 窗口是 1000x700 左右，不是 1200x800

### 3. 记忆位置

把窗口拖到屏幕右下角，关闭，重启。

- 窗口回到右下角原位

### 4. 最大化记忆

把窗口还原成 1000x700，最大化，关闭，重启。

- 启动就是最大化
- 点还原，窗口回到 1000x700，不是最大化时的尺寸

### 5. 多屏

需要外接显示器。

- 拖到副屏，关闭，重启 → 窗口在副屏原位
- 拔掉副屏，重启 → 窗口在主屏，完全可见，尺寸不超过主屏

### 6. 运行中拔屏

窗口在副屏，不关应用，直接拔掉副屏。

- 窗口立刻回到主屏可见区域，不需要重启

### 7. 脏数据自愈

手动把 `settings.json` 改成：

```json
{ "window.main.bounds": { "x": -99999, "y": -99999, "width": 1200, "height": 800 } }
```

重启。

- 窗口在主屏居中，能看见
- 应用不崩

再改成 `"width": 99999`，重启。

- 窗口宽度不超过屏幕，能看见

### 8. 最小尺寸

拖窗口到小于 900x600。

- 拖不动，被限制在 900x600

### 9. 关闭开关

`app.config.json` 里 `window.remember` 改成 `false`，重启两次。

- 两次都是 1200x800 居中
- `settings.json` 里没有 `window.main.bounds` 和 `window.main.maximized`，启动时被清掉了

**测完改回 `true`**，否则后面几条都看不到记忆数据。

### 10. 多窗口

在 `main.ts` 里再开一个：

```ts
createWindow({
  id: 'second',
  preload: join(__dirname, '../preload/preload.js'),
  renderer: join(__dirname, '../renderer/index.html'),
  width: 600,
  height: 400,
})
```

- 两个窗口分别记录位置，`settings.json` 里有 `window.main.bounds` 和 `window.second.bounds`
- 把两个窗口拖到不同位置，关闭重启，各自回到原位，互不干扰
- 第二个窗口 600x400 起步，不受主窗口尺寸影响

### 11. 打包后

```bash
pnpm build:mac
```

打开 `release/` 里的应用，重复第 2、3 条。

- 行为和开发环境一致

## 后续

窗口引用由本包统一登记，用 `getWindow(id)` 取，托盘、单实例锁、自动更新都走它。`focusWindow(id)` 负责还原、显示、聚焦。
