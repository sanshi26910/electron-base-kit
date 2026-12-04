const { test } = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const userData = path.join(os.tmpdir(), 'kit-test-settings')
fs.rmSync(userData, { recursive: true, force: true })
process.env.KIT_TEST_USERDATA = userData

const { stub, freshKit } = require('./helpers.cjs')

const FILE = path.join(userData, 'settings.json')
const BAD = path.join(userData, 'settings.bad.json')
const CONFIG = { appId: 'com.example.test', productName: 'Test' }

let kit = freshKit()

test('未初始化时访问抛错', () => {
  assert.throws(() => kit.settings.get('a', 1), /settings 未初始化/)
})

test('缺 appId 抛错', () => {
  assert.throws(() => kit.bootstrap({ productName: 'x' }), /appId/)
})

test('缺 productName 抛错', () => {
  assert.throws(() => kit.bootstrap({ appId: 'x' }), /productName/)
})

test('bootstrap 之后可读，重复调用无副作用', () => {
  kit.bootstrap(CONFIG)
  kit.bootstrap(CONFIG)
  assert.equal(kit.settings.get('a', 1), 1)
})

test('get 未存过的键返回默认值', () => {
  assert.equal(kit.settings.get('nope', 'fallback'), 'fallback')
})

test('set 后内存立即生效', () => {
  kit.settings.set('a', 2)
  assert.equal(kit.settings.get('a', 0), 2)
})

test('flush 后落盘', async () => {
  await kit.settings.flush()
  assert.equal(JSON.parse(fs.readFileSync(FILE, 'utf8')).a, 2)
})

test('100ms 防抖后自动落盘', async () => {
  kit.settings.set('b', 'x')
  assert.equal(JSON.parse(fs.readFileSync(FILE, 'utf8')).b, undefined)
  await new Promise((resolve) => setTimeout(resolve, 250))
  assert.equal(JSON.parse(fs.readFileSync(FILE, 'utf8')).b, 'x')
})

test('has / remove / all', () => {
  assert.equal(kit.settings.has('a'), true)
  assert.equal(kit.settings.has('nope'), false)
  kit.settings.remove('a')
  assert.equal(kit.settings.has('a'), false)
  assert.deepEqual(Object.keys(kit.settings.all()).sort(), ['b'])
})

test('all 返回浅拷贝', () => {
  const snapshot = kit.settings.all()
  snapshot.b = 'changed'
  assert.equal(kit.settings.get('b', ''), 'x')
})

test('onChange 只在值变化时触发', () => {
  const received = []
  const off = kit.settings.onChange('c', (value) => received.push(value))
  kit.settings.set('c', 1)
  kit.settings.set('c', 1)
  off()
  kit.settings.set('c', 2)
  assert.deepEqual(received, [1])
})

test('onChange 回调抛错不影响 set', () => {
  const off = kit.settings.onChange('d', () => {
    throw new Error('boom')
  })
  kit.settings.set('d', 1)
  off()
  assert.equal(kit.settings.get('d', 0), 1)
})

test('拒绝不可序列化的值', () => {
  assert.throws(() => kit.settings.set('bad', () => {}), TypeError)
  assert.throws(() => kit.settings.set('bad', 1n), TypeError)
})

test('接受对象和数组', () => {
  kit.settings.set('obj', { x: 1, y: [1, 2] })
  assert.deepEqual(kit.settings.get('obj', null), { x: 1, y: [1, 2] })
})

test('点分键按字面平铺存', () => {
  kit.settings.set('window.bounds', { width: 1440 })
  assert.deepEqual(kit.settings.get('window.bounds', null), { width: 1440 })
})

test('before-quit 同步落盘', () => {
  kit.settings.set('e', 'quit')
  const handler = stub.__handlers['before-quit']
  assert.ok(handler, '没有注册 before-quit')
  handler()
  assert.equal(JSON.parse(fs.readFileSync(FILE, 'utf8')).e, 'quit')
})

test('will-quit 同步落盘', () => {
  kit.settings.set('f', 'will-quit')
  const handler = stub.__handlers['will-quit']
  assert.ok(handler, '没有注册 will-quit')
  handler()
  assert.equal(JSON.parse(fs.readFileSync(FILE, 'utf8')).f, 'will-quit')
})

test('文件损坏时改名留档并按空对象启动', async () => {
  await kit.settings.flush()
  fs.writeFileSync(FILE, '{ 这不是 json')

  kit = freshKit()
  kit.bootstrap(CONFIG)

  assert.equal(fs.existsSync(BAD), true, 'settings.bad.json 不存在')
  assert.equal(kit.settings.get('a', 1), 1)
})

test('根节点不是对象时同样按空对象处理', async () => {
  await kit.settings.flush()
  fs.writeFileSync(FILE, '[1, 2, 3]')

  kit = freshKit()
  kit.bootstrap(CONFIG)

  assert.equal(kit.settings.get('a', 1), 1)
})
