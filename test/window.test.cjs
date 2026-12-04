const { test } = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const userData = path.join(os.tmpdir(), 'kit-test-window')
fs.rmSync(userData, { recursive: true, force: true })
process.env.KIT_TEST_USERDATA = userData

const { stub, freshKit } = require('./helpers.cjs')

const { bootstrap, createWindow, settings } = freshKit()

const PRELOAD = '/app/out/preload/preload.js'
const RENDERER = '/app/out/renderer/index.html'
const CONFIG = {
  appId: 'com.example.test',
  productName: 'Test',
  window: { width: 1200, height: 800, minWidth: 900, minHeight: 600 },
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const lastWindow = () => stub.__instances[stub.__instances.length - 1]

bootstrap(CONFIG)

test('首次启动用配置尺寸并居中', () => {
  const win = createWindow({ preload: PRELOAD, renderer: RENDERER })
  assert.equal(win.options.width, 1200)
  assert.equal(win.options.height, 800)
  assert.equal(win.options.center, true)
  assert.equal(win.options.x, undefined)
})

test('默认不显示，ready-to-show 后才显示', () => {
  const win = lastWindow()
  assert.equal(win.options.show, false)
  assert.equal(win.shown, false)
  win.emit('ready-to-show')
  assert.equal(win.shown, true)
})

test('安全选项默认打开', () => {
  const web = lastWindow().options.webPreferences
  assert.equal(web.preload, PRELOAD)
  assert.equal(web.contextIsolation, true)
  assert.equal(web.nodeIntegration, false)
  assert.equal(web.sandbox, true)
})

test('生产环境 loadFile', () => {
  assert.deepEqual(lastWindow().loaded, { type: 'file', value: RENDERER })
})

test('开发环境 loadURL', () => {
  process.env.ELECTRON_RENDERER_URL = 'http://localhost:5173'
  const win = createWindow({ preload: PRELOAD, renderer: RENDERER })
  assert.deepEqual(win.loaded, { type: 'url', value: 'http://localhost:5173' })
  delete process.env.ELECTRON_RENDERER_URL
})

test('记忆的位置尺寸生效', () => {
  settings.set('window.main.bounds', { x: 100, y: 80, width: 1000, height: 700 })
  const win = createWindow({ preload: PRELOAD, renderer: RENDERER })
  assert.equal(win.options.x, 100)
  assert.equal(win.options.y, 80)
  assert.equal(win.options.width, 1000)
  assert.equal(win.options.height, 700)
  assert.equal(win.options.center, false)
})

test('坐标在屏幕外时回主屏居中', () => {
  settings.set('window.main.bounds', { x: -99999, y: -99999, width: 1200, height: 800 })
  const win = createWindow({ preload: PRELOAD, renderer: RENDERER })
  assert.equal(win.options.x, 120)
  assert.equal(win.options.y, 50)
  assert.equal(win.options.width, 1200)
})

test('尺寸超过屏幕时裁剪', () => {
  settings.set('window.main.bounds', { x: 0, y: 0, width: 99999, height: 800 })
  const win = createWindow({ preload: PRELOAD, renderer: RENDERER })
  assert.equal(win.options.width, 1440)
  assert.equal(win.options.height, 800)
})

test('部分可见时平移进屏幕', () => {
  settings.set('window.main.bounds', { x: 1200, y: 0, width: 400, height: 400 })
  const win = createWindow({ preload: PRELOAD, renderer: RENDERER })
  assert.equal(win.options.x, 1040)
  assert.equal(win.options.width, 400)
})

test('脏数据当没有记忆处理', () => {
  settings.set('window.main.bounds', 'not-an-object')
  const win = createWindow({ preload: PRELOAD, renderer: RENDERER })
  assert.equal(win.options.center, true)
})

test('remember false 不读记忆', () => {
  settings.set('window.main.bounds', { x: 100, y: 80, width: 1000, height: 700 })
  const win = createWindow({ preload: PRELOAD, renderer: RENDERER, remember: false })
  assert.equal(win.options.center, true)
  assert.equal(win.options.width, 1200)
})

test('remember false 清掉已有记忆', () => {
  assert.equal(settings.has('window.main.bounds'), false)
  assert.equal(settings.has('window.main.maximized'), false)
})

test('remember false 之后不再写入', () => {
  const win = createWindow({ preload: PRELOAD, renderer: RENDERER, remember: false })
  win.bounds = { x: 5, y: 5, width: 700, height: 500 }
  win.emit('move')
  win.emit('close')
  assert.equal(settings.has('window.main.bounds'), false)
})

test('多窗口按 id 分开读', () => {
  settings.set('window.second.bounds', { x: 300, y: 200, width: 600, height: 400 })
  const win = createWindow({ id: 'second', preload: PRELOAD, renderer: RENDERER })
  assert.equal(win.options.x, 300)
  assert.equal(win.options.y, 200)
  assert.equal(win.options.width, 600)
})

test('关闭一个窗口的 remember 不影响另一个', () => {
  settings.set('window.third.bounds', { x: 50, y: 60, width: 500, height: 400 })
  createWindow({ id: 'third', preload: PRELOAD, renderer: RENDERER, remember: false })
  assert.equal(settings.has('window.third.bounds'), false)
  assert.deepEqual(settings.get('window.second.bounds', null), {
    x: 300,
    y: 200,
    width: 600,
    height: 400,
  })
})

test('移动后不立即写盘', () => {
  settings.remove('window.main.bounds')
  const win = createWindow({ preload: PRELOAD, renderer: RENDERER })
  win.bounds = { x: 10, y: 20, width: 1000, height: 700 }
  win.emit('move')
  assert.equal(settings.has('window.main.bounds'), false)
})

test('移动停止 300ms 后写盘', async () => {
  await sleep(450)
  assert.deepEqual(settings.get('window.main.bounds', null), {
    x: 10,
    y: 20,
    width: 1000,
    height: 700,
  })
})

test('最大化写标记', () => {
  const win = lastWindow()
  win.maximize()
  assert.equal(settings.get('window.main.maximized', false), true)
})

test('最大化期间不覆盖 bounds', async () => {
  const before = settings.get('window.main.bounds', null)
  const win = lastWindow()
  win.bounds = { x: 0, y: 0, width: 1440, height: 900 }
  win.emit('resize')
  await sleep(450)
  assert.deepEqual(settings.get('window.main.bounds', null), before)
})

test('还原写标记', () => {
  lastWindow().unmaximize()
  assert.equal(settings.get('window.main.maximized', true), false)
})

test('最大化状态在下次创建时恢复', () => {
  settings.set('window.main.maximized', true)
  const win = createWindow({ preload: PRELOAD, renderer: RENDERER })
  assert.equal(win.maximized, true)
  settings.set('window.main.maximized', false)
})

test('副屏上的窗口保持原位', () => {
  stub.__setDisplays([
    { workArea: { x: 0, y: 0, width: 1440, height: 900 } },
    { workArea: { x: 1440, y: 0, width: 1440, height: 900 } },
  ])
  settings.set('window.fourth.bounds', { x: 2000, y: 100, width: 800, height: 600 })
  const win = createWindow({ id: 'fourth', preload: PRELOAD, renderer: RENDERER })
  assert.equal(win.options.x, 2000)
})

test('拔掉副屏后窗口回主屏', () => {
  const win = lastWindow()
  stub.__setDisplays([{ workArea: { x: 0, y: 0, width: 1440, height: 900 } }])
  stub.screen.emit('display-removed')
  assert.deepEqual(win.getBounds(), { x: 320, y: 150, width: 800, height: 600 })
})
