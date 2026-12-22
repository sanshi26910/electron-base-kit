# 验证清单

这份文档列出本轮实现的 8 项能力各自自动验证了什么、还需要你手动验证什么。

自动验证只覆盖逻辑层：`pnpm test` 用 electron 桩跑单元测试，生成模板项目后用 `vue-tsc` 做类型检查。真实的系统对话框、通知弹窗、托盘图标、真实更新产物都不在自动验证范围内，需要手动过一遍。

## 自动验证做了什么

- `pnpm test`：246 个用例全部通过，覆盖下面每一项能力的边界、状态流转、异常隔离
- 模板生成：用全部 8 项能力生成项目，`vue-tsc --noEmit` 通过；再用仅 `notify` 的最小组合生成项目，类型检查通过，未选能力的代码块和通道被完整裁掉
- 验证 demo：8 项能力各生成一个独立 demo（见下一节），逐个 `vue-tsc --noEmit` 通过，能力开关只有对应项为 true，未选能力的代码块和 IPC 通道全部裁掉
- 未验证：真实 Electron 运行时和界面交互；Windows / Linux 真机（本轮自动验证只在 macOS 上执行）；真实更新产物和真实授权签发

## 验证用 demo

每项能力一个独立 demo，位于 `electron-base/.demos/demo-<能力>`，只启用该项能力。在 `electron-base` 下执行 `pnpm demos` 重新生成，运行方式和每个 demo 的补充说明见 `.demos/README.md`。

用独立 demo 而不是一个全能力 demo 的原因：

- 不少验收步骤要改配置或故意写错（删 `update.url`、写错托盘图标路径、改 `update.url` 指向本地源），分开后互不影响
- 快捷键、托盘、单实例这类能力同时开在一个应用里会互相干扰
- 顺便验证每项能力单独启用时模板裁剪正确、类型检查通过

| 能力 | demo | demo 里额外准备了什么 |
| --- | --- | --- |
| 自动更新 | `demo-updater` | 首页加「跳过此版本」；`feed/` 和 `scripts/serve-feed.mjs` 本地更新源，macOS 打包后验证 manual-download / not-available / 网络失败 |
| 授权校验 | `demo-license` | `keys/` 测试密钥对，公钥已写进配置；`node sign-license.mjs` 签测试码（`--machine`、`--days -1`） |
| 系统托盘 | `demo-tray` | 首页加「设置未读角标 / 清除角标」 |
| 系统通知 | `demo-notify` | 首页加「发送静默通知」 |
| 全局快捷键 | `demo-shortcut` | `scripts/occupy.mjs` 占用快捷键，验证冲突 |
| 文件对话框 | `demo-dialog` | 无，模板首页即可 |
| 剪贴板 | `demo-clipboard` | 无，模板首页即可 |
| 开机自启 | `demo-autolaunch` | 无，开发模式验证失败提示，打包后验证开关 |

demo 的 `node_modules` 从 `.demo/node_modules` 克隆，里面的 kit 是本地未发版构建，不要在 demo 里重新 install。

## 能力对照

### 自动更新（updater）

自动验证（`test/updater.test.cjs`，用 updater-stub）：

- 配置校验：没填 `update.url`、provider 不支持、github 缺 `owner`/`repo` 都只记日志不崩
- 开发模式不联网、不设置 feed
- generic / github 两种 provider 的 feed 配置
- 检查状态流转：`checking` → `available` / `not-available` / `error`
- 自动下载进度、`skip()` 跳过并持久化、换新版本后跳过失效
- 下载中跳过不安装；`install()` 未下载完返回 `false`，下载完静默安装
- macOS / Linux 的 `manual-download` 分支
- 监听器异常隔离、重复 `check()` 共用请求、`autoCheck` 10 秒触发、能力关闭时空操作
- 模板：首页更新状态文案与按钮、IPC 通道、`app.config.json` 默认 `update.url` 为空

需要手动验证（在 `demo-updater` 里做，步骤见 [docs/updater.md](./updater.md)「验收」1–8）：

1. 配置校验：`features.updater` 为 `true`、删掉 `update.url`，启动正常并出现 warn
2. 开发模式：日志有 `开发模式不检查更新`，没有网络请求
3. 真实更新一轮（Windows）：R2 上传 0.1.0 产物，安装；改 0.1.1 重新打包上传；启动 0.1.0 等 10 秒，看到下载完成，退出重开版本变成 0.1.1
4. 立即安装：下载完成后调 `updater.install()`，退出、静默安装、重启后是新版本
5. 跳过版本：`skip()` 后重启状态是 `skipped`，`settings.json` 有 `updater.skippedVersion`
6. 无更新：版本一致时状态 `not-available`
7. 网络失败：断网或域名不存在时状态 `error`，应用正常用
8. macOS 引导下载：状态 `manual-download`，带下载页地址，不下载不退出

未自动验证的原因：当前没有 Cloudflare R2 和自定义域名环境，没跑真实更新产物；状态机用 updater-stub 模拟。

### 授权校验（license）

自动验证（`test/license.test.cjs`，用临时生成的 Ed25519 密钥对）：

- 公钥未配置、解析失败、能力关闭时的行为
- 未激活、激活成功、写入 `settings`、重启后仍有效、`clear()`
- 机器绑定：绑本机成功，绑他机抛 `LICENSE_MACHINE_MISMATCH`
- 过期、篡改载荷、改签名、换私钥签名、格式不合法、product 不一致
- PEM / base64 SPKI 两种公钥格式
- `settings` 里的 token 被改坏、激活后过期
- 机器码 32 位十六进制，重复读取和重启都稳定
- 模板：首页授权状态、机器码展示、激活输入

需要手动验证（在 `demo-license` 里做，步骤见 [docs/license.md](./license.md)「验收」）：

1. 启动模板项目，确认机器码为 32 位十六进制，重启后不变
2. 用文档里的签发方式生成密钥对，公钥填进 `app.config.json`，签发一张有效期一年的码，在首页粘贴激活，重启后仍是已授权
3. 分别签一张过期的、绑别的机器的、改过一个字符的码，确认提示文案对应「授权已过期」「绑定不是这台机器」「签名无效」

未自动验证的原因：没有真实签发脚本产出的授权码和真实密钥对，测试里的密钥对是运行时临时生成的。

### 系统托盘（tray）

自动验证（`test/tray.test.cjs`）：

- 能力未启用、图标读不到、重复创建
- 默认菜单三项、点击「显示主窗口」唤起 `main`、点击「退出」调 `app.quit()`
- 自定义菜单结构透传、菜单点击回调异常隔离
- 左键默认唤起主窗口、自定义 `onClick`、传 `null` 不响应
- macOS 写 Dock 角标，Windows / Linux 角标拼进悬停提示
- 销毁重建、退出时自动销毁、创建前调用 `setMenu` / `setTooltip` 不报错
- 模板：默认托盘图标、`electron/modules/tray.ts`、首页无额外入口

需要手动验证（在 `demo-tray` 里做，步骤见 [docs/tray.md](./tray.md)「验收」1–6）：

1. 托盘图标出现、悬停显示应用名、右键菜单三项
2. 菜单点「显示主窗口」唤起并聚焦
3. 左键点击唤起主窗口
4. 点「退出」应用完全退出、图标消失
5. 未读角标：macOS Dock 数字、Windows / Linux 悬停提示带数量，`setBadge(0)` 清除
6. 图标路径写错时应用照常启动，日志有 error

### 系统通知（notify）

自动验证（`test/notify.test.cjs`）：

- 能力未启用、标题为空、平台不支持时 `show` 返回 `false`
- 参数透传、可选字段省略
- 点击回调收到 `id`，多个订阅者都收到，取消订阅后不再收到
- 同步 / 异步回调抛错被接住，不影响其他订阅者
- `failed` 事件记 error
- Windows 设 AppUserModelID，其他平台不设；未启用时不设
- 模板：首页「发送测试通知」、点击通知唤起窗口并回显 id

需要手动验证（在 `demo-notify` 里做，步骤见 [docs/notify.md](./notify.md)「验收」1–5）：

1. 点「发送测试通知」系统弹出通知，日志有 `INFO [notify] 发送通知`
2. 点通知本体，主窗口唤起并聚焦，页面显示「点击了通知：test」
3. 加 `silent: true` 再发，没有提示音
4. Windows 打包安装后发通知正常弹出（验证 AppUserModelID）
5. Linux 无通知服务的环境下 `supported` 为 `false`，不崩

### 全局快捷键（shortcut）

自动验证（`test/shortcut.test.cjs`）：

- 能力未启用、快捷键为空、回调不是函数、应用未就绪时返回 `false`
- 注册成功、触发回调、重复注册不覆盖原回调、被其他应用占用返回 `false`
- 回调抛错被接住，不影响其他快捷键
- 注销、注销后重新注册、注销全部、退出时自动注销全部
- 模板：启动注册 `CommandOrControl+Alt+Space` 唤起主窗口，首页显示注册状态

需要手动验证（在 `demo-shortcut` 里做，步骤见 [docs/shortcut.md](./shortcut.md)「验收」1–4）：

1. 最小化或关掉窗口，按 `CommandOrControl+Alt+Space`，主窗口回到前台并聚焦
2. 先用别的应用占用同一组合再启动，日志有 warn，首页显示「未注册」，应用不崩
3. 退出应用后再按组合键无反应，立刻重启能重新注册
4. macOS 媒体键未授权时注册失败；Linux Wayland 下返回 `false`

### 文件对话框（dialog）

自动验证（`test/dialog.test.cjs`）：

- 能力未启用时不调系统对话框
- `openFile` 成功 / 取消、`openFiles` 多选、`selectDirectory` 带目录属性、`save` 成功 / 取消
- 记住上次目录：下次作为默认路径，显式 `defaultPath` 优先，`remember: false` 不读不写，目录被删掉忽略
- 有聚焦窗口时挂在窗口上，没有时用应用级对话框
- 底层抛错记 error 返回空值
- 模板：首页三个按钮和结果展示、IPC 通道

需要手动验证（在 `demo-dialog` 里做，步骤见 [docs/dialog.md](./dialog.md)「验收」1–6）：

1. 点「打开文件」弹出系统对话框，确认后页面显示完整路径
2. 取消后页面显示「已取消」，不报错
3. 点「选择目录」能选到目录并显示路径
4. 点「保存文件」返回目标路径，但不会真的创建文件
5. 重启后再次打开，初始目录是上次选择的目录；删掉该目录后回到系统默认目录
6. 多窗口时对话框挂在聚焦窗口上（macOS 表现为 sheet）

### 剪贴板（clipboard）

自动验证（`test/clipboard.test.cjs`）：

- 能力未启用返回空值
- 文本读写、日志只记长度不记内容、非字符串拒绝
- 图片写入：dataURL 和本地文件路径都转成 PNG 写入 `ClipboardItem`，读回 dataURL
- 图片文件不存在或路径为空返回 `false`；剪贴板没有图片时读返回空字符串
- `clear()` 清空文本和图片
- 底层抛错记 error 返回空值
- 模板：首页复制 / 读取文本，复制 64×64 图片 / 读取并显示图片

需要手动验证（在 `demo-clipboard` 里做，步骤见 [docs/clipboard.md](./clipboard.md)「验收」1–5）：

1. 输入文字点「复制文本」，切到别的应用能粘贴出来
2. 在别的应用复制文字，回来点「读取文本」能显示
3. 点「复制图片」，切到微信 / 备忘录能粘贴出蓝色 64×64 图片
4. 在别的应用复制图片，回来点「读取图片」能显示同一张图
5. 剪贴板为空或只有文字时点「读取图片」不显示、不报错；macOS / Windows 退出应用后剪贴板内容仍在

注意：本能力基于 Electron 45 的异步剪贴板 API，`peerDependencies` 已改成 `electron >=45`。

### 开机自启（autolaunch）

自动验证（`test/autolaunch.test.cjs`）：

- 能力未启用、开发模式不写入、不支持的平台
- macOS：写入 `openAtLogin` 并回读、关闭、`requires-approval` 视为未生效
- Windows：`setLoginItemSettings` 调用、`set()` 分派
- Linux：写 `$XDG_CONFIG_HOME/autostart/<appId>.desktop`、`isEnabled` 看文件存在、删除文件、`APPIMAGE` 优先、含空格路径加引号
- 底层抛错记 error 返回 `false`
- 模板：首页显示状态、开关按钮、开发模式失败提示

需要手动验证（在 `demo-autolaunch` 里做，步骤见 [docs/autolaunch.md](./autolaunch.md)「验收」1–5）：

1. `pnpm dev` 下点开启返回失败，日志有「开发模式下不写入开机自启」
2. macOS 打包 `.app` 放到「应用程序」后开启，系统登录项里出现，重启电脑自动启动；弹出确认时允许后状态保持已开启
3. Windows 安装包开启后出现在「任务管理器 → 启动应用」，重启后自动启动
4. 关闭后登录项消失，重启不再自动启动
5. Linux AppImage 开启后 `.desktop` 的 `Exec=` 指向 AppImage 本身

## 本轮提交

| 能力 | kit 仓库 | 脚手架仓库 |
| --- | --- | --- |
| 自动更新 | `0efb8fb` | `1b7952e` |
| 授权校验 | `c6c57d2` | `0c521bd` |
| 系统托盘 | `f44d0de` | `a609f85` |
| 系统通知 | `f4055ab` | `c976bb9` |
| 全局快捷键 | `290c7de` | `a7b4d2b` |
| 文件对话框 | `552bc60` | `001fee1` |
| 剪贴板 | `5a5905d` | `21a9345` |
| 开机自启 | `3e3b6c1` | `086bd32` |

全部只提交未 push。两个仓库的版本号都还没改，确认验收通过后按 `MAINTAINING.md` 的流程发版（先发 kit，再发脚手架）。

本轮之前已实现的窗口管理、单实例锁、安全基线、日志、崩溃捕获、IPC 契约、配置存储、deep link 你已经手动验证过，不在本清单范围内。
