const { test } = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const userData = path.join(os.tmpdir(), 'kit-test-autolaunch')
const xdgDir = path.join(os.tmpdir(), 'kit-test-autolaunch-xdg')
process.env.KIT_TEST_USERDATA = userData
process.env.XDG_CONFIG_HOME = xdgDir

const { stub, freshKit } = require('./helpers.cjs')

const LOG_DIR = path.join(userData, 'logs')
const DESKTOP_FILE = path.join(xdgDir, 'autostart', 'com.example.test.desktop')

const pad = (value, width = 2) => String(value).padStart(width, '0')
const dateOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const todayFile = () => path.join(LOG_DIR, `${dateOf(new Date())}.log`)
const readToday = () => (fs.existsSync(todayFile()) ? fs.readFileSync(todayFile(), 'utf8') : '')

function setPlatform(value) {
  Object.defineProperty(process, 'platform', { value })
}

function startKit({ features = { autolaunch: true }, platform = 'darwin', packaged = true } = {}) {
  stub.__login.reset()
  stub.__ipc.reset()
  stub.__crash.reset()
  stub.__lock.reset()
  stub.__setPackaged(packaged)
  stub.__setReady(true)
  setPlatform(platform)

  fs.rmSync(userData, { recursive: true, force: true })
  fs.rmSync(xdgDir, { recursive: true, force: true })

  const kit = freshKit()
  kit.bootstrap({ appId: 'com.example.test', productName: 'Test', features, log: { level: 'debug' } })
  return kit
}

test('能力未启用：返回 false 并记 warn', () => {
  const kit = startKit({ features: {} })

  assert.equal(kit.autolaunch.enable(), false)
  assert.equal(kit.autolaunch.disable(), false)
  assert.equal(kit.autolaunch.set(true), false)
  assert.equal(kit.autolaunch.isEnabled(), false)
  assert.match(readToday(), /WARN +\[autolaunch\] 开机自启能力未启用/)
})

test('开发模式：不写入登录项，返回 false 并记 warn', () => {
  const kit = startKit({ packaged: false })

  assert.equal(kit.autolaunch.enable(), false)
  assert.equal(kit.autolaunch.disable(), false)
  assert.equal(stub.__login.calls.length, 0)
  assert.match(readToday(), /WARN +\[autolaunch\] 开发模式下不写入开机自启/)
})

test('不支持的平台：supported 为 false，enable 返回 false', () => {
  const kit = startKit({ platform: 'freebsd' })

  assert.equal(kit.autolaunch.supported, false)
  assert.equal(kit.autolaunch.enable(), false)
  assert.equal(kit.autolaunch.isEnabled(), false)
  assert.match(readToday(), /WARN +\[autolaunch\] 当前平台不支持开机自启/)
})

test('macOS：enable 写 openAtLogin 并回读，disable 关闭', () => {
  const kit = startKit({ platform: 'darwin' })
  assert.equal(kit.autolaunch.supported, true)
  assert.equal(kit.autolaunch.isEnabled(), false)

  assert.equal(kit.autolaunch.enable(), true)
  assert.deepEqual(stub.__login.calls, [{ openAtLogin: true }])
  assert.equal(kit.autolaunch.isEnabled(), true)
  assert.match(readToday(), /INFO +\[autolaunch\] 已开启开机自启/)

  assert.equal(kit.autolaunch.disable(), true)
  assert.deepEqual(stub.__login.calls[1], { openAtLogin: false })
  assert.equal(kit.autolaunch.isEnabled(), false)
  assert.match(readToday(), /INFO +\[autolaunch\] 已关闭开机自启/)
})

test('macOS：需要用户批准时（requires-approval）视为未生效', () => {
  const kit = startKit({ platform: 'darwin' })
  const original = stub.app.setLoginItemSettings
  const originalGet = stub.app.getLoginItemSettings
  stub.app.setLoginItemSettings = () => {}
  stub.app.getLoginItemSettings = () => ({ openAtLogin: true, status: 'requires-approval' })

  try {
    assert.equal(kit.autolaunch.enable(), false)
    assert.equal(kit.autolaunch.isEnabled(), false)
    assert.match(readToday(), /WARN +\[autolaunch\] 开机自启未生效/)
  } finally {
    stub.app.setLoginItemSettings = original
    stub.app.getLoginItemSettings = originalGet
  }
})

test('Windows：走 setLoginItemSettings，set 分派到 enable / disable', () => {
  const kit = startKit({ platform: 'win32' })

  assert.equal(kit.autolaunch.set(true), true)
  assert.equal(kit.autolaunch.isEnabled(), true)
  assert.equal(kit.autolaunch.set(false), true)
  assert.equal(kit.autolaunch.isEnabled(), false)
  assert.deepEqual(stub.__login.calls, [{ openAtLogin: true }, { openAtLogin: false }])
})

test('Linux：写 .desktop 文件，isEnabled 看文件存在，disable 删除', () => {
  const kit = startKit({ platform: 'linux' })

  assert.equal(kit.autolaunch.isEnabled(), false)
  assert.equal(kit.autolaunch.enable(), true)
  assert.equal(kit.autolaunch.isEnabled(), true)
  assert.equal(stub.__login.calls.length, 0)

  const content = fs.readFileSync(DESKTOP_FILE, 'utf8')
  assert.match(content, /^\[Desktop Entry\]/)
  assert.match(content, /^Type=Application$/m)
  assert.match(content, /^Name=TestApp$/m)
  assert.match(content, /^X-GNOME-Autostart-enabled=true$/m)
  assert.ok(content.includes(`Exec=${process.execPath}`) || content.includes(`Exec="${process.execPath}"`))

  assert.equal(kit.autolaunch.disable(), true)
  assert.equal(fs.existsSync(DESKTOP_FILE), false)
  assert.equal(kit.autolaunch.isEnabled(), false)
})

test('Linux：APPIMAGE 环境变量优先作为 Exec，含空格时加引号转义', () => {
  const kit = startKit({ platform: 'linux' })
  process.env.APPIMAGE = '/opt/My Apps/demo.AppImage'

  try {
    assert.equal(kit.autolaunch.enable(), true)
    const content = fs.readFileSync(DESKTOP_FILE, 'utf8')
    assert.match(content, /^Exec="\/opt\/My Apps\/demo\.AppImage"$/m)
  } finally {
    delete process.env.APPIMAGE
  }
})

test('Linux：disable 时文件不存在也返回 true', () => {
  const kit = startKit({ platform: 'linux' })

  assert.equal(kit.autolaunch.disable(), true)
  assert.equal(kit.autolaunch.isEnabled(), false)
})

test('底层抛错：记 error 返回 false，不抛错', () => {
  const kit = startKit({ platform: 'darwin' })
  const original = stub.app.setLoginItemSettings
  stub.app.setLoginItemSettings = () => {
    throw new Error('login boom')
  }

  try {
    assert.equal(kit.autolaunch.enable(), false)
    assert.equal(kit.autolaunch.disable(), false)
    assert.match(readToday(), /ERROR +\[autolaunch\] 开启开机自启失败 Error: login boom/)
    assert.match(readToday(), /ERROR +\[autolaunch\] 关闭开机自启失败 Error: login boom/)
  } finally {
    stub.app.setLoginItemSettings = original
  }
})
