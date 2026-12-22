# 剪贴板

复制一段文本、贴一张截图，是桌面应用的高频操作。Electron 45 起 `clipboard` 换成了 W3C 风格的异步 API：`readText` / `writeText` 返回 Promise，图片要用 `ClipboardItem` 加 `Blob` 读写，写图片还要自己把 dataURL 或文件转成 PNG 字节；底层抛错也没人接。

这份文档定义本包怎么包一层。

## 接口

可选能力，`features.clipboard` 打开后生效，主进程调用，渲染进程通过 IPC 转发。需要 Electron 45+：

```ts
import { clipboard } from '@thirty-coder/electron-base-kit'

await clipboard.writeText('hello')      // 写入文本，成功返回 true
await clipboard.readText()              // 读取文本，空返回 ''
await clipboard.writeImage(dataUrl)     // 写图片：PNG dataURL 或本地文件绝对路径
await clipboard.readImage()             // 读图片：PNG dataURL，没有图片返回 ''
clipboard.clear()                       // 清空剪贴板，同步
```

| 方法 | 说明 |
|---|---|
| `writeText(text)` | 写入纯文本，成功返回 `true` |
| `readText()` | 读取纯文本，没有返回 `''` |
| `writeImage(source)` | 写图片。`data:image/...` 开头按 dataURL 解析，否则按本地文件路径读。失败返回 `false` |
| `readImage()` | 读图片，统一转成 PNG dataURL 返回；剪贴板里不是图片或读不到返回 `''` |
| `clear()` | 清空剪贴板，同步方法 |

能力没启用、参数不合法、底层抛错都记日志并返回空值（`''` / `false`），不抛错。

图片统一用 PNG dataURL 进出，好处是能直接跨 IPC、塞进 `<img>`、写进 `settings`，调用方不用碰 `Blob` 和 `NativeImage`。

## 实现要点

- **图片走 `ClipboardItem` 的 `image/png`。** 写入时用 `nativeImage` 把 dataURL 或文件转成 PNG 字节，包成 `Blob`；读取时从 `clipboard.read()` 里找 `image/*` 项，`getType` 拿 `Blob`，`nativeImage.createFromBuffer` 转成 PNG dataURL
- **写图片自动识别来源。** 以 `data:image/` 开头走 `nativeImage.createFromDataURL`，其余走 `nativeImage.createFromPath`。读不到或不是图片时 `isEmpty()` 为真，记 error 返回 `false`
- **日志不记内容。** 剪贴板里可能是密码、验证码，日志只记文本长度和图片字节数，不落原文
- **`clear()` 清空全部格式。** 文本、图片、HTML 一起清，和 Electron 原生行为一致

## 平台差异

| 平台 | 表现 |
|---|---|
| macOS | 内容由系统管理，应用退出后仍保留 |
| Windows | 内容由系统管理，退出后保留；其他应用复制的图片格式异常时读出来可能是空，返回 `''` |
| Linux | X11 下剪贴板内容归写入的进程所有，应用退出后内容可能消失；Wayland 下只有应用聚焦时才能读写；`clipboard.selection`（选中区剪贴板）不在本能力范围 |

## 日志

走 `logger.child('clipboard')`：

```
2026-12-22 12:00:00.000 DEBUG [clipboard] 写入文本 {"length":5}
2026-12-22 12:00:01.000 DEBUG [clipboard] 读取图片 {"length":8421}
2026-12-22 12:00:02.000 ERROR [clipboard] 图片数据无效或文件不存在 {"source":"/tmp/missing.png"}
2026-12-22 12:00:03.000 WARN  [clipboard] 剪贴板能力未启用，features.clipboard 为 false
```

## 不做什么

- **不做剪贴板历史、监听变化。** 要历史自己轮询 `readText` / `readImage`，或装专门的库
- **不读写 HTML、RTF、文件列表、书签。** 需要富文本或文件复制直接用 Electron 原生 `clipboard.write` 加对应 MIME 类型
- **不自动清理剪贴板、不做过期。** 隐私场景由业务在复制后定时调 `clear()`
- **不校验图片尺寸和大小。** 大图写剪贴板可能卡顿，由业务限制
- **不做图片格式转换输出。** 读出来统一是 PNG dataURL，要 JPEG 自己转
- **不支持选中区剪贴板。** Linux 的 `clipboard.selection` 要单独接，业务需要就直接用原生 API

## 验收

未启用、文本读写、图片 dataURL / 文件路径写入、无效图片、读取空剪贴板、异常归一由 `pnpm test` 覆盖（`test/clipboard.test.cjs`，用 electron 桩）。

真机要跨应用复制粘贴，需要手动验证：

### 1. 文本读写

模板选上 clipboard 生成项目，`pnpm dev`。

1. 在输入框输入文字，点「复制文本」
2. 切到别的应用（备忘录、浏览器）粘贴

- 粘贴出来的是刚才输入的文字

3. 在别的应用复制一段文字，回到模板点「读取文本」

- 页面显示复制的内容

### 2. 图片写入

点「复制图片」，切到支持图片粘贴的应用（微信、备忘录）粘贴。

- 粘贴出一张 64×64 的蓝色图片

### 3. 图片读取

在别的应用复制一张图片（截图或右键复制图片），回到模板点「读取图片」。

- 页面显示读到的图片，和复制的图片一致
- 日志有 `DEBUG [clipboard] 读取图片`

### 4. 空剪贴板 / 非图片

清空剪贴板（或只复制一段文字），点「读取图片」。

- 页面不显示图片，不报错
- 日志无 error

### 5. 退出后保留（macOS / Windows）

复制文本后退出应用，在别的应用粘贴。

- 内容还在（Linux X11 下可能已消失，属于平台行为）
