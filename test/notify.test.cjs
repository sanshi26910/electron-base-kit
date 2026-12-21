const { test } = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const userData = path.join(os.tmpdir(), 'kit-test-notify')
fs.rmSync(userData, { recursive: true, force: true })
process.env.KIT_TEST_USERDATA = userData

const { stub, freshKit } = require('./helpers.cjs')

const LOG_DIR = path.join(userData, 'logs')

const pad = (value, width = 2) => String(value).padStart(width, '0')
const dateOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const todayFile = () => path.join(LOG_DIR, `${dateOf(new Date())}.log`)
const readToday = () => (fs.existsSync(todayFile()) ? fs.readFileSync(todayFile(), 'utf8') : '')

function setPlatform(value) {
  Object.defineProperty(process, 'platform', { value })
}

function startKit({ features = { notify: true }, platform = 'darwin' } = {}) {
  stub.__notify.reset()
  stub.__ipc.reset()
  stub.__crash.reset()
  stub.__lock.reset()
  stub.__login.reset()
  stub.__setPackaged(true)
  setPlatform(platform)

  fs.rmSync(LOG_DIR, { recursive: true, force: true })

  const kit = freshKit()
  kit.bootstrap({
    appId: 'com.example.test',
    productName: 'Test',
    features,
    log: { level: 'debug' },
  })
  return kit
}

test('能力未启用：show 返回 false 并记 warn', () => {
  const kit = startKit({ features: {} })

  assert.equal(kit.notify.show({ title: '标题' }), false)
  assert.equal(stub.__notify.instances.length, 0)
  assert.match(readToday(), /WARN +\[notify\] 通知能力未启用/)
})

test('标题为空：返回 false 并记 warn', () => {
  const kit = startKit()

  assert.equal(kit.notify.show({ title: '   ' }), false)
  assert.equal(stub.__notify.instances.length, 0)
  assert.match(readToday(), /WARN +\[notify\] 通知标题不能为空/)
})

test('平台不支持：supported 为 false，show 返回 false', () => {
  const kit = startKit()
  stub.__notify.setSupported(false)

  assert.equal(kit.notify.supported, false)
  assert.equal(kit.notify.show({ title: '标题' }), false)
  assert.match(readToday(), /WARN +\[notify\] 当前平台不支持系统通知/)
})

test('show 成功：透传参数、展示通知、返回 true', () => {
  const kit = startKit()

  const ok = kit.notify.show({
    id: 'order-1',
    title: '新订单',
    body: '订单 A123 已付款',
    icon: '/tmp/icon.png',
    silent: true,
  })

  assert.equal(ok, true)
  assert.equal(stub.__notify.instances.length, 1)
  const instance = stub.__notify.instances[0]
  assert.deepEqual(instance.options, {
    title: '新订单',
    body: '订单 A123 已付款',
    icon: '/tmp/icon.png',
    silent: true,
  })
  assert.equal(instance.shown, true)
  assert.match(readToday(), /INFO +\[notify\] 发送通知 \{"title":"新订单","id":"order-1"\}/)
})

test('省略可选字段：只传 title 和空 body', () => {
  const kit = startKit()

  kit.notify.show({ title: '只有标题' })

  assert.deepEqual(stub.__notify.instances[0].options, { title: '只有标题', body: '' })
})

test('点击回调：收到 id，多个订阅者都收到，取消后不再收到', () => {
  const kit = startKit()
  const seen = []
  const off = kit.notify.onClick((event) => seen.push(event))
  kit.notify.onClick((event) => seen.push(event))

  kit.notify.show({ id: 'order-1', title: '新订单' })
  stub.__notify.instances[0].emit('click')

  assert.deepEqual(seen, [{ id: 'order-1' }, { id: 'order-1' }])

  off()
  kit.notify.show({ id: 'order-2', title: '新订单' })
  stub.__notify.instances[1].emit('click')

  assert.deepEqual(seen, [{ id: 'order-1' }, { id: 'order-1' }, { id: 'order-2' }])
})

test('没传 id 的通知：回调收到空对象', () => {
  const kit = startKit()
  const seen = []
  kit.notify.onClick((event) => seen.push(event))

  kit.notify.show({ title: '标题' })
  stub.__notify.instances[0].emit('click')

  assert.deepEqual(seen, [{}])
})

test('回调抛错（同步和异步）被接住，不影响其他订阅者', async () => {
  const kit = startKit()
  const calls = []
  kit.notify.onClick(() => {
    throw new Error('sync boom')
  })
  kit.notify.onClick(async () => {
    throw new Error('async boom')
  })
  kit.notify.onClick((event) => calls.push(event.id))

  kit.notify.show({ id: 'x', title: '标题' })
  assert.doesNotThrow(() => stub.__notify.instances[0].emit('click'))
  await new Promise((resolve) => setImmediate(resolve))

  assert.deepEqual(calls, ['x'])
  assert.match(readToday(), /ERROR +\[notify\] onClick 回调抛错 Error: sync boom/)
  assert.match(readToday(), /ERROR +\[notify\] onClick 回调抛错 Error: async boom/)
})

test('failed 事件记 error，不抛错', () => {
  const kit = startKit()
  kit.notify.show({ title: '标题' })

  stub.__notify.instances[0].emit('failed', null, 'toast disabled')

  assert.match(readToday(), /ERROR +\[notify\] 通知展示失败/)
})

test('Windows 上设置 AppUserModelID，其他平台不设', () => {
  startKit({ platform: 'win32' })
  assert.equal(stub.__getAppUserModelId(), 'com.example.test')

  startKit({ platform: 'darwin' })
  assert.equal(stub.__getAppUserModelId(), null)
})

test('能力未启用时不设置 AppUserModelID', () => {
  startKit({ platform: 'win32', features: {} })
  assert.equal(stub.__getAppUserModelId(), null)
})
