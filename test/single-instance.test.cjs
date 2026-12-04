const { test } = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const userData = path.join(os.tmpdir(), 'kit-test-single')
fs.rmSync(userData, { recursive: true, force: true })
process.env.KIT_TEST_USERDATA = userData

const { stub, freshKit } = require('./helpers.cjs')

const PRELOAD = '/app/out/preload/preload.js'
const RENDERER = '/app/out/renderer/index.html'
const CONFIG = { appId: 'com.example.test', productName: 'Test' }

const secondLaunch = () => stub.__emit('second-instance', null, ['electron', '.'], '/tmp')

let kit = freshKit()

test('首次启动拿到锁，返回 true', () => {
  stub.__lock.reset()
  assert.equal(kit.bootstrap(CONFIG), true)
  assert.equal(stub.__lock.calls, 1)
})

test('重复 bootstrap 不再请求锁', () => {
  assert.equal(kit.bootstrap(CONFIG), true)
  assert.equal(stub.__lock.calls, 1, '重复请求了锁')
})

test('拿不到锁时返回 false 并退出', () => {
  stub.__lock.reset()
  stub.__lock.fail()

  const next = freshKit()
  assert.equal(next.bootstrap(CONFIG), false)
  assert.equal(stub.__lock.quits, 1, '没有调用 app.quit')

  stub.__lock.reset()
})

test('拿不到锁时不初始化 settings', () => {
  stub.__lock.fail()
  const next = freshKit()
  next.bootstrap(CONFIG)

  assert.throws(() => next.settings.get('a', 1), /settings 未初始化/)
  stub.__lock.reset()
})

test('拿不到锁时不注册 second-instance', () => {
  stub.__lock.fail()
  const next = freshKit()
  next.bootstrap(CONFIG)

  delete stub.__handlers['second-instance']
  next.bootstrap(CONFIG)
  assert.equal(stub.__handlers['second-instance'], undefined)

  stub.__lock.reset()
})

test('二次启动唤起最小化且隐藏的窗口', () => {
  const next = freshKit()
  next.bootstrap(CONFIG)

  const win = next.createWindow({ preload: PRELOAD, renderer: RENDERER })
  win.emit('ready-to-show')
  win.minimized = true
  win.hide()
  win.focused = false

  secondLaunch()

  assert.equal(win.minimized, false, '没有还原')
  assert.equal(win.shown, true, '没有显示')
  assert.equal(win.focused, true, '没有聚焦')
})

test('二次启动只唤起 main，不动其他窗口', () => {
  const next = freshKit()
  next.bootstrap(CONFIG)

  const main = next.createWindow({ preload: PRELOAD, renderer: RENDERER })
  const second = next.createWindow({ id: 'second', preload: PRELOAD, renderer: RENDERER })
  main.emit('ready-to-show')
  second.emit('ready-to-show')
  second.focused = false

  secondLaunch()

  assert.equal(second.focused, false, '错误地唤起了其他窗口')
})

test('窗口不存在时二次启动不抛错', () => {
  const next = freshKit()
  next.bootstrap(CONFIG)
  assert.doesNotThrow(secondLaunch)
})

test('windowId 传 false 时不唤起', () => {
  const next = freshKit()
  next.acquireSingleInstance({ windowId: false })
  next.bootstrap(CONFIG)

  const win = next.createWindow({ preload: PRELOAD, renderer: RENDERER })
  win.emit('ready-to-show')
  win.focused = false

  secondLaunch()

  assert.equal(win.focused, false)
})

test('getWindow 取到窗口，关闭后取不到', () => {
  const next = freshKit()
  next.bootstrap(CONFIG)

  const win = next.createWindow({ preload: PRELOAD, renderer: RENDERER })
  assert.equal(next.getWindow('main'), win)
  assert.equal(next.getWindow('nope'), undefined)

  win.emit('closed')
  assert.equal(next.getWindow('main'), undefined)
})

test('focusWindow 找不到窗口时返回 false', () => {
  const next = freshKit()
  next.bootstrap(CONFIG)
  assert.equal(next.focusWindow('nope'), false)
})
