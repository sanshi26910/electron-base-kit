# 崩溃捕获

Electron 应用崩了，默认表现是：窗口白屏、进程消失、什么都没有。用户只会说「打不开了」，你手上没有任何线索。

这份文档定义本包怎么把崩溃现场写进日志，以及交给业务什么。

## 接口

常开，`bootstrap` 里自动初始化。不订阅也有日志，订阅是为了在崩溃时做点什么（弹窗、上报、重载）。

```ts
import { app } from 'electron'
import { bootstrap, crash } from '@thirty-coder/electron-base-kit'
import config from '../app.config.json'

app.whenReady().then(() => {
  if (!bootstrap(config)) return

  crash.onCrash((report) => {
    // 弹窗、上报、重载页面，业务自己决定
  })
})
```

| 方法 | 说明 |
|---|---|
| `onCrash(listener)` | 订阅崩溃报告，返回取消函数 |

报告结构：

```ts
export interface CrashReport {
  source: 'uncaughtException' | 'unhandledRejection' | 'renderer' | 'child' | 'preload'
  /** 具体原因，取自 Electron 的 reason，主进程事件里是自己填的 */
  reason: string
  /** 渲染进程崩溃时是页面地址 */
  url?: string
  /** 子进程类型：GPU / Utility / Zygote 等 */
  processType?: string
  /** Utility 进程的具体名字，如 Network Service、Audio Service */
  processName?: string
  exitCode?: number
  error?: Error
  /** 时间戳，毫秒 */
  at: number
}
```

## 捕获了什么

| 来源 | 事件 | 日志级别 | 触发 `onCrash` |
|---|---|---|---|
| 主进程未捕获异常 | `process.on('uncaughtException')` | error | 是 |
| 未处理的 Promise 拒绝 | `process.on('unhandledRejection')` | error | 是 |
| 渲染进程消失 | `app.on('render-process-gone')` | error | 是，`clean-exit` 除外 |
| 子进程消失 | `app.on('child-process-gone')` | warn | 否 |
| preload 脚本报错 | `webContents.on('preload-error')` | error | 是 |

`preload-error` 单独列出来，是因为它最难查：preload 一挂，`window.api` 就是 `undefined`，页面看着正常但所有能力都失效，控制台还可能什么都不报。

`render-process-gone` 的 `reason` 有七种取值，`clean-exit`（正常关窗口）不算崩溃，只记 debug。其余全部算。

## 三个决定

### 一、`uncaughtException` 之后退出，`unhandledRejection` 只在启动期退出

未捕获异常发生后，主进程的栈和状态已经不可信，继续跑可能写坏数据。所以记录完就 `app.exit(1)`。

用 `app.exit(1)` 不用 `app.quit()`：`quit` 会走 `before-quit`、`window-all-closed` 这些钩子，那些钩子里可能又崩一次，卡死在退出流程里。`exit` 直接结束进程。

开发模式不退出——改代码时崩一次就丢窗口、DevTools 也没了，没法调试。日志照样写。

`unhandledRejection` 分两段。**运行期**一律不退出——Promise 忘了 catch 大多不致命，退出了反而让业务没法跑。**启动期**（第一个窗口建出来之前）按 `exitOnUncaught` 处理，打包后直接 `app.exit(1)`：这时候应用根本没装配完，窗口不会出现，留一个没有界面的进程没有任何意义，用户看到的是「双击没反应」。

「启动完成」以 `browser-window-created` 为界，不需要业务手动标记。

### 二、子进程崩溃不触发 `onCrash`

GPU 进程崩溃后 Chromium 自己会重启，应用通常感知不到。业务拿到这个报告也没有可执行的动作，只会写一堆空分支。

所以子进程崩溃只写日志（warn 级别），不通知业务。排查「界面闪烁」「花屏」这类问题时翻日志能看到。

### 三、不自动重载崩溃的页面

崩溃后窗口是白屏，重载一下看起来合理。但如果是必崩的代码路径，就会变成「崩 → 重载 → 崩」的死循环，用户看到的是疯狂闪烁。

交业务在 `onCrash` 里判断，加个重试计数再 `reload()`。

## 防递归

两个地方必须防，否则崩溃处理本身会把进程拖死。

**回调里抛错。** `onCrash` 的 listener 在 `uncaughtException` 的处理函数里执行，listener 一抛就再次进入同一个处理函数，无限递归。所以调用 listener 时逐个 `try/catch`，抛错只记一条 error。

**同一类事件重复触发。** `uncaughtException` 可能连续来。用一个标志位记住「已经在处理崩溃了」，第二次进入直接 `app.exit(1)`，不再写日志、不再调回调。

## 日志

全部走 `logger.child('crash')`，和业务日志落在同一个文件里，`exportTo` 导出时一起带走。所有事件共用一个 `[crash]` 标签，靠 `source` 字段区分来源。

```
2026-12-10 14:30:01.123 ERROR [crash] 渲染进程消失 {"reason":"crashed","exitCode":139,"url":"file:///app/out/renderer/index.html"}
2026-12-10 14:30:05.456 ERROR [crash] 未捕获异常 Error: boom
    at Object.<anonymous> (/app/out/main/main.js:12:9)
    at Module._compile (node:internal/modules/cjs/loader:1356:14)
```

主进程异常的堆栈由 logger 展开（`formatExtra` 已处理 `Error`），不用自己拼。

logger 用 `appendFileSync` 同步写，崩溃前最后一条一定在文件里。这也是崩溃捕获必须排在 logger 之后初始化的原因——`bootstrap` 里的顺序已经是这样。

## 配置

```json
{
  "crash": {
    "exitOnUncaught": true
  }
}
```

| 字段 | 默认 | 说明 |
|---|---|---|
| `exitOnUncaught` | 打包后 `true`，开发 `false` | 主进程未捕获异常后是否 `app.exit(1)` |

只有一个字段，因为其余行为都没有合理的可调空间。

## 不做什么

- **不生成 minidump。** `crashReporter.start()` 那套产出的是二进制 dump，得有 symbol server 才能解析，小项目用不上。要接的话在 `bootstrap` 之前自己调 `crashReporter.start()`
- **不上传崩溃报告。** 没有后端。业务在 `onCrash` 里自己传
- **不捕获渲染进程的 JS 异常。** 页面里 `throw` 的错误走 `window.onerror`，主进程收不到。要抓得在 renderer 里自己加
- **不捕获 bootstrap 之前的崩溃。** 监听器在 `bootstrap` 里装。`app.config.json` 解析失败这类早期问题，业务自己 `try/catch`
- **不做「上次异常退出」检测。** 需要往磁盘写标记、启动时读，属于业务
- **不弹窗。** 弹什么、什么时候弹由业务定，本包只给报告

## 验收

### 1. 主进程未捕获异常

`electron/main.ts` 里加：

```ts
setTimeout(() => {
  throw new Error('test uncaught')
}, 3000)
```

- 日志里有 `ERROR [crash] 未捕获异常 Error: test uncaught`，带完整堆栈
- 开发模式下应用不退出，终端也能看到
- 打包后应用退出，`echo $?` 是 `1`（macOS / Linux）

### 2. 未处理的 Promise 拒绝

窗口出来之后，在 DevTools 或主进程里制造：

```ts
Promise.reject(new Error('test rejection'))
```

- 日志里有 `ERROR [crash] 未处理的 Promise 拒绝`
- 应用继续运行

再试启动期：把 `Promise.reject(...)` 放在 `bootstrap` 之后、`createWindow` 之前。

- 打包后：进程退出，退出码 `1`，日志有记录
- 开发模式：不退出（`exitOnUncaught` 默认 `app.isPackaged`），终端有红字

### 3. 渲染进程崩溃

主进程里调 `forcefullyCrashRenderer()`，比在页面里制造崩溃可靠：

```ts
setTimeout(() => {
  win.webContents.forcefullyCrashRenderer()
}, 3000)
```

- 日志里有 `ERROR [crash] 渲染进程消失`，`reason` 是 `crashed`
- `report.url` 是当前页面地址
- 窗口白屏（本包不自动重载）

### 4. preload 报错

`electron/preload.ts` 第一行加：

```ts
throw new Error('test preload')
```

- 日志里有 `ERROR [crash] preload 脚本报错`，带 preload 文件路径
- 页面里 `window.api` 是 `undefined`

### 5. 子进程崩溃

没有稳定的主动触发方式，只能被动观察。虚拟机上 GPU 崩溃比较常见，日志里会出现 `WARN [crash] 子进程消失`，`processType` 是 `GPU`。

这条主要验证「不触发 `onCrash`」——订阅了也收不到。

### 6. 回调抛错不递归

```ts
crash.onCrash(() => {
  throw new Error('listener boom')
})
```

再触发第 1 条。

- 日志里有一到两条 `ERROR [crash]` 记录
- 进程正常退出，没有卡死、没有堆栈刷屏

### 7. 正常关窗口不算崩溃

关掉窗口。

- 日志里没有 error 级别的 crash 记录
- `onCrash` 不触发
