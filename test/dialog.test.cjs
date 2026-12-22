const { test } = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const userData = path.join(os.tmpdir(), 'kit-test-dialog')
const workDir = path.join(os.tmpdir(), 'kit-test-dialog-files')
process.env.KIT_TEST_USERDATA = userData

const { stub, freshKit } = require('./helpers.cjs')

const LOG_DIR = path.join(userData, 'logs')

const pad = (value, width = 2) => String(value).padStart(width, '0')
const dateOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const todayFile = () => path.join(LOG_DIR, `${dateOf(new Date())}.log`)
const readToday = () => (fs.existsSync(todayFile()) ? fs.readFileSync(todayFile(), 'utf8') : '')

function startKit({ features = { dialog: true } } = {}) {
  stub.__dialog.reset()
  stub.__ipc.reset()
  stub.__crash.reset()
  stub.__lock.reset()
  stub.__setPackaged(true)
  stub.__setReady(true)
  stub.__instances.length = 0

  fs.rmSync(userData, { recursive: true, force: true })
  fs.rmSync(workDir, { recursive: true, force: true })
  fs.mkdirSync(workDir, { recursive: true })

  const kit = freshKit()
  kit.bootstrap({ appId: 'com.example.test', productName: 'Test', features, log: { level: 'debug' } })
  return kit
}

test('能力未启用：返回空值并记 warn，不调用系统对话框', async () => {
  const kit = startKit({ features: {} })

  assert.equal(await kit.dialog.openFile(), null)
  assert.deepEqual(await kit.dialog.openFiles(), [])
  assert.equal(await kit.dialog.selectDirectory(), null)
  assert.equal(await kit.dialog.save(), null)
  assert.equal(stub.__dialog.calls.length, 0)
  assert.match(readToday(), /WARN +\[dialog\] 对话框能力未启用/)
})

test('openFile 成功：返回路径，带上 openFile 属性，记住目录', async () => {
  const kit = startKit()
  const file = path.join(workDir, 'a.txt')
  stub.__dialog.setOpenResult({ canceled: false, filePaths: [file] })

  assert.equal(await kit.dialog.openFile({ title: '选文件', filters: [{ name: '文本', extensions: ['txt'] }] }), file)

  const [call] = stub.__dialog.calls
  const options = call.args[call.args.length - 1]
  assert.deepEqual(options.properties, ['openFile'])
  assert.equal(options.title, '选文件')
  assert.deepEqual(options.filters, [{ name: '文本', extensions: ['txt'] }])
  assert.equal(kit.settings.get('dialog.lastDir', ''), workDir)
  assert.match(readToday(), /DEBUG +\[dialog\] 打开文件/)
})

test('openFile 取消：返回 null 并记 debug', async () => {
  const kit = startKit()
  stub.__dialog.setOpenResult({ canceled: true, filePaths: [] })

  assert.equal(await kit.dialog.openFile(), null)
  assert.match(readToday(), /DEBUG +\[dialog\] 取消选择 \{"kind":"openFile"\}/)
})

test('openFiles：带 multiSelections，返回全部路径，取消返回 []', async () => {
  const kit = startKit()
  const files = [path.join(workDir, 'a.txt'), path.join(workDir, 'b.txt')]
  stub.__dialog.setOpenResult({ canceled: false, filePaths: files })

  assert.deepEqual(await kit.dialog.openFiles(), files)
  const options = stub.__dialog.calls[0].args[0]
  assert.deepEqual(options.properties, ['openFile', 'multiSelections'])

  stub.__dialog.setOpenResult({ canceled: true, filePaths: [] })
  assert.deepEqual(await kit.dialog.openFiles(), [])
})

test('selectDirectory：带 openDirectory 和 createDirectory', async () => {
  const kit = startKit()
  const dir = path.join(workDir, 'sub')
  stub.__dialog.setOpenResult({ canceled: false, filePaths: [dir] })

  assert.equal(await kit.dialog.selectDirectory(), dir)
  const options = stub.__dialog.calls[0].args[0]
  assert.deepEqual(options.properties, ['openDirectory', 'createDirectory'])
  assert.equal(kit.settings.get('dialog.lastDir', ''), workDir)
})

test('save：返回路径，取消返回 null', async () => {
  const kit = startKit()
  const target = path.join(workDir, 'out.pdf')
  stub.__dialog.setSaveResult({ canceled: false, filePath: target })

  assert.equal(await kit.dialog.save({ defaultPath: 'out.pdf' }), target)
  const call = stub.__dialog.calls[0]
  assert.equal(call.kind, 'save')
  assert.equal(call.args[0].defaultPath, 'out.pdf')
  assert.equal(kit.settings.get('dialog.lastDir', ''), workDir)

  stub.__dialog.setSaveResult({ canceled: true, filePath: undefined })
  assert.equal(await kit.dialog.save(), null)
  assert.match(readToday(), /DEBUG +\[dialog\] 取消选择 \{"kind":"save"\}/)
})

test('记住上次目录：下次作为默认路径；显式 defaultPath 优先；remember false 不读不写', async () => {
  const kit = startKit()
  const file = path.join(workDir, 'a.txt')
  stub.__dialog.setOpenResult({ canceled: false, filePaths: [file] })
  await kit.dialog.openFile()

  await kit.dialog.openFile()
  assert.equal(stub.__dialog.calls[1].args[0].defaultPath, workDir)

  await kit.dialog.openFile({ defaultPath: '/explicit' })
  assert.equal(stub.__dialog.calls[2].args[0].defaultPath, '/explicit')

  await kit.dialog.openFile({ remember: false })
  assert.equal(stub.__dialog.calls[3].args[0].defaultPath, undefined)

  const other = path.join(os.tmpdir(), 'kit-test-dialog-other')
  fs.mkdirSync(other, { recursive: true })
  stub.__dialog.setOpenResult({ canceled: false, filePaths: [path.join(other, 'c.txt')] })
  await kit.dialog.openFile({ remember: false })
  assert.equal(kit.settings.get('dialog.lastDir', ''), workDir)
  fs.rmSync(other, { recursive: true, force: true })
})

test('上次目录被删掉：忽略，不报错', async () => {
  const kit = startKit()
  kit.settings.set('dialog.lastDir', path.join(workDir, 'gone'))
  stub.__dialog.setOpenResult({ canceled: false, filePaths: [path.join(workDir, 'a.txt')] })

  await kit.dialog.openFile()
  assert.equal(stub.__dialog.calls[0].args[0].defaultPath, undefined)
})

test('挂在当前聚焦窗口上，没有聚焦窗口时用应用级对话框', async () => {
  const kit = startKit()
  const win = kit.createWindow({ preload: '/p.js', renderer: '/r.html', id: 'main' })
  stub.__dialog.setOpenResult({ canceled: false, filePaths: [path.join(workDir, 'a.txt')] })

  await kit.dialog.openFile()
  assert.equal(stub.__dialog.calls[0].args.length, 1)

  win.focus()
  await kit.dialog.openFile()
  assert.equal(stub.__dialog.calls[1].args.length, 2)
  assert.equal(stub.__dialog.calls[1].args[0], win)

  stub.__dialog.setSaveResult({ canceled: false, filePath: path.join(workDir, 'b.txt') })
  await kit.dialog.save()
  assert.equal(stub.__dialog.calls[2].args.length, 2)
  assert.equal(stub.__dialog.calls[2].args[0], win)
})

test('底层抛错：记 error，返回空值不抛错', async () => {
  const kit = startKit()
  stub.__dialog.setError(new Error('dialog boom'))

  assert.equal(await kit.dialog.openFile(), null)
  assert.deepEqual(await kit.dialog.openFiles(), [])
  assert.equal(await kit.dialog.selectDirectory(), null)
  assert.equal(await kit.dialog.save(), null)
  assert.match(readToday(), /ERROR +\[dialog\] 打开对话框失败 Error: dialog boom/)
})
