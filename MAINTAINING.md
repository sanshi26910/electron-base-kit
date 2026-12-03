# MAINTAINING.md

本包怎么改。写业务项目时不需要看这份。

## 仓库结构

```
electron-base-kit/
├─ src/                    能力实现，一个能力一个文件
│  └─ bootstrap.ts         入口，负责按配置初始化各能力
├─ index.ts                唯一对外出口
├─ types.ts                AppConfig、FeatureFlags 等类型
├─ docs/                   每个能力的实现文档，先写文档再写代码
├─ playground/             最小运行环境，用来验证改动
├─ scripts/release.mjs     本地发版脚本，构建、改版本、推 tag
├─ .github/workflows/      CI，推 tag 后自动发布到 npm
├─ tsup.config.ts          构建配置，产出 CJS
├─ tsconfig.json
├─ README.md
└─ MAINTAINING.md
```

## 加一个能力

1. 在 `docs/` 写实现文档，本人核对通过后才进入下一步
2. 在 `src/` 实现
3. 在 `index.ts` 导出
4. 在 `types.ts` 的 `FeatureFlags` 里加开关（常开的能力不用加）
5. 在 `playground/` 跑通
6. 发版

第 1 步不能跳。文档写的是契约：对外 API、配置项、平台差异、不做什么。实现中如果偏离文档，回头改文档。

第 3 步很关键：**本包只通过 `index.ts` 对外**。使用者写 `import { tray } from '@thirty-coder/electron-base-kit'`，不要 `import { x } from '@thirty-coder/electron-base-kit/dist/tray'`。这条靠 `exports` 字段和 ESLint 一起卡住。

## 修 bug

直接改，发 patch 版本。

## 发布新版本

```bash
pnpm release            # 按提交信息推断版本类型
pnpm release --dry-run  # 只看推断结果，不执行
pnpm release minor      # 手动指定，覆盖推断
```

版本类型从上一个 tag 之后的提交推断：有 `BREAKING CHANGE` 或 `feat!:` / `fix!:` 就是 major，有 `feat:` 就是 minor，其余 patch。所以提交信息必须按 `feat: xxx` / `fix: xxx` 的格式写，推断才准。

推断完会列出参与判断的提交，回车确认才继续。然后依次做：检查工作区干净 → 类型检查 → 构建 → 校验 `dist` 产物 → 改版本号 → 推送 tag。

**实际发布由 GitHub Actions 完成。** 推 tag 后触发 `.github/workflows/release.yml`，用 OIDC 认证发布，不需要任何 token。

### 首次发布要手动

Trusted Publishing 只能在已存在的包上配置，所以 0.1.0 必须手动发一次：

```bash
npm publish --access public
```

发完去 https://www.npmjs.com/package/@thirty-coder/electron-base-kit/access 配 Trusted Publisher：

| 字段 | 值 |
|---|---|
| Publisher | GitHub Actions |
| Organization or user | `sanshi26910` |
| Repository | `electron-base-kit` |
| Workflow filename | `release.yml` |

配好之后，本地不再需要 npm token。

版本号怎么定：

| 改了什么 | 版本 |
|---|---|
| 修 bug，接口不变 | patch，1.2.0 → 1.2.1 |
| 加能力，接口只增不改 | minor，1.2.0 → 1.3.0 |
| 改接口、删能力、改 `FeatureFlags` | major，1.2.0 → 2.0.0 |

`app.config.json` 的结构变化算 major，因为它是项目侧的契约。

发布后补一条 CHANGELOG，写清楚改了什么、有没有 breaking change。

### 包的形态

本包发编译产物，不发 TS 源码。`package.json` 四个字段决定这件事：

```json
{
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": { "types": "./dist/index.d.ts", "require": "./dist/index.js" }
  },
  "files": ["dist"]
}
```

`files` 只写 `dist`，源码、docs、playground 都不会被发出去。`exports` 只暴露根入口，使用者没法深层导入内部模块。

发布前检查三件事：

- `dist/` 是最新构建的，别发旧产物
- `package.json` 的 `files` 只包含 `dist`
- 包里没有密钥、私有地址、客户信息

## 相关仓库

脚手架 `create-electron-base` 在 `electron-base` 仓库，两个仓库版本独立。脚手架生成项目时引用本包的最新版本。
