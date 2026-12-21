# 授权校验

收费软件要拦住没付费的用户，又不能要求用户随时联网。授权码被复制到别的电脑、被改一个到期时间，都要失效。

方案是 Ed25519 非对称签名：签发方用私钥签一段授权信息，应用里只放公钥，离线验签；授权码可以绑定机器，换台电脑就失效。

## 接口

可选能力，`features.license` 打开后 `bootstrap` 初始化，读 `app.config.json` 的 `license`。

```ts
import { license } from '@thirty-coder/electron-base-kit'

license.status       // 当前授权状态，每次读都重新判过期
license.machineId    // 本机机器码，用户购买时发给你，签发时写进授权码

try {
  const info = license.activate(token)   // 校验并保存，失败抛错
} catch (err) {
  console.log(err.code)                  // LICENSE_EXPIRED / LICENSE_MACHINE_MISMATCH / ...
}

license.clear()      // 清除本机授权
```

| 成员 | 说明 |
|---|---|
| `status` | `{ valid: true, license }` 或 `{ valid: false, reason }` |
| `machineId` | 32 位十六进制字符串，本机稳定不变 |
| `activate(token)` | 验签、校验机器和有效期，通过后写入 `settings` 的 `license.token`，返回 `LicenseInfo` |
| `clear()` | 删除 `license.token` |

```ts
export interface LicenseInfo {
  version: 1
  /** 被授权人，显示用，比如邮箱或公司名 */
  licensee: string
  /** 签发时绑定的产品，配置了 license.product 才校验 */
  product?: string
  /** 绑定的机器码，不填表示不绑机器 */
  machine?: string
  /** 签发时间，秒级 Unix 时间戳 */
  issuedAt: number
  /** 到期时间，秒级 Unix 时间戳；null 或没填表示永久 */
  expiresAt: number | null
  /** 功能开关，业务自己解释，比如 ["pro"] */
  features?: string[]
}

export type LicenseStatus =
  | { valid: true; license: LicenseInfo }
  | { valid: false; reason: 'not-configured' | 'missing' | 'invalid' | 'machine-mismatch' | 'expired' }
```

`reason` 的含义：`not-configured` 没配公钥或能力没开；`missing` 没激活过；`invalid` 授权码格式或签名不对；`machine-mismatch` 绑定的不是这台机器；`expired` 过期了。

`activate` 抛的 Error 带 `code`：

| code | 含义 |
|---|---|
| `LICENSE_NOT_CONFIGURED` | 没配 `license.publicKey` 或 `features.license` 没开 |
| `LICENSE_INVALID_FORMAT` | 不是 `载荷.签名` 两段，或载荷字段不合法 |
| `LICENSE_BAD_SIGNATURE` | 签名对不上（被篡改或不是这个公钥签的） |
| `LICENSE_PRODUCT_MISMATCH` | 授权码是签给别的产品的 |
| `LICENSE_MACHINE_MISMATCH` | 绑定的机器码不是本机 |
| `LICENSE_EXPIRED` | 已过 `expiresAt` |

`message` 是能直接给用户看的中文，比如「授权码绑定的不是这台机器」。

## 授权码格式

```
<base64url(载荷 JSON)>.<base64url(Ed25519 签名)>
```

- 载荷是 JSON，字段同 `LicenseInfo`，`expiresAt` 可以省略
- **签名对象是第一部分字符串本身**（那串 base64url 文本的 UTF-8 字节），不是 JSON 原文。这样签发端怎么排 JSON 的 key、加不加空格都不影响验签
- 签名是 Ed25519 的 64 字节原始签名，base64url 不带 padding
- 整串只含 `A-Z a-z 0-9 - _ .`，放进输入框、二维码、URL 都安全

## 公钥与配置

```json
{
  "features": { "license": true },
  "license": {
    "publicKey": "MCowBQYDK2VwAyEA...",
    "product": "my-app"
  }
}
```

| 字段 | 默认 | 说明 |
|---|---|---|
| `publicKey` | 必填 | Ed25519 公钥。base64 的 SPKI DER，或者 PEM |
| `product` | 不校验 | 填了的话授权码的 `product` 必须一致 |

`publicKey` 为空或没写：记一条 warn「未配置 license.publicKey，授权校验不启用」，能力不启用，`status` 永远是 `not-configured`，`activate` 抛 `LICENSE_NOT_CONFIGURED`。

公钥解析失败记 error，同样不启用。私钥绝不能放进项目配置，也不进任何公开仓库。

## 机器码

`license.machineId` 取系统自带的机器标识，哈希后输出 32 位十六进制，不暴露原始值：

| 平台 | 来源 |
|---|---|
| macOS | `ioreg` 里的 `IOPlatformUUID` |
| Windows | 注册表 `HKLM\SOFTWARE\Microsoft\Cryptography` 的 `MachineGuid` |
| Linux | `/etc/machine-id` |

算法：`sha256(平台 + ':' + 原始标识)` 取前 32 位。读不到原始标识时退化成在 `settings` 里生成一个随机 UUID 持久化（键 `license.fallbackMachineId`），这种情况清掉用户数据后机器码会变。

机器码要 `bootstrap` 之后才能取（兜底方案依赖 `settings`）。

## 签发

签发脚本独立于本包，私钥只在签发方手里。下面是一份最小参考实现，放你自己的私有仓库或本地目录：

```js
// sign-license.mjs
// 用法：node sign-license.mjs <私钥 PEM 文件> '<payload JSON>'
import { createPrivateKey, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'

const [, , keyFile, payloadJson] = process.argv
const key = createPrivateKey(readFileSync(keyFile, 'utf8'))
const body = Buffer.from(payloadJson).toString('base64url')
const sig = sign(null, Buffer.from(body, 'utf8'), key).toString('base64url')
console.log(`${body}.${sig}`)
```

生成密钥对（只用一次，私钥存好）：

```bash
node -e "const c=require('node:crypto'),k=c.generateKeyPairSync('ed25519');console.log('PRIVATE:\n'+k.privateKey.export({type:'pkcs8',format:'pem'}));console.log('PUBLIC(base64):\n'+k.publicKey.export({type:'spki',format:'der'}).toString('base64'))"
```

签发一张绑定机器、一年有效的授权：

```bash
node sign-license.mjs private.pem '{"version":1,"licensee":"张三","product":"my-app","machine":"<用户发来的 machineId>","issuedAt":1797230000,"expiresAt":1828766000}'
```

`issuedAt` / `expiresAt` 是秒，`date +%s` 能拿到当前秒数。

## 日志

走 `logger.child('license')`：

```
2026-12-21 18:00:00.000 INFO  [license] 授权有效 {"licensee":"张三","expiresAt":1828766000}
2026-12-21 18:00:10.000 INFO  [license] 授权已激活 {"licensee":"张三"}
2026-12-21 18:01:00.000 WARN  [license] 本机授权无效 {"reason":"expired"}
```

日志里不打授权码全文。

## 不做什么

- **不联网校验、不吊销。** 离线验签是特性不是缺陷。要吊销只能把 `expiresAt` 签短一点
- **不做在线激活服务器和签发后台。** 签发脚本独立，怎么发码是你的事
- **不做试用期。** 要试用就在业务侧记首次启动时间，配合 `features` 自己判断
- **不防时间回拨。** 用户把系统时间改回去，过期判断会失效。离线方案堵不住，认真要做需要联网或本地单调计数
- **不加密存储授权码。** 明文存在 `settings.json`，改它没用（签名验不过），但用户能看到内容
- **不做多设备管理。** 一个码一台机器，要换机重新签
- **不拦启动。** 授权无效时应用照常启动，拦不拦、怎么提示由业务定

## 验收

验签、机器绑定、过期、篡改、错误码、持久化由 `pnpm test` 覆盖（`test/license.test.cjs`，用临时生成的 Ed25519 密钥对签测试码）。

真实环境只需确认机器码读得到：

1. `pnpm dev` 启动，在渲染进程通过 IPC 调 `license.machineId`（模板里 `window.api.license.machineId()`）

- 返回 32 位十六进制字符串
- 重启后值不变

2. 按上面「签发」一节生成密钥对，公钥填进 `app.config.json` 的 `license.publicKey`，签发一张 `machine` 为空、一年有效的码，在模板首页粘贴激活

- 提示激活成功，重启后仍是已授权
- 把 `expiresAt` 改成过去的时间重新签发，激活报「授权已过期」
- 把 `machine` 写成别的值重新签发，激活报「授权码绑定的不是这台机器」
- 手动改授权码任意一个字符，激活报「授权码签名无效」
