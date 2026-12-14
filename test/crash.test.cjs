const { test } = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const userData = path.join(os.tmpdir(), 'kit-test-crash')
fs.rmSync(userData, { recursive: true, force: true })
process.env.KIT_TEST_USERDATA = userData

const { stub, freshKit } = require('./helpers.cjs')

const LOG_DIR = path.join(userData, 'logs')
const CONFIG = { appId: 'com.example.test', productName: 'Test' }

const pad = (value, width = 2) => String(value).padStart(width, '0')
const dateOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const todayFile = () => path.join(LOG_DIR, `${dateOf(new Date())}.log`)
const readToday = () => fs.readFileSync(todayFile(), 'utf8')

/** 每轮重新起一个 kit。process 上的监听器会累积，先清掉 */
function startKit(config = CONFIG) {
  process.removeAllListeners('uncaughtException')
  process.removeAllListeners('unhandledRejection')
  stub.__crash.reset()
  const kit = freshKit()
  kit.bootstrap(config)
  return kit
}

/** 假的 webContents，只需要事件、getURL 和 security 会调的 setWindowOpenHandler */
function makeContents(url = 'file:///app/out/renderer/index.html') {
  const contents = new EventEmitter()
  contents.getURL = () => url
  contents.setWindowOpenHandler = () => {}
  return contents
}

const gone = (reason, exitCode = 0) => ({ reason, exitCode })

test('打包后未捕获异常：写日志并退出码 1', () => {
  stub.__setPackaged(true)
  startKit()
  stub.__setPackaged(false)

  process.emit('uncaughtException', new Error('boom'))

  assert.deepEqual(stub.__crash.exitCodes, [1])
  assert.match(readToday(), /\[crash\] 未捕获异常 Error: boom/)
  assert.match(readToday(), /\n {4}at /, '堆栈没展开')
})

test('开发模式未捕获异常：只记日志不退出', () => {
  startKit()

  process.emit('uncaughtException', new Error('dev boom'))

  assert.deepEqual(stub.__crash.exitCodes, [])
  assert.match(readToday(), /未捕获异常 Error: dev boom/)
})

test('配置可以强制开发模式也退出', () => {
  startKit({ ...CONFIG, crash: { exitOnUncaught: true } })

  process.emit('uncaughtException', new Error('forced'))

  assert.deepEqual(stub.__crash.exitCodes, [1])
})

test('配置可以关掉打包后的退出', () => {
  stub.__setPackaged(true)
  startKit({ ...CONFIG, crash: { exitOnUncaught: false } })
  stub.__setPackaged(false)

  process.emit('uncaughtException', new Error('stay alive'))

  assert.deepEqual(stub.__crash.exitCodes, [])
})

test('未处理的 Promise 拒绝：记日志，不退出', () => {
  startKit()

  process.emit('unhandledRejection', new Error('nope'), Promise.resolve())

  assert.deepEqual(stub.__crash.exitCodes, [])
  assert.match(readToday(), /未处理的 Promise 拒绝 Error: nope/)
})

test('打包后启动期未处理拒绝：直接退出', () => {
  stub.__setPackaged(true)
  startKit()
  stub.__setPackaged(false)

  process.emit('unhandledRejection', new Error('startup boom'), Promise.resolve())

  assert.deepEqual(stub.__crash.exitCodes, [1])
})

test('窗口建出来之后的未处理拒绝：不退出', () => {
  stub.__setPackaged(true)
  startKit()
  stub.__setPackaged(false)

  stub.__emit('browser-window-created', null, {})

  process.emit('unhandledRejection', new Error('runtime boom'), Promise.resolve())

  assert.deepEqual(stub.__crash.exitCodes, [])
})

test('配置关掉退出时，启动期拒绝也不退', () => {
  stub.__setPackaged(true)
  startKit({ ...CONFIG, crash: { exitOnUncaught: false } })
  stub.__setPackaged(false)

  process.emit('unhandledRejection', new Error('stay alive'), Promise.resolve())

  assert.deepEqual(stub.__crash.exitCodes, [])
})

test('async 回调抛错不触发第二次处理', () => {
  stub.__setPackaged(true)
  const kit = startKit()
  stub.__setPackaged(false)

  let calls = 0
  kit.crash.onCrash(async () => {
    calls += 1
    throw new Error('async listener boom')
  })

  process.emit('unhandledRejection', new Error('first'), Promise.resolve())

  assert.equal(calls, 1)
  assert.deepEqual(stub.__crash.exitCodes, [1])
})

test('渲染进程崩溃：回调收到来源、原因、地址', () => {
  const kit = startKit()
  const reports = []
  kit.crash.onCrash((report) => reports.push(report))

  stub.__emit('render-process-gone', null, makeContents(), gone('crashed', 139))

  assert.equal(reports.length, 1)
  assert.equal(reports[0].source, 'renderer')
  assert.equal(reports[0].reason, 'crashed')
  assert.equal(reports[0].exitCode, 139)
  assert.equal(reports[0].url, 'file:///app/out/renderer/index.html')
  assert.ok(reports[0].at > 0)
  assert.match(readToday(), /渲染进程消失 \{"reason":"crashed","exitCode":139/)
})

test('渲染进程 clean-exit 不算崩溃', () => {
  const kit = startKit()
  const reports = []
  kit.crash.onCrash((report) => reports.push(report))

  const before = readToday().length
  stub.__emit('render-process-gone', null, makeContents(), gone('clean-exit', 0))
  const added = readToday().slice(before)

  assert.equal(reports.length, 0)
  assert.ok(added.includes('渲染进程正常退出'))
  assert.ok(!added.includes('渲染进程消失'))
})

test('渲染进程被销毁后拿不到地址也不抛错', () => {
  const kit = startKit()
  const reports = []
  kit.crash.onCrash((report) => reports.push(report))

  const contents = makeContents()
  contents.getURL = () => {
    throw new Error('destroyed')
  }

  assert.doesNotThrow(() => {
    stub.__emit('render-process-gone', null, contents, gone('oom', 137))
  })
  assert.equal(reports[0].url, undefined)
})

test('子进程崩溃只记日志，不通知业务', () => {
  const kit = startKit()
  const reports = []
  kit.crash.onCrash((report) => reports.push(report))

  stub.__emit('child-process-gone', null, {
    type: 'GPU',
    name: 'GPU Process',
    reason: 'crashed',
    exitCode: 1,
  })

  assert.equal(reports.length, 0)
  assert.match(readToday(), /子进程消失 \{"type":"GPU"/)
})

test('preload 报错：通知业务并带上文件路径', () => {
  const kit = startKit()
  const reports = []
  kit.crash.onCrash((report) => reports.push(report))

  const contents = makeContents()
  stub.__emit('web-contents-created', null, contents)
  contents.emit('preload-error', null, '/app/out/preload/preload.js', new Error('preload boom'))

  assert.equal(reports.length, 1)
  assert.equal(reports[0].source, 'preload')
  assert.equal(reports[0].error.message, 'preload boom')
  assert.match(readToday(), /preload 脚本报错 \{"preloadPath":"\/app\/out\/preload\/preload.js"\}/)
})

test('回调抛错不影响其他回调', () => {
  const kit = startKit()
  let second = 0

  kit.crash.onCrash(() => {
    throw new Error('listener boom')
  })
  kit.crash.onCrash(() => {
    second += 1
  })

  stub.__emit('render-process-gone', null, makeContents(), gone('crashed'))

  assert.equal(second, 1)
  assert.match(readToday(), /onCrash 回调抛错 Error: listener boom/)
})

test('回调抛错不会在未捕获异常里递归', () => {
  const kit = startKit({ ...CONFIG, crash: { exitOnUncaught: true } })

  kit.crash.onCrash(() => {
    throw new Error('listener boom')
  })

  assert.doesNotThrow(() => process.emit('uncaughtException', new Error('boom')))
  assert.deepEqual(stub.__crash.exitCodes, [1])
})

test('取消订阅后不再收到', () => {
  const kit = startKit()
  const reports = []
  const off = kit.crash.onCrash((report) => reports.push(report))

  off()
  stub.__emit('render-process-gone', null, makeContents(), gone('crashed'))

  assert.equal(reports.length, 0)
})

test('重复 bootstrap 不重复注册', () => {
  const kit = startKit()
  let count = 0
  kit.crash.onCrash(() => (count += 1))

  kit.bootstrap(CONFIG)
  stub.__emit('render-process-gone', null, makeContents(), gone('crashed'))

  assert.equal(count, 1)
})
