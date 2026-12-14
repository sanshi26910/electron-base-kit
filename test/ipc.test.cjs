const { test } = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const userData = path.join(os.tmpdir(), 'kit-test-ipc')
fs.rmSync(userData, { recursive: true, force: true })
process.env.KIT_TEST_USERDATA = userData

const { stub, freshKit } = require('./helpers.cjs')

const LOG_DIR = path.join(userData, 'logs')
const CONFIG = { appId: 'com.example.test', productName: 'Test' }

const pad = (value, width = 2) => String(value).padStart(width, '0')
const dateOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const todayFile = () => path.join(LOG_DIR, `${dateOf(new Date())}.log`)
const readToday = () => (fs.existsSync(todayFile()) ? fs.readFileSync(todayFile(), 'utf8') : '')

/** 每轮重建 kit，清掉通道注册和日志 */
function startKit(config = CONFIG) {
  stub.__ipc.reset()
  stub.__crash.reset()
  const kit = freshKit()
  kit.bootstrap(config)
  return kit
}

test('注册后能拿到结果信封', async () => {
  const kit = startKit()
  kit.ipc.handle('app:version', () => '1.2.3')

  const result = await stub.__ipc.invoke('app:version')

  assert.deepEqual(result, { ok: true, data: '1.2.3' })
})

test('异步 handler 正常返回', async () => {
  const kit = startKit()
  kit.ipc.handle('order:list', async (payload) => [{ page: payload.page }])

  const result = await stub.__ipc.invoke('order:list', { page: 2 })

  assert.deepEqual(result, { ok: true, data: [{ page: 2 }] })
})

test('handler 抛错转成 ok:false，堆栈不透传', async () => {
  const kit = startKit()
  kit.ipc.handle('order:detail', () => {
    throw new Error('订单不存在')
  })

  const result = await stub.__ipc.invoke('order:detail')

  assert.equal(result.ok, false)
  assert.equal(result.error.message, '订单不存在')
  assert.equal(result.error.stack, undefined)
  assert.ok(!JSON.stringify(result).includes('at '))
})

test('Error 上的 code 带出来', async () => {
  const kit = startKit()
  kit.ipc.handle('order:detail', () => {
    const err = new Error('订单不存在')
    err.code = 'ORDER_NOT_FOUND'
    throw err
  })

  const result = await stub.__ipc.invoke('order:detail')

  assert.equal(result.error.code, 'ORDER_NOT_FOUND')
})

test('抛非 Error 时用 String 兜底', async () => {
  const kit = startKit()
  kit.ipc.handle('order:detail', () => {
    throw '坏了'
  })

  const result = await stub.__ipc.invoke('order:detail')

  assert.equal(result.error.message, '坏了')
  assert.equal(result.error.code, undefined)
})

test('通道名不合规直接抛错', () => {
  const kit = startKit()

  for (const channel of ['orderList', 'Order:list', 'order:', 'order', ':list', 'order:list_all']) {
    assert.throws(() => kit.ipc.handle(channel, () => 1), /通道名不合规/, channel)
  }
})

test('合规的通道名都能注册', () => {
  const kit = startKit()

  for (const channel of ['app:version', 'order:list', 'order:detail-item', 'log:dir', 'a:b']) {
    assert.doesNotThrow(() => kit.ipc.handle(channel, () => 1), channel)
  }
})

test('重复注册抛错并提示通道名', () => {
  const kit = startKit()
  kit.ipc.handle('app:version', () => '1')

  assert.throws(() => kit.ipc.handle('app:version', () => '2'), /app:version.*已注册/)
})

test('remove 之后可以重新注册', () => {
  const kit = startKit()
  kit.ipc.handle('app:version', () => '1')

  kit.ipc.remove('app:version')
  assert.doesNotThrow(() => kit.ipc.handle('app:version', () => '2'))
})

test('remove 没注册过的通道不抛错', () => {
  const kit = startKit()
  assert.doesNotThrow(() => kit.ipc.remove('nothing:here'))
})

test('成功调用记 debug，带耗时', async () => {
  const kit = startKit()
  kit.ipc.handle('app:version', () => '1')

  await stub.__ipc.invoke('app:version')

  assert.match(readToday(), /DEBUG \[ipc\] app:version \d+ms/)
})

test('失败记 error，带堆栈', async () => {
  const kit = startKit()
  kit.ipc.handle('order:detail', () => {
    throw new Error('订单不存在')
  })

  await stub.__ipc.invoke('order:detail')

  const content = readToday()
  assert.match(content, /ERROR \[ipc\] order:detail 失败 \d+ms/)
  assert.ok(content.includes('订单不存在'))
  assert.match(content, /\n {4}at /)
})

test('成功日志带上 payload', async () => {
  const kit = startKit()
  kit.ipc.handle('order:list', (payload) => [{ id: 1 }])

  await stub.__ipc.invoke('order:list', { page: 2, size: 20 })

  assert.match(readToday(), /DEBUG +\[ipc\] order:list \d+ms \{"page":2,"size":20\}/)
})

test('失败日志带上 payload 和堆栈', async () => {
  const kit = startKit()
  kit.ipc.handle('order:detail', () => {
    throw new Error('订单不存在')
  })

  await stub.__ipc.invoke('order:detail', { id: 'A123' })

  const content = readToday()
  assert.match(content, /ERROR \[ipc\] order:detail 失败 \d+ms \{"id":"A123"\} Error: 订单不存在/)
  assert.match(content, /\n {4}at /)
})

test('无参数通道的日志不带 undefined', async () => {
  const kit = startKit()
  kit.ipc.handle('app:version', () => '1.2.3')

  await stub.__ipc.invoke('app:version')

  const line = readToday()
    .split('\n')
    .find((l) => l.includes('app:version'))
  assert.ok(line, '日志里应该有 app:version')
  assert.ok(!line.includes('undefined'), `日志不该出现 undefined：${line}`)
})

test('payload 不可序列化时日志照写，不影响返回', async () => {
  const kit = startKit()
  const loop = { name: 'x' }
  loop.self = loop

  kit.ipc.handle('order:loop', () => 'ok')

  const result = await stub.__ipc.invoke('order:loop', loop)

  assert.equal(result.ok, true)
  assert.ok(readToday().includes('order:loop'))
})

test('推送写到窗口的 webContents', () => {
  const kit = startKit()
  kit.createWindow({ preload: '/p.js', renderer: '/r.html', id: 'main' })

  const ok = kit.ipc.send('navigate', { path: '/x' })
  const win = kit.getWindow('main')

  assert.equal(ok, true)
  assert.deepEqual(win.webContents.sent, [{ channel: 'navigate', payload: { path: '/x' } }])
})

test('窗口不存在时推送返回 false，不抛错', () => {
  const kit = startKit()

  let ok = null
  assert.doesNotThrow(() => {
    ok = kit.ipc.send('navigate', { path: '/x' })
  })

  assert.equal(ok, false)
  assert.match(readToday(), /推送时窗口不存在 navigate/)
})

test('推送到指定窗口', () => {
  const kit = startKit()
  kit.createWindow({ preload: '/p.js', renderer: '/r.html', id: 'main' })
  kit.createWindow({ preload: '/p.js', renderer: '/r.html', id: 'settings' })

  kit.ipc.send('reload', null, 'settings')

  assert.equal(kit.getWindow('settings').webContents.sent.length, 1)
  assert.equal(kit.getWindow('main').webContents.sent.length, 0)
})

test('推送通道名不校验格式，只拒绝空串', () => {
  const kit = startKit()
  kit.createWindow({ preload: '/p.js', renderer: '/r.html', id: 'main' })

  assert.doesNotThrow(() => kit.ipc.send('navigate', {}))
  assert.throws(() => kit.ipc.send(''), /不能为空/)
})
