const { test } = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const userData = path.join(os.tmpdir(), 'kit-test-shortcut')
fs.rmSync(userData, { recursive: true, force: true })
process.env.KIT_TEST_USERDATA = userData

const { stub, freshKit } = require('./helpers.cjs')

const LOG_DIR = path.join(userData, 'logs')
const ACC = 'CommandOrControl+Alt+Space'

const pad = (value, width = 2) => String(value).padStart(width, '0')
const dateOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const todayFile = () => path.join(LOG_DIR, `${dateOf(new Date())}.log`)
const readToday = () => (fs.existsSync(todayFile()) ? fs.readFileSync(todayFile(), 'utf8') : '')

function startKit({ features = { shortcut: true } } = {}) {
  stub.__shortcut.reset()
  stub.__ipc.reset()
  stub.__crash.reset()
  stub.__lock.reset()
  stub.__setPackaged(true)
  stub.__setReady(true)

  fs.rmSync(LOG_DIR, { recursive: true, force: true })

  const kit = freshKit()
  kit.bootstrap({ appId: 'com.example.test', productName: 'Test', features, log: { level: 'debug' } })
  return kit
}

test('能力未启用：register 返回 false 并记 warn', () => {
  const kit = startKit({ features: {} })

  assert.equal(kit.shortcut.register(ACC, () => {}), false)
  assert.deepEqual(stub.__shortcut.registered, [])
  assert.match(readToday(), /WARN +\[shortcut\] 快捷键能力未启用/)
})

test('参数为空或回调不是函数：返回 false 并记 warn', () => {
  const kit = startKit()

  assert.equal(kit.shortcut.register('', () => {}), false)
  assert.equal(kit.shortcut.register('   ', () => {}), false)
  assert.equal(kit.shortcut.register(ACC, null), false)
  assert.deepEqual(stub.__shortcut.registered, [])
  assert.match(readToday(), /WARN +\[shortcut\] 快捷键不能为空/)
  assert.match(readToday(), /WARN +\[shortcut\] 快捷键回调必须是函数/)
})

test('注册成功：isRegistered 为 true，触发时执行回调', () => {
  const kit = startKit()

  let calls = 0
  assert.equal(
    kit.shortcut.register(ACC, () => (calls += 1)),
    true,
  )
  assert.equal(kit.shortcut.isRegistered(ACC), true)
  assert.deepEqual(stub.__shortcut.registered, [ACC])

  stub.__shortcut.trigger(ACC)
  assert.equal(calls, 1)
  assert.match(readToday(), /INFO +\[shortcut\] 快捷键已注册/)
})

test('重复注册同一个快捷键：返回 false 并记 warn，原回调不被覆盖', () => {
  const kit = startKit()
  const calls = []
  kit.shortcut.register(ACC, () => calls.push('first'))

  assert.equal(
    kit.shortcut.register(ACC, () => calls.push('second')),
    false,
  )
  assert.equal(kit.shortcut.isRegistered(ACC), true)

  stub.__shortcut.trigger(ACC)
  assert.deepEqual(calls, ['first'])
  assert.match(readToday(), /WARN +\[shortcut\] 快捷键已注册/)
})

test('被其他应用占用：返回 false 并记 warn', () => {
  const kit = startKit()
  stub.__shortcut.take(ACC)

  assert.equal(kit.shortcut.register(ACC, () => {}), false)
  assert.equal(kit.shortcut.isRegistered(ACC), false)
  assert.deepEqual(stub.__shortcut.registered, [])
  assert.match(readToday(), /WARN +\[shortcut\] 快捷键注册失败/)
})

test('回调抛错被接住并记 error，不影响其他快捷键', () => {
  const kit = startKit()
  const other = 'CommandOrControl+Alt+K'
  kit.shortcut.register(ACC, () => {
    throw new Error('boom')
  })
  let otherCalls = 0
  kit.shortcut.register(other, () => (otherCalls += 1))

  assert.doesNotThrow(() => stub.__shortcut.trigger(ACC))
  assert.match(readToday(), /ERROR +\[shortcut\] 快捷键回调抛错 Error: boom/)

  stub.__shortcut.trigger(other)
  assert.equal(otherCalls, 1)
  assert.equal(kit.shortcut.isRegistered(ACC), true)
})

test('unregister 后不再注册，可重新注册；未注册的注销忽略', () => {
  const kit = startKit()
  kit.shortcut.register(ACC, () => {})
  assert.doesNotThrow(() => kit.shortcut.unregister('Alt+Z'))

  kit.shortcut.unregister(ACC)
  assert.equal(kit.shortcut.isRegistered(ACC), false)
  assert.deepEqual(stub.__shortcut.registered, [])
  assert.match(readToday(), /INFO +\[shortcut\] 快捷键已注销/)

  assert.equal(kit.shortcut.register(ACC, () => {}), true)
  assert.equal(kit.shortcut.isRegistered(ACC), true)
})

test('unregisterAll 注销全部', () => {
  const kit = startKit()
  const other = 'CommandOrControl+Alt+K'
  kit.shortcut.register(ACC, () => {})
  kit.shortcut.register(other, () => {})

  kit.shortcut.unregisterAll()
  assert.equal(kit.shortcut.isRegistered(ACC), false)
  assert.equal(kit.shortcut.isRegistered(other), false)
  assert.deepEqual(stub.__shortcut.registered, [])
  assert.match(readToday(), /INFO +\[shortcut\] 已注销全部快捷键/)
})

test('应用未就绪：返回 false 并记 warn', () => {
  const kit = startKit()
  stub.__setReady(false)

  assert.equal(kit.shortcut.register(ACC, () => {}), false)
  assert.deepEqual(stub.__shortcut.registered, [])
  assert.match(readToday(), /WARN +\[shortcut\] 应用尚未就绪/)
})

test('退出时自动注销全部已注册快捷键', () => {
  const kit = startKit()
  const other = 'CommandOrControl+Alt+K'
  kit.shortcut.register(ACC, () => {})
  kit.shortcut.register(other, () => {})

  stub.__emit('will-quit')

  assert.deepEqual(stub.__shortcut.registered, [])
  assert.equal(kit.shortcut.isRegistered(ACC), false)
  assert.equal(kit.shortcut.isRegistered(other), false)
})
