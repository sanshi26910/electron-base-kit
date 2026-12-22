# 文件对话框

导入文件、导出报告、选个目录，桌面应用绕不开系统文件对话框。Electron 的 `dialog` 直接调能用，但每次都要自己拼 `properties` 数组、处理 `canceled`、把返回的 `filePaths` 取第一个；上次打开的目录也不会记住。

这份文档定义本包怎么包一层。

## 接口

可选能力，`features.dialog` 打开后生效，只在主进程调用，渲染进程通过 IPC 转发：

```ts
import { dialog } from '@thirty-coder/electron-base-kit'

const file = await dialog.openFile()              // 单个文件，取消返回 null
const files = await dialog.openFiles()            // 多个文件，取消返回 []
const dir = await dialog.selectDirectory()        // 目录，取消返回 null
const target = await dialog.save({ defaultPath: 'report.pdf' })  // 保存路径，取消返回 null
```

| 方法 | 说明 |
|---|---|
| `openFile(options?)` | 选一个已有文件，取消返回 `null` |
| `openFiles(options?)` | 选多个已有文件，取消返回 `[]` |
| `selectDirectory(options?)` | 选一个目录，取消返回 `null` |
| `save(options?)` | 选保存路径（不写文件），取消返回 `null` |

能力没启用、底层抛错时记日志并返回对应的空值（`null` / `[]`），不抛错。

`DialogOptions`（四个方法通用）：

| 字段 | 说明 |
|---|---|
| `title` | 对话框标题 |
| `defaultPath` | 初始路径，文件或目录。不填用上次记住的目录 |
| `filters` | 文件类型过滤，`{ name: '图片', extensions: ['png', 'jpg'] }`，扩展名不带点；macOS / Windows 支持 |
| `buttonLabel` | 确认按钮文案，不填用系统默认 |
| `remember` | 是否记住本次目录，默认 `true` |

## 记住上次目录

默认记住上一次成功选择的目录，存在 `settings` 的 `dialog.lastDir`。下次调用没传 `defaultPath` 时用它作为初始路径，目录已被删掉就忽略。传 `remember: false` 不读也不写。

文件类型和业务场景不同时（比如导入和导出），传自己的 `defaultPath` 覆盖即可。

## 实现要点

- **挂在当前聚焦窗口上。** 有聚焦窗口时调 `dialog.showOpenDialog(window, options)`，macOS 表现为窗口上的 sheet，不会跑到后面；没有聚焦窗口时是应用级对话框
- **只返回路径，不碰文件。** `save` 只负责选路径，写文件、读文件是业务的事
- **错误归一成空值。** 取消和异常对调用方来说都是「没拿到路径」，异常另外记一条 error 日志，业务不用套 try/catch
- **目录选择带 `createDirectory`。** Windows / Linux 下对话框里可以直接新建文件夹

## 平台差异

| 平台 | 表现 |
|---|---|
| macOS | 有聚焦窗口时是 sheet；`filters` 生效；选到已有文件时系统自动提示覆盖 |
| Windows | 原生对话框，`filters` 生效；选目录时带新建文件夹按钮；覆盖确认总是提示 |
| Linux | 依赖桌面环境的 GTK 对话框；`filters` 在部分文件管理器里显示为下拉框；覆盖确认由 GTK 默认行为决定 |

## 日志

走 `logger.child('dialog')`：

```
2026-12-22 11:00:00.000 DEBUG [dialog] 打开文件 {"result":"/Users/me/a.txt"}
2026-12-22 11:00:05.000 DEBUG [dialog] 取消选择 {"kind":"save"}
2026-12-22 11:00:10.000 ERROR [dialog] 打开对话框失败 Error: ...
2026-12-22 11:00:11.000 WARN  [dialog] 对话框能力未启用，features.dialog 为 false
```

## 不做什么

- **不读写文件。** 只返回路径，读写、校验、编码由业务处理
- **不校验选中文件的类型和大小。** `filters` 只是对话框里的展示过滤，用户仍可绕过，业务要自己校验
- **不做文件预览、缩略图、多选目录。** 需要就用 Electron 原生 `dialog`
- **不自动给保存路径补后缀。** `save` 返回用户输入的原始路径
- **不做拖拽选文件。** 走渲染进程的 `drop` 事件，不经过主进程对话框
- **不控制覆盖确认。** 覆盖已有文件时是否提示交给系统对话框，跨平台行为不一致，不暴露开关

## 验收

未启用、取消、多选、目录选择、记住上次目录、异常归一、挂到聚焦窗口由 `pnpm test` 覆盖（`test/dialog.test.cjs`，用 electron 桩）。

真机要看系统对话框渲染，需要手动验证：

### 1. 打开文件

模板选上 dialog 生成项目，`pnpm dev`，首页点「打开文件」。

- 弹出系统文件对话框，初始目录是上次选过的目录（第一次是系统默认目录）
- 选一个文件确认，页面显示完整路径
- 日志有 `DEBUG [dialog] 打开文件`

### 2. 取消

再点「打开文件」，直接取消。

- 页面显示「已取消」
- 日志有 `DEBUG [dialog] 取消选择`
- 不抛错、不弹错误

### 3. 选择目录

点「选择目录」，选一个目录确认。

- 页面显示目录绝对路径

### 4. 保存路径

点「保存文件」，输入文件名确认。

- 页面显示目标路径
- 文件系统里不会出现该文件（本能力不写文件）

### 5. 记住上次目录

完成一次打开后，重启应用再点「打开文件」。

- 初始目录是上一次选择的目录（`<userData>/settings.json` 里 `dialog.lastDir` 有值）
- 把该目录删掉再打开，不报错，回到系统默认目录

### 6. 焦点窗口

打开设置窗口（如果业务有第二个窗口）并聚焦，在设置窗口里触发打开文件。

- macOS 上对话框以 sheet 形式挂在设置窗口上，不是应用级弹窗
