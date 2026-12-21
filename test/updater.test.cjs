const { test } = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const userData = path.join(os.tmpdir(), 'kit-test-updater')
fs.rmSync(userData, { recursive: true, force: true })
process.env.KIT_TEST_USERDATA = userData

const { stub, updaterStub, freshKit } = require('./helpers.cjs')

const LOG_DIR = path.join(userData, 'logs')
const SETTINGS_FILE = path.join(userData, 'settings.json')
const URL = 'https://dl.example.com/app'

const pad = (value, width = 2) => String(value).padStart(width, '0')
const dateOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const todayFile = () => path.join(LOG_DIR, `${dateOf(new Date())}.log`)
const readToday = () => (fs.existsSync(todayFile()) ? fs.readFileSync(todayFile(), 'utf8') : '')

function setPlatform(value) {
  Object.defineProperty(process, 'platform', { value })
}

function writeSettings(data) {
  fs.mkdirSync(userData, { recursive: true })
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(data))
}

/** 每轮重建 kit：清日志、清设置（除非要求保留）、模拟打包后的 Windows */
function startKit({
  packaged = true,
  platform = 'win32',
  appimage = false,
  features = { updater: true },
  update = {},
  resetSettings = true,
} = {}) {
  updaterStub.__updater.reset()
  stub.__ipc.reset()
  stub.__crash.reset()
  stub.__setPackaged(packaged)
  setPlatform(platform)
  if (appimage) process.env.APPIMAGE = '/tmp/app.AppImage'
  else delete process.env.APPIMAGE

  fs.rmSync(LOG_DIR, { recursive: true, force: true })
  if (resetSettings) fs.rmSync(SETTINGS_FILE, { force: true })

  const kit = freshKit()
  kit.bootstrap({
    appId: 'com.example.test',
    productName: 'Test',
    features,
    log: { level: 'debug' },
    update: { provider: 'generic', url: URL, autoCheck: false, ...update },
  })
  return kit
}

/** 模拟一次「检查发现新版本」 */
function mockAvailable(version, { emitEvents = true } = {}) {
  updaterStub.__updater.onCheck((updater) => {
    if (emitEvents) {
      updater.emit('checking-for-update')
      updater.emit('update-available', { version })
    }
    return Promise.resolve({ isUpdateAvailable: true })
  })
}

test('未配置 update.url：记 warn，不初始化，不抛错', async () => {
  const kit = startKit({ update: { url: undefined } })

  assert.match(readToday(), /WARN +\[updater\] 未配置 update\.url，跳过自动更新/)
  assert.equal(updaterStub.__updater.feedURL, null)

  const status = await kit.updater.check()
  assert.deepEqual(status, { state: 'idle' })
  assert.equal(updaterStub.__updater.checkCalls, 0)
})

test('不支持的 provider：记 error，不初始化', () => {
  const kit = startKit({ update: { provider: 's3' } })

  assert.match(readToday(), /ERROR +\[updater\] 不支持的 provider "s3"/)
  assert.equal(updaterStub.__updater.feedURL, null)
  assert.equal(kit.updater.install(), false)
})

test('github 缺 owner / repo：记 warn，不初始化', async () => {
  const kit = startKit({ update: { provider: 'github', owner: '', repo: 'r' } })

  assert.match(readToday(), /WARN +\[updater\] 未配置 update\.owner 或 update\.repo/)
  assert.deepEqual(await kit.updater.check(), { state: 'idle' })
  assert.equal(updaterStub.__updater.feedURL, null)
})

test('开发模式：只记 debug，不联网不设置 feed', async () => {
  const kit = startKit({ packaged: false })

  assert.match(readToday(), /DEBUG +\[updater\] 开发模式不检查更新/)
  assert.equal(updaterStub.__updater.feedURL, null)

  assert.deepEqual(await kit.updater.check(), { state: 'idle' })
  assert.equal(updaterStub.__updater.checkCalls, 0)
})

test('generic 配置：设置 feed，关掉自动下载，打开退出时安装，接入日志', () => {
  startKit()

  assert.deepEqual(updaterStub.__updater.feedURL, { provider: 'generic', url: URL })
  assert.equal(updaterStub.__updater.autoDownload, false)
  assert.equal(updaterStub.__updater.autoInstallOnAppQuit, true)
  assert.notEqual(updaterStub.__updater.logger, console)
})

test('github 配置：设置 github feed', () => {
  startKit({ update: { provider: 'github', owner: 'thirty-coder', repo: 'app' } })

  assert.deepEqual(updaterStub.__updater.feedURL, {
    provider: 'github',
    owner: 'thirty-coder',
    repo: 'app',
  })
})

test('检查更新：状态依次 checking → available，check() 返回最终状态', async () => {
  const kit = startKit({ update: { autoDownload: false } })
  mockAvailable('0.1.1')

  const seen = []
  kit.updater.onStatus((status) => seen.push(status.state))

  const status = await kit.updater.check()

  assert.deepEqual(seen, ['checking', 'available'])
  assert.deepEqual(status, { state: 'available', version: '0.1.1' })
  assert.deepEqual(kit.updater.status, { state: 'available', version: '0.1.1' })
  assert.equal(updaterStub.__updater.downloadCalls, 0)
  assert.match(readToday(), /DEBUG +\[updater\] 检查更新/)
  assert.match(readToday(), /INFO +\[updater\] 发现新版本 \{"version":"0\.1\.1"\}/)
})

test('没有新版本：not-available，记 debug', async () => {
  const kit = startKit()
  updaterStub.__updater.onCheck((updater) => {
    updater.emit('checking-for-update')
    updater.emit('update-not-available', { version: '0.1.0' })
    return Promise.resolve({ isUpdateAvailable: false })
  })

  const status = await kit.updater.check()

  assert.deepEqual(status, { state: 'not-available' })
  assert.match(readToday(), /DEBUG +\[updater\] 没有新版本/)
})

test('autoDownload 默认开启：发现新版本自动下载，进度与完成状态正确', async () => {
  const kit = startKit()
  mockAvailable('0.1.1')
  updaterStub.__updater.onDownload((updater) => {
    updater.emit('download-progress', { percent: 42.6, transferred: 426, total: 1000 })
    updater.emit('update-downloaded', { version: '0.1.1' })
    return Promise.resolve([])
  })

  const seen = []
  kit.updater.onStatus((status) => seen.push(status))

  await kit.updater.check()

  assert.equal(updaterStub.__updater.downloadCalls, 1)
  assert.deepEqual(
    seen.map((s) => s.state),
    ['checking', 'available', 'downloading', 'downloading', 'downloaded'],
  )
  assert.deepEqual(seen[2], { state: 'downloading', version: '0.1.1', percent: 0, transferred: 0, total: 0 })
  assert.deepEqual(seen[3], {
    state: 'downloading',
    version: '0.1.1',
    percent: 43,
    transferred: 426,
    total: 1000,
  })
  assert.deepEqual(seen[4], { state: 'downloaded', version: '0.1.1' })
  assert.match(readToday(), /INFO +\[updater\] 下载完成 \{"version":"0\.1\.1"\}/)
})

test('已跳过的版本：不下载，状态 skipped', async () => {
  writeSettings({ 'updater.skippedVersion': '0.1.1' })
  const kit = startKit({ resetSettings: false })
  mockAvailable('0.1.1')

  const status = await kit.updater.check()

  assert.deepEqual(status, { state: 'skipped', version: '0.1.1' })
  assert.equal(updaterStub.__updater.downloadCalls, 0)
})

test('skip() 写入 settings 并切到 skipped，重启后仍然生效', async () => {
  const kit = startKit({ update: { autoDownload: false } })
  mockAvailable('0.1.1')
  await kit.updater.check()

  assert.equal(kit.updater.skip(), true)
  assert.deepEqual(kit.updater.status, { state: 'skipped', version: '0.1.1' })
  assert.match(readToday(), /INFO +\[updater\] 跳过版本 \{"version":"0\.1\.1"\}/)
  assert.equal(kit.settings.get('updater.skippedVersion', ''), '0.1.1')
  await kit.settings.flush()

  // 模拟重启：设置文件保留
  const restarted = startKit({ resetSettings: false, update: { autoDownload: false } })
  mockAvailable('0.1.1')
  assert.deepEqual(await restarted.updater.check(), { state: 'skipped', version: '0.1.1' })
  assert.equal(updaterStub.__updater.downloadCalls, 0)
})

test('skip(version) 指定别的版本不影响当前状态', async () => {
  const kit = startKit({ update: { autoDownload: false } })
  mockAvailable('0.1.1')
  await kit.updater.check()

  assert.equal(kit.updater.skip('9.9.9'), true)

  assert.equal(kit.settings.get('updater.skippedVersion', ''), '9.9.9')
  assert.deepEqual(kit.updater.status, { state: 'available', version: '0.1.1' })
  assert.equal(updaterStub.__updater.autoInstallOnAppQuit, true)
})

test('没有可用版本时 skip() 返回 false 并记 warn', () => {
  const kit = startKit()

  assert.equal(kit.updater.skip(), false)
  assert.match(readToday(), /WARN +\[updater\] 当前没有可跳过的版本/)
})

test('下载中跳过：下载完成后不进入 downloaded，退出也不自动安装', async () => {
  const kit = startKit()
  mockAvailable('0.1.1')
  let finishDownload
  updaterStub.__updater.onDownload(() => new Promise((resolve) => (finishDownload = resolve)))

  await kit.updater.check()
  assert.equal(kit.updater.status.state, 'downloading')

  assert.equal(kit.updater.skip(), true)
  assert.deepEqual(kit.updater.status, { state: 'skipped', version: '0.1.1' })
  assert.equal(updaterStub.__updater.autoInstallOnAppQuit, false)

  updaterStub.__updater.emit('update-downloaded', { version: '0.1.1' })
  finishDownload([])
  await new Promise((resolve) => setImmediate(resolve))

  assert.deepEqual(kit.updater.status, { state: 'skipped', version: '0.1.1' })
  assert.equal(updaterStub.__updater.autoInstallOnAppQuit, false)
})

test('install()：没下载完返回 false，下载完静默安装并重启', async () => {
  const kit = startKit()
  assert.equal(kit.updater.install(), false)
  assert.match(readToday(), /WARN +\[updater\] 没有已下载的更新/)

  mockAvailable('0.1.1')
  updaterStub.__updater.onDownload((updater) => {
    updater.emit('update-downloaded', { version: '0.1.1' })
    return Promise.resolve([])
  })
  await kit.updater.check()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(kit.updater.status, { state: 'downloaded', version: '0.1.1' })

  assert.equal(kit.updater.install(), true)
  assert.deepEqual(updaterStub.__updater.quitAndInstallCalls, [[true, true]])
  assert.match(readToday(), /INFO +\[updater\] 退出并安装 \{"version":"0\.1\.1"\}/)
})

test('检查失败：状态 error，check() 不 reject', async () => {
  const kit = startKit()
  updaterStub.__updater.onCheck(() => Promise.reject(new Error('getaddrinfo ENOTFOUND dl.example.com')))

  const status = await kit.updater.check()

  assert.deepEqual(status, { state: 'error', message: 'getaddrinfo ENOTFOUND dl.example.com' })
  assert.match(readToday(), /ERROR +\[updater\] 检查失败 Error: getaddrinfo ENOTFOUND/)
})

test('同一个错误被事件和 rejection 各报一次时只记一条日志', async () => {
  const kit = startKit()
  const err = new Error('boom')
  updaterStub.__updater.onCheck((updater) => {
    updater.emit('error', err)
    return Promise.reject(err)
  })

  await kit.updater.check()

  const hits = readToday().split('\n').filter((line) => line.includes('ERROR [updater] 检查失败'))
  assert.equal(hits.length, 1)
  assert.deepEqual(kit.updater.status, { state: 'error', message: 'boom' })
})

test('下载失败：日志写下载失败', async () => {
  const kit = startKit()
  mockAvailable('0.1.1')
  updaterStub.__updater.onDownload(() => Promise.reject(new Error('disk full')))

  await kit.updater.check()
  await new Promise((resolve) => setImmediate(resolve))

  assert.deepEqual(kit.updater.status, { state: 'error', message: 'disk full' })
  assert.match(readToday(), /ERROR +\[updater\] 下载失败 Error: disk full/)
})

test('监听器抛错不影响其他监听器和状态机，异步抛错也被接住', async () => {
  const kit = startKit({ update: { autoDownload: false } })
  mockAvailable('0.1.1')

  const calls = []
  kit.updater.onStatus(() => {
    throw new Error('sync boom')
  })
  kit.updater.onStatus(async () => {
    throw new Error('async boom')
  })
  kit.updater.onStatus((status) => calls.push(status.state))

  const status = await kit.updater.check()
  await new Promise((resolve) => setImmediate(resolve))

  assert.deepEqual(status, { state: 'available', version: '0.1.1' })
  assert.deepEqual(calls, ['checking', 'available'])
  assert.match(readToday(), /ERROR +\[updater\] onStatus 回调抛错 Error: sync boom/)
  assert.match(readToday(), /ERROR +\[updater\] onStatus 回调抛错 Error: async boom/)
})

test('相同状态不重复通知，取消订阅后不再收到', async () => {
  const kit = startKit()
  const seen = []
  const off = kit.updater.onStatus((status) => seen.push(status.state))

  updaterStub.__updater.emit('checking-for-update')
  updaterStub.__updater.emit('checking-for-update')
  assert.deepEqual(seen, ['checking'])

  off()
  updaterStub.__updater.emit('update-not-available', { version: '0.1.0' })
  assert.deepEqual(seen, ['checking'])
})

test('检查中重复调用 check() 共用同一次请求', async () => {
  const kit = startKit()
  let resolveCheck
  updaterStub.__updater.onCheck((updater) => {
    updater.emit('checking-for-update')
    return new Promise((resolve) => (resolveCheck = resolve))
  })

  const first = kit.updater.check()
  const second = kit.updater.check()

  assert.equal(first, second)
  assert.equal(updaterStub.__updater.checkCalls, 1)
  resolveCheck(null)
  await first
})

test('macOS：检查照常，有新版本给 manual-download，默认 url 用 update.url', async () => {
  const kit = startKit({ platform: 'darwin' })
  mockAvailable('0.1.1')

  const status = await kit.updater.check()

  assert.deepEqual(status, { state: 'manual-download', version: '0.1.1', url: URL })
  assert.equal(updaterStub.__updater.downloadCalls, 0)
})

test('macOS：downloadUrl 优先；github 默认用 releases/latest', async () => {
  const kit = startKit({
    platform: 'darwin',
    update: { downloadUrl: 'https://example.com/download' },
  })
  mockAvailable('0.1.1')
  assert.equal((await kit.updater.check()).url, 'https://example.com/download')

  const gh = startKit({
    platform: 'darwin',
    update: { provider: 'github', owner: 'thirty-coder', repo: 'app' },
  })
  mockAvailable('0.1.1')
  assert.equal(
    (await gh.updater.check()).url,
    'https://github.com/thirty-coder/app/releases/latest',
  )
})

test('Linux：没有 APPIMAGE 走 manual-download，AppImage 走自动更新', async () => {
  const deb = startKit({ platform: 'linux' })
  mockAvailable('0.1.1')
  assert.deepEqual(await deb.updater.check(), {
    state: 'manual-download',
    version: '0.1.1',
    url: URL,
  })
  assert.equal(updaterStub.__updater.downloadCalls, 0)

  const appimage = startKit({ platform: 'linux', appimage: true })
  mockAvailable('0.1.1')
  updaterStub.__updater.onDownload((updater) => {
    updater.emit('update-downloaded', { version: '0.1.1' })
    return Promise.resolve([])
  })
  await appimage.updater.check()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(appimage.updater.status, { state: 'downloaded', version: '0.1.1' })
  assert.equal(updaterStub.__updater.downloadCalls, 1)
})

test('autoCheck 默认开启：启动 10 秒后自动检查一次', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const kit = startKit({ update: { autoCheck: undefined } })
    assert.equal(updaterStub.__updater.checkCalls, 0)

    t.mock.timers.tick(9999)
    await Promise.resolve()
    assert.equal(updaterStub.__updater.checkCalls, 0)

    t.mock.timers.tick(1)
    await Promise.resolve()
    assert.equal(updaterStub.__updater.checkCalls, 1)
    assert.deepEqual(kit.updater.status, { state: 'idle' })
  } finally {
    t.mock.timers.reset()
  }
})

test('能力关闭时所有方法是空操作，不抛错', async () => {
  const kit = startKit({ features: {} })
  let called = false
  kit.updater.onStatus(() => (called = true))

  assert.deepEqual(await kit.updater.check(), { state: 'idle' })
  await kit.updater.download()
  assert.equal(kit.updater.install(), false)
  assert.equal(kit.updater.skip(), false)
  assert.equal(updaterStub.__updater.feedURL, null)
  assert.equal(updaterStub.__updater.checkCalls, 0)
  assert.equal(called, false)
})
