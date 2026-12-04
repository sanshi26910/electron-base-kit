// 测试用的 electron 桩。通过 Module._load 钩子替换真实的 electron 模块。
const { EventEmitter } = require('node:events')
const os = require('node:os')
const path = require('node:path')

const userData =
  process.env.KIT_TEST_USERDATA || path.join(os.tmpdir(), `kit-test-${process.pid}`)

const instances = []
const appHandlers = {}
let displays = [{ workArea: { x: 0, y: 0, width: 1440, height: 900 } }]
let packaged = false

class BrowserWindow extends EventEmitter {
  constructor(options) {
    super()
    this.options = options
    this.bounds = {
      x: options.x ?? 0,
      y: options.y ?? 0,
      width: options.width ?? 800,
      height: options.height ?? 600,
    }
    this.maximized = false
    this.minimized = false
    this.fullScreen = false
    this.shown = false
    this.loaded = null
    instances.push(this)
  }

  getBounds() {
    return { ...this.bounds }
  }

  setBounds(bounds) {
    this.bounds = { ...bounds }
    this.emit('resize')
  }

  isMaximized() {
    return this.maximized
  }

  isMinimized() {
    return this.minimized
  }

  isFullScreen() {
    return this.fullScreen
  }

  isDestroyed() {
    return false
  }

  maximize() {
    this.maximized = true
    this.emit('maximize')
  }

  unmaximize() {
    this.maximized = false
    this.emit('unmaximize')
  }

  show() {
    this.shown = true
  }

  loadURL(url) {
    this.loaded = { type: 'url', value: url }
  }

  loadFile(file) {
    this.loaded = { type: 'file', value: file }
  }
}

const screen = new EventEmitter()
screen.getAllDisplays = () => displays
screen.getPrimaryDisplay = () => displays[0]

module.exports = {
  app: {
    getPath: () => userData,
    on: (event, handler) => {
      appHandlers[event] = handler
    },
    get isPackaged() {
      return packaged
    },
  },
  BrowserWindow,
  screen,
  __userData: userData,
  __instances: instances,
  __handlers: appHandlers,
  __setPackaged: (next) => {
    packaged = next
  },
  __setDisplays: (next) => {
    displays = next
  },
}
