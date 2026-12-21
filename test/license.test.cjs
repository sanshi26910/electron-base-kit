const { test } = require('node:test')
const assert = require('node:assert')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const userData = path.join(os.tmpdir(), 'kit-test-license')
fs.rmSync(userData, { recursive: true, force: true })
process.env.KIT_TEST_USERDATA = userData

const { stub, freshKit } = require('./helpers.cjs')

const LOG_DIR = path.join(userData, 'logs')
const SETTINGS_FILE = path.join(userData, 'settings.json')

const pad = (value, width = 2) => String(value).padStart(width, '0')
const dateOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const todayFile = () => path.join(LOG_DIR, `${dateOf(new Date())}.log`)
const readToday = () => (fs.existsSync(todayFile()) ? fs.readFileSync(todayFile(), 'utf8') : '')

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
const PUBLIC_B64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
const PUBLIC_PEM = publicKey.export({ type: 'spki', format: 'pem' }).toString()
const other = crypto.generateKeyPairSync('ed25519')

const nowSec = () => Math.floor(Date.now() / 1000)

function sign(payload, key = privateKey) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  const sig = crypto.sign(null, Buffer.from(body, 'utf8'), key).toString('base64url')
  return `${body}.${sig}`
}

function basePayload(overrides = {}) {
  return {
    version: 1,
    licensee: '张三',
    issuedAt: nowSec(),
    expiresAt: nowSec() + 3600,
    ...overrides,
  }
}

function startKit({
  features = { license: true },
  license = { publicKey: PUBLIC_B64 },
  resetSettings = true,
} = {}) {
  stub.__ipc.reset()
  stub.__crash.reset()
  stub.__setPackaged(true)

  fs.rmSync(LOG_DIR, { recursive: true, force: true })
  if (resetSettings) fs.rmSync(SETTINGS_FILE, { force: true })

  const kit = freshKit()
  kit.bootstrap({ appId: 'com.example.test', productName: 'Test', features, license, log: { level: 'debug' } })
  return kit
}

test('未配置 publicKey：记 warn，能力不启用', () => {
  const kit = startKit({ license: { publicKey: '' } })

  assert.match(readToday(), /WARN +\[license\] 未配置 license\.publicKey，授权校验不启用/)
  assert.deepEqual(kit.license.status, { valid: false, reason: 'not-configured' })
  assert.throws(
    () => kit.license.activate(sign(basePayload())),
    (err) => err.code === 'LICENSE_NOT_CONFIGURED',
  )
})

test('公钥解析失败：记 error，能力不启用', () => {
  const kit = startKit({ license: { publicKey: 'not-a-key' } })

  assert.match(readToday(), /ERROR +\[license\] 公钥无法解析/)
  assert.deepEqual(kit.license.status, { valid: false, reason: 'not-configured' })
})

test('能力关闭：status 为 not-configured，activate 抛错', () => {
  const kit = startKit({ features: {} })

  assert.deepEqual(kit.license.status, { valid: false, reason: 'not-configured' })
  assert.throws(
    () => kit.license.activate(sign(basePayload())),
    (err) => err.code === 'LICENSE_NOT_CONFIGURED',
  )
})

test('没激活过：status 为 missing', () => {
  const kit = startKit()

  assert.deepEqual(kit.license.status, { valid: false, reason: 'missing' })
})

test('激活成功：返回信息、写入 settings、状态有效', () => {
  const kit = startKit()
  const token = sign(basePayload({ features: ['pro'] }))

  const info = kit.license.activate(token)

  assert.equal(info.licensee, '张三')
  assert.equal(info.version, 1)
  assert.deepEqual(info.features, ['pro'])
  assert.equal(kit.settings.get('license.token', ''), token)
  assert.deepEqual(kit.license.status, { valid: true, license: info })
  assert.match(readToday(), /INFO +\[license\] 授权已激活 \{"licensee":"张三"\}/)
})

test('重启后授权仍然有效（设置文件保留）', async () => {
  const kit = startKit()
  kit.license.activate(sign(basePayload()))
  await kit.settings.flush()

  const restarted = startKit({ resetSettings: false })

  assert.equal(restarted.license.status.valid, true)
  assert.equal(restarted.license.status.license.licensee, '张三')
  assert.match(readToday(), /INFO +\[license\] 授权有效 \{"licensee":"张三"/)
})

test('绑定本机机器码：激活成功', () => {
  const kit = startKit()
  const token = sign(basePayload({ machine: kit.license.machineId }))

  const info = kit.license.activate(token)

  assert.equal(info.machine, kit.license.machineId)
  assert.equal(kit.license.status.valid, true)
})

test('绑定别的机器：抛 LICENSE_MACHINE_MISMATCH，不写入', () => {
  const kit = startKit()
  const token = sign(basePayload({ machine: '00000000000000000000000000000000' }))

  assert.throws(
    () => kit.license.activate(token),
    (err) => err.code === 'LICENSE_MACHINE_MISMATCH' && err.message === '授权码绑定的不是这台机器',
  )
  assert.equal(kit.settings.has('license.token'), false)
  assert.deepEqual(kit.license.status, { valid: false, reason: 'missing' })
})

test('过期：抛 LICENSE_EXPIRED；未到期有效', () => {
  const kit = startKit()

  assert.throws(
    () => kit.license.activate(sign(basePayload({ expiresAt: nowSec() - 1 }))),
    (err) => err.code === 'LICENSE_EXPIRED' && err.message === '授权已过期',
  )

  const ok = kit.license.activate(sign(basePayload({ expiresAt: nowSec() + 60 })))
  assert.equal(ok.expiresAt > nowSec(), true)

  const forever = kit.license.activate(sign(basePayload({ expiresAt: undefined })))
  assert.equal(forever.expiresAt, null)
  assert.equal(kit.license.status.valid, true)
})

test('篡改载荷：签名对不上', () => {
  const kit = startKit()
  const token = sign(basePayload())
  const [body, sig] = token.split('.')
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
  payload.licensee = '李四'
  const forgedBody = Buffer.from(JSON.stringify(payload)).toString('base64url')

  assert.throws(
    () => kit.license.activate(`${forgedBody}.${sig}`),
    (err) => err.code === 'LICENSE_BAD_SIGNATURE',
  )
})

test('签名被改：签名对不上', () => {
  const kit = startKit()
  const token = sign(basePayload())
  const [body, sig] = token.split('.')
  const flipped = (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1)

  assert.throws(
    () => kit.license.activate(`${body}.${flipped}`),
    (err) => err.code === 'LICENSE_BAD_SIGNATURE',
  )
})

test('别的私钥签的：签名对不上', () => {
  const kit = startKit()
  const token = sign(basePayload(), other.privateKey)

  assert.throws(
    () => kit.license.activate(token),
    (err) => err.code === 'LICENSE_BAD_SIGNATURE',
  )
})

test('格式不合法：抛 LICENSE_INVALID_FORMAT', () => {
  const kit = startKit()
  const bad = [
    'abc',
    'a.b.c',
    `.${sign(basePayload()).split('.')[1]}`,
    'not-base64.!!!!',
    `${Buffer.from('not json').toString('base64url')}.${sign(basePayload()).split('.')[1]}`,
    sign({ version: 2, licensee: '张三', issuedAt: nowSec() }),
    sign({ version: 1, licensee: '', issuedAt: nowSec() }),
    sign({ version: 1, licensee: '张三', issuedAt: 'now' }),
    sign({ version: 1, licensee: '张三', issuedAt: nowSec(), expiresAt: 'later' }),
    sign({ version: 1, licensee: '张三', issuedAt: nowSec(), features: [1] }),
  ]

  for (const token of bad) {
    assert.throws(
      () => kit.license.activate(token),
      (err) => err.code === 'LICENSE_INVALID_FORMAT',
      token,
    )
  }
})

test('product 校验：配置了 product 就要求一致', () => {
  const kit = startKit({ license: { publicKey: PUBLIC_B64, product: 'my-app' } })

  assert.throws(
    () => kit.license.activate(sign(basePayload({ product: 'other-app' }))),
    (err) => err.code === 'LICENSE_PRODUCT_MISMATCH',
  )

  const info = kit.license.activate(sign(basePayload({ product: 'my-app' })))
  assert.equal(info.product, 'my-app')
})

test('PEM 格式公钥也能用', () => {
  const kit = startKit({ license: { publicKey: PUBLIC_PEM } })

  const info = kit.license.activate(sign(basePayload()))

  assert.equal(info.licensee, '张三')
})

test('clear 后回到 missing', () => {
  const kit = startKit()
  kit.license.activate(sign(basePayload()))
  assert.equal(kit.license.status.valid, true)

  kit.license.clear()

  assert.equal(kit.settings.has('license.token'), false)
  assert.deepEqual(kit.license.status, { valid: false, reason: 'missing' })
})

test('settings 里的 token 被改坏：status 为 invalid，启动记 warn', async () => {
  const kit = startKit()
  kit.license.activate(sign(basePayload()))
  await kit.settings.flush()

  // 直接改坏磁盘上的 token，模拟用户手改 settings.json
  const data = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'))
  data['license.token'] = 'tampered.token'
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(data))

  const restarted = startKit({ resetSettings: false })

  assert.deepEqual(restarted.license.status, { valid: false, reason: 'invalid' })
  assert.match(readToday(), /WARN +\[license\] 本机授权无效 \{"reason":"invalid"\}/)
})

test('已激活的授权过期：status 报 expired', async () => {
  const kit = startKit()
  kit.license.activate(sign(basePayload({ expiresAt: nowSec() + 60 })))
  await kit.settings.flush()

  // 换一个「当前时间已经过期」的 token，走启动时的校验路径
  const expired = sign(basePayload({ expiresAt: nowSec() - 10 }))
  const data = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'))
  data['license.token'] = expired
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(data))

  const restarted = startKit({ resetSettings: false })

  assert.deepEqual(restarted.license.status, { valid: false, reason: 'expired' })
})

test('机器码：32 位十六进制，重复读取和重启都稳定', async () => {
  const kit = startKit()
  const first = kit.license.machineId

  assert.match(first, /^[0-9a-f]{32}$/)
  assert.equal(kit.license.machineId, first)
  await kit.settings.flush()

  const restarted = startKit({ resetSettings: false })
  assert.equal(restarted.license.machineId, first)
})
