const { test } = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const userData = path.join(os.tmpdir(), 'kit-test-tray')
fs.rmSync(userData, { recursive: true, force: true })
process.env.KIT_TEST_USERDATA = userData

const { stub, freshKit } = require('./helpers.cjs')

const LOG_DIR = path.join(userData, 'logs')
const ICON = path.join(userData, 'tray.png')

const pad = (value, width = 2) => String(value).padStart(width, '0')
const dateOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const todayFile = () => path.join(LOG_DIR, `${dateOf(new Date())}.log`)
const readToday = () => (fs.existsSync(todayFile()) ? fs.readFileSync(todayFile(), 'utf8') : '')

function setPlatform(value) {
  Object.defineProperty(process, 'platform', { value })
}

function startKit({ features = { tray: true }, platform = 'darwin' } = {}) {
  stub.__tray.reset()
  stub.__ipc.reset()
  stub.__crash.reset()
  stub.__lock.reset()
  stub.__setPackaged(true)
  setPlatform(platform)

  fs.mkdirSync(userData, { recursive: true })
  if (!fs.existsSync(ICON)) fs.writeFileSync(ICON, 'png')
  fs.rmSync(LOG_DIR, { recursive: true, force: true })

  const kit = freshKit()
  kit.bootstrap({ appId: 'com.example.test', productName: 'Test', features, log: { level: 'debug' } })
  return kit
}

test('能力未启用：create 返回 false 并记 warn', () => {
  const kit = startKit({ features: {} })

  assert.equal(kit.tray.create({ icon: ICON }), false)
  assert.equal(stub.__tray.instances.length, 0)
  assert.match(readToday(), /WARN +\[tray\] 托盘能力未启用/)
})

test('图标读不到：create 返回 false 并记 error', () => {
  const kit = startKit()

  assert.equal(kit.tray.create({ icon: path.join(userData, 'missing.png') }), false)
  assert.equal(stub.__tray.instances.length, 0)
  assert.equal(kit.tray.isCreated, false)
  assert.match(readToday(), /ERROR +\[tray\] 托盘图标不存在或无法读取/)
})

test('create 成功：默认提示是应用名，默认菜单三项', () => {
  const kit = startKit()

  assert.equal(kit.tray.create({ icon: ICON }), true)
  assert.equal(kit.tray.isCreated, true)

  const [instance] = stub.__tray.instances
  assert.equal(instance.tooltip, 'TestApp')
  assert.deepEqual(
    instance.contextMenu.template.map((item) => item.label ?? item.type),
    ['显示主窗口', 'separator', '退出'],
  )
  assert.match(readToday(), /INFO +\[tray\] 托盘已创建/)
})

test('默认菜单：显示主窗口唤起 main，退出调 app.quit', () => {
  const kit = startKit()
  kit.tray.create({ icon: ICON })
  const win = kit.createWindow({ preload: '/p.js', renderer: '/r.html', id: 'main' })
  win.minimize()
  stub.__lock.reset()

  const template = stub.__tray.instances[0].contextMenu.template
  template[0].click()
  assert.equal(win.isMinimized(), false)
  assert.equal(win.isVisible(), true)
  assert.equal(win.focused, true)

  template[2].click()
  assert.equal(stub.__lock.quits, 1)
})

test('自定义菜单：结构透传，点击回调抛错被接住', () => {
  const kit = startKit()
  kit.tray.create({ icon: ICON })

  let clicked = 0
  kit.tray.setMenu([
    { label: '正常', click: () => (clicked += 1) },
    { type: 'separator' },
    { label: '禁用', enabled: false },
    { label: '勾选', type: 'checkbox', checked: true },
    { label: '子菜单', submenu: [{ label: '子项', visible: true }] },
    {
      label: '抛错',
      click: () => {
        throw new Error('boom')
      },
    },
  ])

  const template = stub.__tray.menus[stub.__tray.menus.length - 1].template
  assert.equal(template.length, 6)
  assert.equal(template[2].enabled, false)
  assert.equal(template[3].type, 'checkbox')
  assert.equal(template[3].checked, true)
  assert.equal(template[4].submenu[0].label, '子项')
  assert.equal(template[4].submenu[0].visible, true)

  template[0].click()
  assert.equal(clicked, 1)

  assert.doesNotThrow(() => template[5].click())
  assert.match(readToday(), /ERROR +\[tray\] 菜单点击回调抛错 Error: boom/)
})

test('左键默认唤起 main 窗口', () => {
  const kit = startKit()
  kit.tray.create({ icon: ICON })
  const win = kit.createWindow({ preload: '/p.js', renderer: '/r.html', id: 'main' })
  win.minimize()

  stub.__tray.instances[0].emit('click')

  assert.equal(win.isMinimized(), false)
  assert.equal(win.isVisible(), true)
  assert.equal(win.focused, true)
})

test('自定义 onClick 覆盖默认，传 null 不响应', () => {
  const kit = startKit()
  kit.tray.create({ icon: ICON, onClick: () => calls.push('custom') })
  const calls = []
  kit.tray.destroy()

  kit.tray.create({ icon: ICON, onClick: () => calls.push('custom') })
  stub.__tray.instances[1].emit('click')
  assert.deepEqual(calls, ['custom'])

  kit.tray.destroy()
  kit.tray.create({ icon: ICON, onClick: null })
  assert.doesNotThrow(() => stub.__tray.instances[2].emit('click'))
  assert.deepEqual(calls, ['custom'])
})

test('onClick 抛错被接住', () => {
  const kit = startKit()
  kit.tray.create({
    icon: ICON,
    onClick: () => {
      throw new Error('click boom')
    },
  })

  assert.doesNotThrow(() => stub.__tray.instances[0].emit('click'))
  assert.match(readToday(), /ERROR +\[tray\] 菜单点击回调抛错 Error: click boom/)
})

test('macOS 角标写 Dock，0 和负数清除，悬停提示不加后缀', () => {
  const kit = startKit({ platform: 'darwin' })
  kit.tray.create({ icon: ICON, tooltip: '我的应用' })

  kit.tray.setBadge(3)
  assert.deepEqual(stub.__tray.dockBadges, ['3'])
  assert.equal(stub.__tray.instances[0].tooltip, '我的应用')

  kit.tray.setBadge(0)
  kit.tray.setBadge(-5)
  assert.deepEqual(stub.__tray.dockBadges, ['3', '', ''])
  assert.equal(stub.__tray.instances[0].tooltip, '我的应用')
})

test('Windows 角标拼进悬停提示，不碰 Dock', () => {
  const kit = startKit({ platform: 'win32' })
  kit.tray.create({ icon: ICON })

  kit.tray.setBadge(2)
  assert.equal(stub.__tray.instances[0].tooltip, 'TestApp (2)')
  assert.deepEqual(stub.__tray.dockBadges, [])

  kit.tray.setTooltip('忙碌中')
  assert.equal(stub.__tray.instances[0].tooltip, '忙碌中 (2)')

  kit.tray.setBadge(0)
  assert.equal(stub.__tray.instances[0].tooltip, '忙碌中')
})

test('destroy 后可重建，退出时自动销毁', () => {
  const kit = startKit()
  kit.tray.create({ icon: ICON })

  kit.tray.destroy()
  assert.equal(stub.__tray.instances[0].destroyed, true)
  assert.equal(kit.tray.isCreated, false)
  assert.match(readToday(), /INFO +\[tray\] 托盘已销毁/)

  assert.equal(kit.tray.create({ icon: ICON }), true)
  assert.equal(stub.__tray.instances.length, 2)
  assert.equal(kit.tray.isCreated, true)

  stub.__emit('will-quit')
  assert.equal(stub.__tray.instances[1].destroyed, true)
})

test('重复 create 返回 false 并记 warn', () => {
  const kit = startKit()
  assert.equal(kit.tray.create({ icon: ICON }), true)
  assert.equal(kit.tray.create({ icon: ICON }), false)

  assert.equal(stub.__tray.instances.length, 1)
  assert.match(readToday(), /WARN +\[tray\] 托盘已创建，先 destroy 再重建/)
})

test('创建前调 setMenu / setTooltip 不抛错', () => {
  const kit = startKit()

  assert.doesNotThrow(() => {
    kit.tray.setMenu([{ label: 'x' }])
    kit.tray.setTooltip('x')
  })
  assert.equal(kit.tray.isCreated, false)
  assert.equal(stub.__tray.menus.length, 0)
})
