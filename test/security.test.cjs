const { test } = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const userData = path.join(os.tmpdir(), 'kit-test-security')
fs.rmSync(userData, { recursive: true, force: true })
process.env.KIT_TEST_USERDATA = userData

const { stub, freshKit } = require('./helpers.cjs')

const CONFIG = { appId: 'com.example.test', productName: 'Test' }

/** 假的 webContents，只要 setWindowOpenHandler 和事件 */
function makeContents() {
  const contents = new EventEmitter()
  contents.windowOpenHandler = null
  contents.setWindowOpenHandler = (fn) => {
    contents.windowOpenHandler = fn
  }
  return contents
}

function attach(contents) {
  stub.__emit('web-contents-created', null, contents)
  return contents
}

let kit = freshKit()
kit.bootstrap(CONFIG)

test('外部链接走系统浏览器，窗口不开', () => {
  stub.__security.reset()
  const contents = attach(makeContents())

  const result = contents.windowOpenHandler({ url: 'https://example.com/a' })
  assert.deepEqual(result, { action: 'deny' })
  assert.deepEqual(stub.__security.external, ['https://example.com/a'])
})

test('内部 file:// 不开新窗口也不转浏览器', () => {
  stub.__security.reset()
  const contents = attach(makeContents())

  contents.windowOpenHandler({ url: 'file:///app/out/renderer/index.html' })
  assert.deepEqual(stub.__security.external, [])
})

test('自定义协议不转浏览器', () => {
  stub.__security.reset()
  const contents = attach(makeContents())

  contents.windowOpenHandler({ url: 'myapp://evil' })
  assert.deepEqual(stub.__security.external, [])
})

test('开发模式下的 Vite 地址算内部', () => {
  stub.__security.reset()
  const original = process.env.ELECTRON_RENDERER_URL
  process.env.ELECTRON_RENDERER_URL = 'http://localhost:5173/'

  try {
    const contents = attach(makeContents())
    contents.windowOpenHandler({ url: 'http://localhost:5173/index.html' })
    assert.deepEqual(stub.__security.external, [])
  } finally {
    if (original === undefined) delete process.env.ELECTRON_RENDERER_URL
    else process.env.ELECTRON_RENDERER_URL = original
  }
})

test('导航到外部地址被拦下并转浏览器', () => {
  stub.__security.reset()
  const contents = attach(makeContents())

  let prevented = false
  contents.emit('will-navigate', { preventDefault: () => (prevented = true) }, 'https://example.com')

  assert.equal(prevented, true)
  assert.deepEqual(stub.__security.external, ['https://example.com'])
})

test('导航到自身页面放行', () => {
  stub.__security.reset()
  const contents = attach(makeContents())

  let prevented = false
  contents.emit('will-navigate', { preventDefault: () => (prevented = true) }, 'file:///app/index.html')

  assert.equal(prevented, false)
  assert.deepEqual(stub.__security.external, [])
})

test('webview 挂载被拦', () => {
  const contents = attach(makeContents())

  let prevented = false
  contents.emit('will-attach-webview', { preventDefault: () => (prevented = true) })

  assert.equal(prevented, true)
})

test('权限默认全部拒绝', () => {
  const next = freshKit()
  next.bootstrap(CONFIG)

  let result = null
  stub.__security.permissionHandler(null, 'media', (ok) => (result = ok))
  assert.equal(result, false)
})

test('权限白名单内的放行', () => {
  const next = freshKit()
  next.bootstrap({ ...CONFIG, security: { permissions: ['media'] } })

  let media = null
  let geo = null
  stub.__security.permissionHandler(null, 'media', (ok) => (media = ok))
  stub.__security.permissionHandler(null, 'geolocation', (ok) => (geo = ok))

  assert.equal(media, true)
  assert.equal(geo, false)
})

test('check 处理器和白名单一致', () => {
  const next = freshKit()
  next.bootstrap({ ...CONFIG, security: { permissions: ['media'] } })

  assert.equal(stub.__security.checkHandler(null, 'media'), true)
  assert.equal(stub.__security.checkHandler(null, 'geolocation'), false)
})

test('重复 bootstrap 不重复注册', () => {
  stub.__security.reset()
  const next = freshKit()

  next.bootstrap(CONFIG)
  next.bootstrap(CONFIG)

  assert.equal(stub.__security.permissionSetCount, 1)
})
