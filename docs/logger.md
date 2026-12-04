# 日志

用户反馈「闪退」「打不开」时，没有日志就只能猜。自己写日志要处理分级、按天切文件、清理旧文件、把错误对象序列化成能看的文本，每个项目抄一遍。

这份文档定义本包怎么写日志。

## 接口

```ts
import { logger } from '@thirty-coder/electron-base-kit'

logger.debug('收到 IPC 消息', { channel: 'file:open' })
logger.info('窗口已创建')
logger.warn('配置项缺失，使用默认值')
logger.error('写盘失败', err)
```

| 方法 | 落盘 | 控制台 |
|---|---|---|
| `debug` | 仅当级别是 `debug` | 开发环境 |
| `info` | 是 | 开发环境 |
| `warn` | 是 | 是 |
| `error` | 是 | 是 |

`error` 的第二个参数接受 `Error`，会展开成 `name: message` 加堆栈。其余类型的附加参数按 JSON 序列化，循环引用、BigInt 之类序列化失败时降级成 `String(value)`，不抛错。

按模块区分来源：

```ts
const log = logger.child('window')
log.info('created', { id: 'main' })
```

`child` 返回的对象共用同一个文件和级别，只是多带一个标签。标签会出现在日志行里。

其它属性：

```ts
logger.dir          // 日志目录绝对路径
logger.file         // 当前正在写的文件绝对路径
logger.level        // 当前级别
await logger.exportTo('/Users/me/Desktop/logs.txt')
```

`exportTo` 把目录下所有日志按时间顺序拼成一个文本文件，业务自己用 `dialog.showSaveDialog` 拿路径。

## 配置

`app.config.json`：

```json
{
  "log": {
    "level": "info",
    "maxDays": 7,
    "console": true
  }
}
```

| 字段 | 默认 | 说明 |
|---|---|---|
| `level` | 打包后 `info`，开发时 `debug` | `debug` / `info` / `warn` / `error` |
| `maxDays` | `7` | 保留天数，启动时删掉更早的 |
| `console` | 开发时 `true`，打包后 `false` | 是否同时打到终端 |

默认值按 `app.isPackaged` 判断。打包后不打控制台，因为终端看不到，白费性能。

## 文件

```
<userData>/logs/
├─ 2026-12-04.log
├─ 2026-12-03.log
└─ 2026-12-02.log
```

一行一条，格式：

```
2026-12-04 11:57:10.123 INFO  [window] 窗口已创建 {"id":"main"}
2026-12-04 11:57:11.045 ERROR [settings] 写入失败 EACCES: permission denied
    at writeNow (/app/node_modules/@thirty-coder/electron-base-kit/dist/index.js:120:5)
```

时间用本地时间，不是 UTC。用户看日志时不用自己换算。

写入用同步追加（`appendFileSync`）。日志量小，同步换来的是崩溃前最后几条一定在文件里。异步写会丢缓冲区。

日期变了自动换文件，不用重启。

## 轮转

启动时扫描 `logs/` 目录，删掉修改时间早于 `maxDays` 天的 `.log` 文件。只删自己命名的文件（`YYYY-MM-DD.log`），目录里别的东西不碰。

不做按大小切分，不做压缩归档。桌面应用的日志量撑不到需要这些。

## 初始化时机

`bootstrap` 里第一个初始化，早于 `settings`：

```ts
initLogger(config.log)
initSettings()
```

日志放前面是因为 settings 读写失败、文件损坏这些错误要落到日志里。反过来做的话，启动阶段 settings 的错误只能打控制台，进不了文件。

日志是常开能力，没有开关。

**日志未初始化时调用不抛错**，降级打到控制台，并带 `[logger not initialized]` 前缀。理由：日志本身失败不该让业务崩，但也要能看出漏了 `bootstrap`。

写文件失败（磁盘满、没权限）同样降级到控制台，不抛错。

## 不做什么

- 不做渲染进程日志。渲染进程的日志要经 IPC 转过来，等 IPC 契约能力做完再接
- 不压缩、不上传、不做远程收集
- 不拦截 `console.log`，不做全局重定向
- 不做日志采样、限流。高频日志由业务自己控制
- 不做结构化查询、日志查看界面

## 验收

自动化部分进 `pnpm test`：级别过滤、格式化、`Error` 序列化、循环引用降级、按天换文件、过期清理。

人工部分在 `.demo` 里：

1. `pnpm dev` 启动，`<userData>/logs/` 下出现当天的 `.log` 文件
2. 文件里有 `bootstrap` 之后的启动记录
3. 关掉应用重启，同一个文件继续追加，不新建文件
4. 手动把系统日期改到明天（或直接改文件名），重启后新建一个文件
5. `logger.exportTo('/tmp/logs.txt')` 后打开，能看到所有天的日志拼在一起
6. 把 `app.config.json` 的 `level` 改成 `error`，重启后 `info` 不再落盘
