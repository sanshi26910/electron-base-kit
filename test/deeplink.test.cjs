const { test } = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const userData = path.join(os.tmpdir(), 'kit-test-deeplink')
fs.rmSync(userData, { recursive: true, force: true })
process.env.KIT_TEST_USERDATA = userData

const { stub, freshKit } = require('./helpers.cjs')

const CONFIG = { appId: 'com.example.test', productName: 'Test' }

function openUrl(url) {
  let prevented = false
  stub.__emit('open-url', { preventDefault: () => (prevented = true) }, url)
  return prevented
}

let kit = freshKit()

test('scheme 为空时不注册', () => {
  stub.__protocol.reset()
  kit.deepLink.init()
  kit.deepLink.init('')
  assert.equal(stub.__protocol.calls.length, 0)
})

test('scheme 为空不标记已处理，之后还能注册', () => {
  stub.__protocol.reset()
  const next = freshKit()
  next.deepLink.init()
  next.deepLink.init('demo')
  assert.equal(stub.__protocol.calls.length, 1)
  assert.equal(stub.__protocol.calls[0].scheme, 'demo')
})

test('非法 scheme 不注册', () => {
  stub.__protocol.reset()
  const next = freshKit()
  next.deepLink.init('1bad')
  next.deepLink.init('has space')
  assert.equal(stub.__protocol.calls.length, 0)
})

test('注册后大小写归一', () => {
  stub.__protocol.reset()
  const next = freshKit()
  next.deepLink.init('DemoApp')
  assert.equal(stub.__protocol.calls[0].scheme, 'demoapp')
})

test('init 幂等', () => {
  stub.__protocol.reset()
  const next = freshKit()
  next.deepLink.init('demo')
  next.deepLink.init('demo')
  next.deepLink.init('other')
  assert.equal(stub.__protocol.calls.length, 1)
  assert.equal(stub.__protocol.calls[0].scheme, 'demo')
})

test('open-url 派发给订阅者，并且 preventDefault', () => {
  const next = freshKit()
  next.deepLink.init('demo')

  const received = []
  next.deepLink.onUrl((url) => received.push(url))

  const prevented = openUrl('demo://order/123')
  assert.equal(prevented, true, '没有 preventDefault')
  assert.deepEqual(received, ['demo://order/123'])
})

test('冷启动的 URL 缓存，onUrl 注册时补发', () => {
  const next = freshKit()
  next.deepLink.init('demo')

  // 模拟 ready 之前就来了一次 URL
  openUrl('demo://cold/1')
  openUrl('demo://cold/2')

  const received = []
  next.deepLink.onUrl((url) => received.push(url))

  assert.deepEqual(received, ['demo://cold/1', 'demo://cold/2'])
})

test('缓存只补发一次', () => {
  const next = freshKit()
  next.deepLink.init('demo')
  openUrl('demo://once')

  const first = []
  next.deepLink.onUrl((url) => first.push(url))

  const second = []
  next.deepLink.onUrl((url) => second.push(url))

  assert.deepEqual(first, ['demo://once'])
  assert.deepEqual(second, [])
})

test('多个订阅者都收到实时 URL', () => {
  const next = freshKit()
  next.deepLink.init('demo')

  const a = []
  const b = []
  next.deepLink.onUrl((url) => a.push(url))
  next.deepLink.onUrl((url) => b.push(url))

  openUrl('demo://live/1')
  assert.deepEqual(a, ['demo://live/1'])
  assert.deepEqual(b, ['demo://live/1'])
})

test('取消订阅后不再收到', () => {
  const next = freshKit()
  next.deepLink.init('demo')

  const received = []
  const off = next.deepLink.onUrl((url) => received.push(url))
  openUrl('demo://before')
  off()
  openUrl('demo://after')

  assert.deepEqual(received, ['demo://before'])
})

test('一个订阅者抛错不影响其他', () => {
  const next = freshKit()
  next.deepLink.init('demo')

  const received = []
  next.deepLink.onUrl(() => {
    throw new Error('boom')
  })
  next.deepLink.onUrl((url) => received.push(url))

  assert.doesNotThrow(() => openUrl('demo://x'))
  assert.deepEqual(received, ['demo://x'])
})

test('second-instance 的 argv 里的 URL 会被派发', () => {
  const next = freshKit()
  next.deepLink.init('demo')

  const received = []
  next.deepLink.onUrl((url) => received.push(url))

  stub.__emit('second-instance', null, ['/path/to/demo', 'demo://order/9'], '/tmp')
  assert.deepEqual(received, ['demo://order/9'])
})

test('argv 里没有 URL 时不派发', () => {
  const next = freshKit()
  next.deepLink.init('demo')

  const received = []
  next.deepLink.onUrl((url) => received.push(url))

  stub.__emit('second-instance', null, ['/path/to/demo', '--flag'], '/tmp')
  assert.deepEqual(received, [])
})

test('bootstrap 兜底注册，business 不调 init 也能工作', () => {
  stub.__protocol.reset()
  const next = freshKit()
  next.bootstrap({ ...CONFIG, protocol: 'demo' })

  assert.equal(stub.__protocol.calls.length, 1)
  assert.equal(stub.__protocol.calls[0].scheme, 'demo')

  const received = []
  next.deepLink.onUrl((url) => received.push(url))
  openUrl('demo://fallback')
  assert.deepEqual(received, ['demo://fallback'])
})

test('bootstrap 没有 protocol 时不注册', () => {
  stub.__protocol.reset()
  const next = freshKit()
  next.bootstrap(CONFIG)
  assert.equal(stub.__protocol.calls.length, 0)
})

test('开发模式注册时带上 execPath 和脚本路径', () => {
  stub.__protocol.reset()
  const next = freshKit()

  const original = process.defaultApp
  process.defaultApp = true
  try {
    next.deepLink.init('demo')
  } finally {
    process.defaultApp = original
  }

  const call = stub.__protocol.calls[0]
  assert.equal(call.scheme, 'demo')
  assert.ok(call.execPath, '没有传 execPath')
  assert.ok(Array.isArray(call.args) && call.args.length === 1, '没有传脚本路径')
})
