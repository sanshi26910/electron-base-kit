# 配置存储

业务项目要记住一些东西：窗口上次开多大、上次打开的目录、用户关掉了哪个提示。Electron 没有内置方案，自己写要处理并发写、文件损坏、退出时丢数据。

这份文档定义本包怎么存这些数据，以及 `bootstrap` 里各能力怎么挂上去。

## 存什么，不存什么

两类数据，分开放：

| | 文件 | 谁写 | 何时读 |
|---|---|---|---|
| 项目配置 | `app.config.json` | 开发者，随包发布 | 运行时只读 |
| 用户数据 | `<userData>/settings.json` | 应用运行时 | 启动时一次读入内存 |

本能力只管第二类。`app.config.json` 由项目自己 import，本包不碰。

## 接口

```ts
import { settings } from '@thirty-coder/electron-base-kit'

settings.get('window.bounds', { width: 1200, height: 800 })
settings.set('window.bounds', { width: 1440, height: 900, x: 100, y: 80 })
settings.has('window.bounds')        // true
settings.remove('window.bounds')
settings.all()                       // 全部键值
settings.filePath                    // settings.json 的绝对路径，调试用
```

| 方法 | 行为 |
|---|---|
| `get<T>(key, fallback)` | 键不存在返回 `fallback`。`T` 只是类型断言，不做运行时校验 |
| `set(key, value)` | 内存立即生效，落盘防抖。`value` 必须能被 `JSON.stringify`，否则抛 `TypeError` |
| `has(key)` | 键存在且值不为 `undefined` |
| `remove(key)` | 删键，同时落盘 |
| `all()` | 返回浅拷贝，改它不影响存储 |
| `onChange(key, fn)` | 键变化时回调，返回取消订阅函数 |
| `flush()` | 立即落盘，返回 Promise。正常情况不用手动调 |

键用点分字符串，`window.bounds`、`license.token`、`updater.skippedVersion`。内部按字面 key 平铺存，不做嵌套对象，避免合并时的歧义：

```json
{
  "window.bounds": { "width": 1440, "height": 900, "x": 100, "y": 80 },
  "updater.skippedVersion": "1.2.3"
}
```

`onChange` 只在本进程内触发，值没变（序列化后相同）不触发。渲染进程读不到，跨进程要用 IPC 契约能力。

## 落盘

路径 `app.getPath('userData')/settings.json`，三平台一致，无平台差异。

写入策略：

- 启动时同步读一次进内存，之后所有读走内存，`get` 不碰磁盘
- `set` / `remove` 后标记 dirty，100ms 防抖异步写
- 写用临时文件 + rename 覆盖，避免写一半掉电留下半截 JSON
- `app.on('before-quit')` 里同步 flush 一次，退出不丢数据
- 写失败（磁盘满、权限）不抛给调用方，保留 dirty 标记等下次 flush，错误打到控制台。日志能力接入后改走日志

启动读取遇到文件不存在、JSON 解析失败、根节点不是对象，一律按空对象处理，并把原文件改名成 `settings.bad.json` 留档，不静默删除。

本能力假设单实例运行。多实例同时写会互相覆盖，这个由「单实例锁」保证。

## 初始化时机

`settings` 是常开能力，`bootstrap` 里第一个初始化。业务代码在 `bootstrap` 之前访问会抛错，错误信息直接给出原因：

```
settings 未初始化：请先在 app.whenReady() 中调用 bootstrap(config)
```

业务侧顺序固定：

```ts
app.whenReady().then(() => {
  bootstrap(config)          // 这里之后 settings 可用
  createWindow()
})
```

`bootstrap` 内部按下面的结构组织，后续 15 个能力都照这个来：

```ts
export function bootstrap(config: AppConfig): void {
  assertConfig(config)                    // 缺 appId / productName 直接抛
  initSettings()                          // 常开，失败即抛，启动不下去
  // initLogger()                         // 下一项
  // initWindow()                         // 常开
  if (config.features?.tray) initTray(config)
  if (config.features?.updater) initUpdater(config)
  // ...
}
```

约定三条：

1. 每个能力导出 `initXxx(config)`，内部自己判断要不要跑
2. 常开能力初始化失败直接抛，宁可起不来也不要半残
3. 可选能力初始化失败只记错误继续启动，缺一个托盘不该让应用打不开

## 不做什么

- 不做 schema 校验、类型转换、默认值推断，`get` 的 fallback 就是默认值
- 不加密，敏感数据（授权码、token）由业务自己处理
- 不做云同步、不做多设备合并
- 不直接暴露给渲染进程
- 不监听外部对 `settings.json` 的修改，文件被别的进程改了不会自动重载

## 验收

在 `playground/` 里：

1. 启动后 `settings.get('a', 1)` 返回 `1`
2. `settings.set('a', 2)` 后 200ms 内 `settings.json` 出现 `"a": 2`
3. 关闭应用再启动，`settings.get('a', 1)` 返回 `2`
4. 手动把 `settings.json` 写成非法 JSON，重启后不崩，`settings.bad.json` 存在，`settings.get('a', 1)` 返回 `1`
5. `settings.set('b', () => {})` 抛 `TypeError`
