const { test } = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const userData = path.join(os.tmpdir(), 'kit-test-logger')
fs.rmSync(userData, { recursive: true, force: true })
process.env.KIT_TEST_USERDATA = userData

const { stub, freshKit } = require('./helpers.cjs')

const LOG_DIR = path.join(userData, 'logs')
const CONFIG = { appId: 'com.example.test', productName: 'Test' }

const pad = (value, width = 2) => String(value).padStart(width, '0')

function dateOf(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const todayFile = () => path.join(LOG_DIR, `${dateOf(new Date())}.log`)
const readToday = () => fs.readFileSync(todayFile(), 'utf8')

/** 抓控制台输出，避免测试刷屏 */
function captureConsole(fn) {
  const out = []
  const saved = {}
  for (const name of ['debug', 'info', 'warn', 'error']) {
    saved[name] = console[name]
    console[name] = (...args) => out.push(args.map(String).join(' '))
  }
  try {
    fn()
  } finally {
    for (const name of Object.keys(saved)) console[name] = saved[name]
  }
  return out
}

let kit = freshKit()

test('未初始化时调用不抛错，控制台带前缀', () => {
  const out = captureConsole(() => kit.logger.info('还没初始化'))
  assert.equal(out.length, 1)
  assert.match(out[0], /^\[logger not initialized\]/)
  assert.match(out[0], /还没初始化/)
})

test('未初始化时 exportTo 抛错', async () => {
  await assert.rejects(() => kit.logger.exportTo(path.join(userData, 'x.txt')), /未初始化/)
})

test('bootstrap 后建目录和当天文件', () => {
  kit.bootstrap(CONFIG)
  kit.logger.info('启动完成')
  assert.ok(fs.existsSync(LOG_DIR), 'logs 目录不存在')
  assert.ok(fs.existsSync(todayFile()), '当天文件不存在')
})

test('行格式：时间 级别 标签 消息 附加参数', () => {
  kit.logger.child('window').info('窗口已创建', { id: 'main' })
  const line = readToday()
    .split('\n')
    .filter((item) => item.includes('窗口已创建'))
    .pop()

  assert.match(
    line,
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3} INFO {2}\[window\] 窗口已创建 \{"id":"main"\}$/,
  )
})

test('无标签时不输出空方括号', () => {
  kit.logger.info('无标签')
  const line = readToday()
    .split('\n')
    .filter((item) => item.includes('无标签'))
    .pop()

  assert.ok(!line.includes('[]'))
})

test('child 可以嵌套', () => {
  kit.logger.child('a').child('b').info('嵌套')
  assert.ok(readToday().includes('[a:b] 嵌套'))
})

test('Error 展开成 name: message 加缩进堆栈', () => {
  kit.logger.error('写盘失败', new TypeError('坏了'))
  const content = readToday()
  assert.ok(content.includes('写盘失败 TypeError: 坏了'))
  assert.match(content, /\n {4}at /)
})

test('循环引用降级成 String，不抛错', () => {
  const cyclic = {}
  cyclic.self = cyclic
  assert.doesNotThrow(() => kit.logger.info('循环', cyclic))
  assert.ok(readToday().includes('循环 [object Object]'))
})

test('BigInt 降级成 String，不抛错', () => {
  assert.doesNotThrow(() => kit.logger.info('大数', 1n))
  assert.ok(readToday().includes('大数 1'))
})

test('字符串参数原样输出，对象走 JSON', () => {
  kit.logger.info('混合', 'text', { a: 1 }, [1, 2])
  assert.ok(readToday().includes('混合 text {"a":1} [1,2]'))
})

test('level 为 warn 时 info 不落盘', () => {
  const next = freshKit()
  next.bootstrap({ ...CONFIG, log: { level: 'warn', console: false } })
  next.logger.info('不该出现')
  next.logger.warn('该出现')

  const content = readToday()
  assert.ok(!content.includes('不该出现'))
  assert.ok(content.includes('该出现'))
})

test('console 关闭时 info 静默，warn 仍然打终端', () => {
  const next = freshKit()
  next.bootstrap({ ...CONFIG, log: { level: 'info', console: false } })

  const out = captureConsole(() => {
    next.logger.info('静默')
    next.logger.warn('要打')
  })

  assert.ok(!out.some((line) => line.includes('静默')))
  assert.ok(out.some((line) => line.includes('要打')))
})

test('打包后默认 level 为 info，不打终端', () => {
  stub.__setPackaged(true)
  try {
    const next = freshKit()
    next.bootstrap(CONFIG)
    assert.equal(next.logger.level, 'info')

    const out = captureConsole(() => next.logger.info('打包后'))
    assert.equal(out.length, 0)
  } finally {
    stub.__setPackaged(false)
  }
})

test('日期变了自动换文件', () => {
  const next = freshKit()
  next.bootstrap(CONFIG)
  next.logger.info('今天')

  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000)
  const RealDate = global.Date

  global.Date = class extends RealDate {
    constructor(...args) {
      super(...(args.length > 0 ? args : [tomorrow]))
    }

    static now() {
      return tomorrow.getTime()
    }
  }

  try {
    next.logger.info('明天')
  } finally {
    global.Date = RealDate
  }

  const file = path.join(LOG_DIR, `${dateOf(tomorrow)}.log`)
  assert.ok(fs.existsSync(file), '新一天的文件没建出来')
  assert.ok(fs.readFileSync(file, 'utf8').includes('明天'))
})

test('启动时删掉超过 maxDays 天的日志，非日志文件不动', () => {
  const old = path.join(LOG_DIR, '2020-01-01.log')
  const old2 = path.join(LOG_DIR, '2020-01-02.log')
  const keep = path.join(LOG_DIR, 'notes.txt')

  for (const file of [old, old2, keep]) fs.writeFileSync(file, 'old\n')

  const longAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
  fs.utimesSync(old, longAgo, longAgo)
  fs.utimesSync(old2, longAgo, longAgo)

  const next = freshKit()
  next.bootstrap({ ...CONFIG, log: { maxDays: 7 } })

  assert.ok(!fs.existsSync(old), '过期日志没删')
  assert.ok(!fs.existsSync(old2), '过期日志没删')
  assert.ok(fs.existsSync(keep), '非日志文件被误删')
})

test('exportTo 按日期顺序拼接所有日志', async () => {
  const first = path.join(LOG_DIR, '2026-12-01.log')
  const second = path.join(LOG_DIR, '2026-12-02.log')
  fs.writeFileSync(first, 'AAA\n')
  fs.writeFileSync(second, 'BBB\n')

  const target = path.join(userData, 'export.txt')
  await kit.logger.exportTo(target)

  const text = fs.readFileSync(target, 'utf8')
  assert.ok(text.includes('AAA'))
  assert.ok(text.includes('BBB'))
  assert.ok(text.indexOf('AAA') < text.indexOf('BBB'), '顺序不对')
  assert.ok(text.includes('启动完成'), '当天日志没拼进去')
})

test('写盘失败只打控制台，不抛错', () => {
  const out = captureConsole(() => {
    fs.rmSync(LOG_DIR, { recursive: true, force: true })
    assert.doesNotThrow(() => kit.logger.info('目录没了'))
  })

  assert.ok(out.some((line) => line.includes('写日志失败')))
})
