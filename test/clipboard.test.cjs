const { test } = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const userData = path.join(os.tmpdir(), 'kit-test-clipboard')
process.env.KIT_TEST_USERDATA = userData

const { stub, freshKit } = require('./helpers.cjs')

const LOG_DIR = path.join(userData, 'logs')
const DATA_URL = 'data:image/png;base64,iVBORw0KGgo='
const b64 = (text) => Buffer.from(text).toString('base64')

const pad = (value, width = 2) => String(value).padStart(width, '0')
const dateOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const todayFile = () => path.join(LOG_DIR, `${dateOf(new Date())}.log`)
const readToday = () => (fs.existsSync(todayFile()) ? fs.readFileSync(todayFile(), 'utf8') : '')

function startKit({ features = { clipboard: true } } = {}) {
  stub.__clipboard.reset()
  stub.__ipc.reset()
  stub.__crash.reset()
  stub.__lock.reset()
  stub.__setPackaged(true)
  stub.__setReady(true)

  fs.rmSync(userData, { recursive: true, force: true })

  const kit = freshKit()
  kit.bootstrap({ appId: 'com.example.test', productName: 'Test', features, log: { level: 'debug' } })
  return kit
}

test('能力未启用：返回空值并记 warn', async () => {
  const kit = startKit({ features: {} })

  assert.equal(await kit.clipboard.writeText('x'), false)
  assert.equal(await kit.clipboard.readText(), '')
  assert.equal(await kit.clipboard.writeImage(DATA_URL), false)
  assert.equal(await kit.clipboard.readImage(), '')
  assert.doesNotThrow(() => kit.clipboard.clear())
  assert.equal(stub.__clipboard.text, '')
  assert.equal(stub.__clipboard.cleared, 0)
  assert.match(readToday(), /WARN +\[clipboard\] 剪贴板能力未启用/)
})

test('文本读写：写入后读回，日志只记长度不记内容', async () => {
  const kit = startKit()

  assert.equal(await kit.clipboard.writeText('hello'), true)
  assert.equal(stub.__clipboard.text, 'hello')
  assert.equal(await kit.clipboard.readText(), 'hello')

  const log = readToday()
  assert.match(log, /DEBUG +\[clipboard\] 写入文本 \{"length":5\}/)
  assert.match(log, /DEBUG +\[clipboard\] 读取文本 \{"length":5\}/)
  assert.ok(!log.includes('hello'), '日志不应包含剪贴板内容')
})

test('写入非字符串：返回 false 并记 warn', async () => {
  const kit = startKit()

  assert.equal(await kit.clipboard.writeText(null), false)
  assert.match(readToday(), /WARN +\[clipboard\] 写入剪贴板的文本必须是字符串/)
})

test('写图片：dataURL 转成 PNG 写入 ClipboardItem，可读回 dataURL', async () => {
  const kit = startKit()

  assert.equal(await kit.clipboard.writeImage(DATA_URL), true)
  const [item] = stub.__clipboard.items
  assert.deepEqual(item.types, ['image/png'])

  const blob = await item.getType('image/png')
  assert.equal(blob.type, 'image/png')
  assert.equal(await blob.text(), 'png-from-dataurl')

  assert.equal(await kit.clipboard.readImage(), `data:image/png;base64,${b64('png-from-dataurl')}`)
  assert.match(readToday(), /DEBUG +\[clipboard\] 写入图片 \{"length":16\}/)
  assert.match(readToday(), /DEBUG +\[clipboard\] 读取图片/)
})

test('写图片：本地文件路径转 PNG 写入', async () => {
  const kit = startKit()
  const file = path.join(userData, 'pic.png')
  fs.mkdirSync(userData, { recursive: true })
  fs.writeFileSync(file, 'png')

  assert.equal(await kit.clipboard.writeImage(file), true)
  const [item] = stub.__clipboard.items
  const blob = await item.getType('image/png')
  assert.equal(await blob.text(), 'png-from-file')
  assert.equal(await kit.clipboard.readImage(), `data:image/png;base64,${b64('png-from-file')}`)
})

test('写图片：文件不存在或路径为空返回 false', async () => {
  const kit = startKit()

  assert.equal(await kit.clipboard.writeImage(path.join(userData, 'missing.png')), false)
  assert.equal(await kit.clipboard.writeImage('   '), false)
  assert.equal(stub.__clipboard.items.length, 0)
  assert.match(readToday(), /ERROR +\[clipboard\] 图片数据无效或文件不存在/)
  assert.match(readToday(), /WARN +\[clipboard\] 写入剪贴板的图片路径不能为空/)
})

test('读图片：剪贴板没有图片返回空字符串', async () => {
  const kit = startKit()
  await kit.clipboard.writeText('只是文字')

  assert.equal(await kit.clipboard.readImage(), '')
  assert.match(readToday(), /DEBUG +\[clipboard\] 读取图片 \{"length":0\}/)
})

test('clear 清空文本和图片', async () => {
  const kit = startKit()
  await kit.clipboard.writeText('secret')
  await kit.clipboard.writeImage(DATA_URL)

  kit.clipboard.clear()
  assert.equal(stub.__clipboard.cleared, 1)
  assert.equal(stub.__clipboard.text, '')
  assert.deepEqual(stub.__clipboard.items, [])
  assert.match(readToday(), /DEBUG +\[clipboard\] 清空剪贴板/)
})

test('底层抛错：记 error，返回空值不抛错', async () => {
  const kit = startKit()
  stub.__clipboard.setError(new Error('clip boom'))

  assert.equal(await kit.clipboard.writeText('x'), false)
  assert.equal(await kit.clipboard.readText(), '')
  assert.equal(await kit.clipboard.writeImage(DATA_URL), false)
  assert.equal(await kit.clipboard.readImage(), '')
  assert.doesNotThrow(() => kit.clipboard.clear())
  assert.match(readToday(), /ERROR +\[clipboard\] 写入剪贴板失败 Error: clip boom/)
  assert.match(readToday(), /ERROR +\[clipboard\] 读取剪贴板失败 Error: clip boom/)
  assert.match(readToday(), /ERROR +\[clipboard\] 清空剪贴板失败 Error: clip boom/)
})
