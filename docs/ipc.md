# IPC 契约

渲染进程调主进程，Electron 原生只给了 `ipcRenderer.invoke` 和 `ipcMain.handle`：通道名是裸字符串，handler 抛错后渲染进程收到的是 `Error invoking remote method 'x': Error: ...` 这样一串没法分类的文本，出问题也没有日志。

这份文档定义本包怎么把这条链路管起来。

## 分工先说清楚

`contextBridge` 不能暴露 Proxy，preload 里必须一个通道一个方法手写。所以：

- **本包管主进程侧**：注册、错误包装、日志、通道校验
- **preload 和类型契约归业务项目**：在 `shared/` 里定义，kit 不参与

期望的目录结构：

```
shared/ipc.ts        通道名 + 请求/响应类型，主进程和渲染进程共用
electron/preload.ts  一个通道一个方法，显式列出
renderer/bridge/     渲染进程调用的唯一入口
```

## 接口

```ts
import { ipc } from '@thirty-coder/electron-base-kit'

// 注册 invoke 通道
ipc.handle('order:list', async (payload: { page: number }) => {
  return await queryOrders(payload.page)
})

// 主进程向窗口推送
ipc.send('navigate', { path: '/order/123' })
```

| 方法 | 说明 |
|---|---|
| `handle(channel, handler)` | 注册 invoke 通道。重复注册抛错，通道名不合规抛错 |
| `remove(channel)` | 注销单个通道，测试和热重载用 |
| `send(channel, payload, windowId?)` | 向窗口推送，`windowId` 默认 `main`。窗口不存在时返回 `false` |

handler 签名是 `(payload, event) => Res | Promise<Res>`，返回业务数据就行，包装由本包做。

`ipc` 不需要初始化，随时可用。它没有全局状态要配，所以不占 `bootstrap` 的位置——但日志依赖 logger，想在启动阶段就看到 IPC 日志，`handle` 得在 `bootstrap` 之后调。

## 通道名

格式固定 `域:动作`，全小写，动作允许驼峰：

```
app:version
log:dir
order:list
order:detail
```

正则 `^[a-z][a-z0-9-]*:[a-zA-Z][a-zA-Z0-9-]*$`，不合规在注册时直接抛错。校验的意义不是好看，是防止同一个功能出现 `appVersion`、`app:version`、`app-version` 三种写法——这种错查起来最费时间。

重复注册也抛错，并且提示已存在的通道名。Electron 原生只会抛 `Attempted to register a second handler for 'x'`，看不出是哪个模块重复注册的。

## 结果信封

handler 的返回值统一包一层，渲染进程永远能判断成功还是失败：

```ts
export interface IpcResult<T> {
  ok: boolean
  data?: T
  error?: {
    message: string
    /** handler 抛出的错误上如果带 code 就带出来 */
    code?: string
  }
}
```

handler 抛错时，本包记一条 error 日志（含通道名、耗时、参数、完整堆栈），返回 `{ ok: false, error: { message, code } }`。

**不把堆栈传给渲染进程。** 堆栈里有绝对路径和内部结构，渲染进程不需要，日志里有就够了。

`message` 原样透出。所以业务抛错时写的文案会直接给用户看到，要么写人话，要么在 handler 里转成业务错误再抛。

抛的不是 `Error`（`throw '坏了'`、`throw { code: 1 }`）时，用 `String(err)` 当 message，`code` 取不到就不带。这种情况本该避免，但不能让崩溃发生在错误处理里。

要带业务错误码就在 Error 上挂：

```ts
const err = new Error('订单不存在') as Error & { code: string }
err.code = 'ORDER_NOT_FOUND'
throw err
```

渲染进程拿到的就是 `{ message: '订单不存在', code: 'ORDER_NOT_FOUND' }`。

## 日志

成功记 debug，失败记 error，都带参数：

```
2026-12-14 10:30:01.123 DEBUG [ipc] order:list 3ms {"page":1,"size":20}
2026-12-14 10:30:02.456 ERROR [ipc] order:detail 失败 12ms {"id":"A123"} Error: 订单不存在
    at queryOrder (/app/out/main/main.js:88:11)
```

耗时是排查「IPC 慢」的唯一线索，尤其是 handler 里有同步 IO 的时候。开发模式默认 debug 级别，这些都能看到；打包后默认 info，只留失败记录。

**参数完整落盘，不截断。** 没有参数的失败日志定位不到是哪个调用，等于白记。

参数由 `logger` 序列化：Error 展开成 `name: message` 加堆栈，其余 `JSON.stringify`，遇到循环引用或 BigInt 降级成 `String()`——记日志本身不会抛错。

所以别在参数里传大块内容（文件内容、base64），一条日志几 MB 会把文件撑爆。也不要把 token、密码放进参数，日志是明文且会通过 `exportTo` 导出发给客服。参数应该是「可记录」的东西。

## 主进程推送

`ipc.send` 给窗口推数据，配合 preload 里的订阅：

```ts
// main
ipc.send('navigate', { path: '/order/123' })

// preload
navigate: (callback: (payload: { path: string }) => void) => {
  const listener = (_event: unknown, payload: { path: string }) => callback(payload)
  ipcRenderer.on('navigate', listener)
  return () => ipcRenderer.removeListener('navigate', listener)
}
```

返回取消函数很重要。不取消的话，Vue 组件卸载后回调还在，改一个页面报一堆错。

`ipc.send` 在窗口还没创建或已销毁时返回 `false` 并记一条 debug，不抛错——推送是尽力而为，冷启动阶段丢一条不该让应用崩。

推送通道**不校验** `域:动作` 格式。`ipc.send('navigate', ...)` 这种单词就够了——推送是单向的，没有 handler 抢注的问题，撞名风险低。团队想统一风格可以自己加前缀，本包不管。

## 类型契约怎么写

放业务项目的 `shared/ipc.ts`：

```ts
export const CH = {
  appVersion: 'app:version',
  logDir: 'log:dir',
  orderList: 'order:list',
} as const

export interface IpcMap {
  'app:version': { req: void; res: string }
  'log:dir': { req: void; res: string }
  'order:list': { req: { page: number }; res: Order[] }
}
```

`CH` 是给 preload 和 main 用的，避免手写字符串；`IpcMap` 是给 preload 的返回值标注类型用的。两者都改的时候，漏改一处会编译报错。

本包只导出 `IpcResult` 这一个类型，通道表是业务自己的事。

## 不做什么

- **不暴露通用 `invoke(channel, payload)` 给渲染进程。** 这是安全红线：一旦暴露，任何 XSS 都能调所有通道。preload 必须一个通道一个方法
- **不校验 payload 结构。** 类型只在编译期有效，运行时校验是业务的事。要 schema 校验自己接 zod
- **不做超时和取消。** `invoke` 本身没有超时，长任务应该拆成「提交 + 轮询/推送」
- **不做流式传输。** 大文件走 `MessagePort` 或者干脆走本地文件
- **不校验调用方。** 谁调的 `invoke` 都是可信渲染进程，来源校验靠窗口只有一个、页面不加载外部内容
- **不提供渲染进程侧的运行时库。** 解信封的三行代码在 preload 里，kit 是 CJS 主进程包，渲染进程引不了

## 验收

### 1. 正常调用

渲染进程里调 `getVersion()`。

- 返回版本号
- 日志有 `DEBUG [ipc] app:version 1ms`

### 2. handler 抛错

handler 里 `throw new Error('订单不存在')`。

- 渲染进程的 Promise 被 reject，`message` 是 `订单不存在`
- 日志有 `ERROR [ipc] order:detail 失败 12ms {"id":"A123"} Error: 订单不存在`，带完整堆栈
- 渲染进程拿不到堆栈

### 3. 日志带参数

调一个带参数的通道，比如 `{ page: 1, size: 20 }`。

- 日志里有完整参数：`DEBUG [ipc] order:list 3ms {"page":1,"size":20}`

再传一个循环引用或 BigInt，确认日志照写不误：

```ts
const loop = { name: 'x' } as Record<string, unknown>
loop.self = loop
ipc.handle('order:test', () => loop)
```

- 日志里出现 `[object Object]` 之类的降级文本，**不抛错**
- 通道照常返回结果

### 4. 通道名不合规

```ts
ipc.handle('orderList', () => 1)
```

- 启动时抛错：`ipc: 通道名不合规 "orderList"，应为 域:动作，例如 order:list`
- 窗口不会出现。打包后进程直接退出（退出码 1）；开发模式不退出，终端有 ERROR 红字

放在 `openMainWindow()` 之前才符合上面的表现。放在之后的话窗口已经出来了，算运行期，进程不退。

### 5. 重复注册

```ts
ipc.handle('app:version', () => '1')
ipc.handle('app:version', () => '2')
```

- 第二次抛错：`ipc: 通道 "app:version" 已注册，同一个通道只能有一个 handler`
- 退出行为同第 4 条

### 6. 推送

主进程 `ipc.send('navigate', { path: '/x' })`。

- 渲染进程订阅的回调收到 `{ path: '/x' }`
- 调用返回 `true`

### 7. 窗口不存在时推送

在 `bootstrap` 之后、`createWindow` 之前调 `ipc.send`。

- 返回 `false`，不抛错
- 日志有 debug 记录

### 8. 取消订阅

preload 返回的取消函数调一次，再推送。

- 回调不再执行
- 不报 `Object has been destroyed` 之类的错

### 9. 开发模式热更新

`pnpm dev` 下改 main 进程代码触发重启。

- 不出现「重复注册」报错（重启是新进程，正常不会有；如果出现说明 `handle` 里有残留状态）
