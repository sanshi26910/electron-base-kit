const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { app } = require('electron')
const { bootstrap, createWindow, settings } = require('@thirty-coder/electron-base-kit')

const config = {
  appId: 'com.example.playground',
  productName: 'Playground',
  features: {},
  window: { width: 900, height: 600, minWidth: 600, minHeight: 400 },
}

const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`)
}

app.whenReady().then(async () => {
  bootstrap(config)
  console.log(`settings 文件：${settings.filePath}`)

  check('get 未存过的键返回默认值', settings.get('not-exist', 1) === 1)

  const count = settings.get('runCount', 0) + 1
  settings.set('runCount', count)
  await settings.flush()

  const onDisk = JSON.parse(readFileSync(settings.filePath, 'utf8'))
  check('set 后落盘', onDisk.runCount === count, `runCount=${count}`)

  let received
  const off = settings.onChange('runCount', (v) => {
    received = v
  })
  settings.set('runCount', count + 1)
  off()
  settings.set('runCount', count + 2)
  check('onChange 触发一次', received === count + 1, `收到 ${received}`)

  let rejected = false
  try {
    settings.set('bad', () => {})
  } catch (err) {
    rejected = err instanceof TypeError
  }
  check('拒绝不可序列化的值', rejected)

  settings.set('runCount', count)
  console.log(`本次是第 ${count} 次启动（大于 1 说明跨启动持久化生效）`)

  const win = createWindow({
    preload: join(__dirname, 'preload.js'),
    renderer: join(__dirname, 'index.html'),
  })
  console.log(`窗口尺寸 ${JSON.stringify(win.getBounds())}`)

  if (process.env.PLAYGROUND_CHECK) {
    await settings.flush()
    app.quit()
  }
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
