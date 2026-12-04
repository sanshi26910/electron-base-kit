# 单实例锁

用户双击两次图标，开两个窗口，两个进程同时写 `settings.json`、同时抢同一个端口、同时弹更新提示。Electron 有现成 API，但要在对的时机调、还要处理「第二个进程把参数交给第一个」这件事，每次重写都容易漏掉「唤起已有窗口」这步。

这份文档定义本包怎么保证单实例。

## 接口

```ts
import { bootstrap, createWindow } from '@thirty-coder/electron-base-kit'

app.whenReady().then(() => {
  if (!bootstrap(config)) return   // 已有实例在跑，本进程正在退出

  createWindow({
    preload: join(__dirname, '../preload/preload.js'),
    renderer: join(__dirname, '../renderer/index.html'),
  })
})
```

`bootstrap` 返回 `boolean`：

| 返回值 | 含义 | 业务该做什么 |
|---|---|---|
| `true` | 本进程是主实例 | 继续建窗口 |
| `false` | 已有实例持锁，本进程已调 `app.quit()` | 直接 `return`，不要建窗口 |

窗口引用和唤起：

```ts
import { getWindow, focusWindow } from '@thirty-coder/electron-base-kit'

getWindow('main')          // BrowserWindow | undefined
focusWindow('main')        // 还原 + 显示 + 聚焦，返回是否找到。默认 main
```

`getWindow` 是托盘、自动更新这些能力要用的：拿到主窗口才能显示、隐藏、重启。`focusWindow` 供业务自己用，比如点托盘图标显示窗口。

## 行为

二次启动时按顺序发生：

1. 新进程调 `requestSingleInstanceLock()`，拿不到锁
2. 新进程立刻 `app.quit()`，退出码 0，不初始化任何能力、不建窗口
3. 主进程收到 `second-instance` 事件
4. 本包唤起 `main` 窗口：最小化则 `restore`，隐藏则 `show`，然后 `focus`

窗口已经被关闭（`getWindow` 返回 `undefined`）时不做任何事，不报错。要处理这种情况，业务自己加监听，Electron 允许多个监听器：

```ts
app.on('second-instance', () => {
  if (!getWindow('main')) createWindow({ preload, renderer })
})
```

## 调用时机

`bootstrap` 内部调 `requestSingleInstanceLock()`。它在 `app.whenReady()` 里，此时窗口还没创建，所以第二个实例不会闪一下窗口再退出。

前提是 `bootstrap` 必须在任何 `createWindow` 之前调用。模板已经这样写了，别调换顺序。

要改唤起的窗口，或者干脆不自动唤起，在 `bootstrap` 之前单独调：

```ts
import { acquireSingleInstance } from '@thirty-coder/electron-base-kit'

acquireSingleInstance({ windowId: 'main' })    // 默认值，可省
acquireSingleInstance({ windowId: false })     // 不唤起，业务自己处理
```

单独调过之后 `bootstrap` 里不会重复请求锁。

## 锁的范围

以 `app.getPath('userData')` 为界，Windows 上还要求可执行文件名相同。

这意味着开发时的 `npx electron .` 和打包后的 app 是两个不同的锁域（`productName` 和 userData 路径可能不同），可以同时运行，互不干扰。

想让同一份代码跑多个独立实例（多账号场景），启动前改 userData：

```ts
app.setPath('userData', join(app.getPath('userData'), 'profile-b'))
```

本包不做这个，业务需要时自己加。

## 平台差异

| 平台 | 双击图标 | 命令行启动 |
|---|---|---|
| Windows / Linux | 新进程，锁生效 | 锁生效 |
| macOS | 系统保证单实例，不产生新进程 | 系统机制被绕过，锁生效 |

macOS 上双击同一个 app 不会起第二个进程，是系统行为，测不出本包的作用。要验证得用命令行：

```bash
open -n /Applications/MyApp.app
```

## 不做什么

- 不解析 `argv`。命令行参数、deep link 的 URL 交给 deep link 能力处理，本项只负责唤起窗口
- 不封装 `additionalData`。需要跨进程传结构化数据时用 deep link
- 不做「第二个实例的参数转发给渲染进程」
- 不处理 macOS 的 `open-file` / `open-url`。那属于 deep link

## 验收

先 `pnpm build`，再用 `npx electron .` 测。dev 模式起两个会先撞 Vite 端口，测不出锁。

### 1. 只开一个

终端 A 跑 `npx electron .`，终端 B 再跑一次。

- 终端 B 立刻退出，退出码 `0`
- 只有一个窗口
- 终端 A 的窗口获得焦点

### 2. 最小化后唤起

主窗口最小化 → 再执行一次 `npx electron .`。

- 窗口从最小化还原
- 获得焦点
- 第二个进程退出

### 3. 隐藏后唤起

托盘把窗口 `hide()` 掉（或临时在代码里 `getWindow('main').hide()`）→ 再执行一次。

- 窗口重新显示并聚焦

### 4. 主窗口已关闭

macOS 上关掉窗口（app 还在运行）→ 再执行一次。

- 不崩溃，不报错
- 不新建窗口（本项不负责重建，业务自己监听 `second-instance`）

### 5. 不同 userData 可共存

```bash
npx electron . --user-data-dir=/tmp/profile-a
npx electron . --user-data-dir=/tmp/profile-b
```

两个都能起来，互不影响。

### 6. 打包后一致

`pnpm build:mac`（或对应平台）出来的应用，重复第 1、2 条。

macOS 上用 `open -n` 验证，双击测不出来。
