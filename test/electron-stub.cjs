// 测试用的 electron 桩。通过 Module._load 钩子替换真实的 electron 模块。
const { EventEmitter } = require('node:events')
const os = require('node:os')
const path = require('node:path')

const userData =
  process.env.KIT_TEST_USERDATA || path.join(os.tmpdir(), `kit-test-${process.pid}`)

const instances = []
const appHandlers = {}
const lastHandlers = {}
let displays = [{ workArea: { x: 0, y: 0, width: 1440, height: 900 } }]
let packaged = false
let lockCalls = 0
let lockFails = false
let quitCount = 0
const exitCodes = []
const protocolCalls = []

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
    this.focused = false
    this.loaded = null
    this.webContents = {
      sent: [],
      send: (channel, payload) => {
        this.webContents.sent.push({ channel, payload })
      },
    }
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

  isVisible() {
    return this.shown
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

  hide() {
    this.shown = false
  }

  focus() {
    this.focused = true
  }

  restore() {
    this.minimized = false
    this.emit('restore')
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

const externalCalls = []
let permissionHandler = null
let checkHandler = null
let permissionSetCount = 0

const session = {
  defaultSession: {
    setPermissionRequestHandler: (handler) => {
      permissionHandler = handler
      permissionSetCount += 1
    },
    setPermissionCheckHandler: (handler) => {
      checkHandler = handler
    },
  },
}

const shell = {
  openExternal: (url) => {
    externalCalls.push(url)
    return Promise.resolve()
  },
}

/** 记录注册的 invoke handler，测试里直接调 */
const ipcHandlers = new Map()

const ipcMain = {
  handle: (channel, listener) => {
    if (ipcHandlers.has(channel)) {
      throw new Error(`Attempted to register a second handler for '${channel}'`)
    }
    ipcHandlers.set(channel, listener)
  },
  removeHandler: (channel) => {
    ipcHandlers.delete(channel)
  },
}

module.exports = {
  app: {
    getPath: () => userData,
    on: (event, handler) => {
      if (!appHandlers[event]) appHandlers[event] = []
      appHandlers[event].push(handler)
      lastHandlers[event] = handler
    },
    once: (event, handler) => {
      const wrapped = (...args) => {
        appHandlers[event] = (appHandlers[event] ?? []).filter((item) => item !== wrapped)
        handler(...args)
      }
      if (!appHandlers[event]) appHandlers[event] = []
      appHandlers[event].push(wrapped)
      lastHandlers[event] = wrapped
    },
    get isPackaged() {
      return packaged
    },
    setAsDefaultProtocolClient: (scheme, execPath, args) => {
      protocolCalls.push({ scheme, execPath, args })
      return true
    },
    requestSingleInstanceLock: () => {
      lockCalls += 1
      return !lockFails
    },
    quit: () => {
      quitCount += 1
    },
    exit: (code) => {
      exitCodes.push(code)
    },
  },
  BrowserWindow,
  screen,
  session,
  shell,
  ipcMain,
  __userData: userData,
  __instances: instances,
  __handlers: lastHandlers,
  __emit: (event, ...args) => {
    const list = appHandlers[event] ?? []
    for (const handler of list) handler(...args)
    return list.length > 0
  },
  __protocol: {
    get calls() {
      return protocolCalls.slice()
    },
    reset: () => {
      protocolCalls.length = 0
    },
  },
  __security: {
    get external() {
      return externalCalls.slice()
    },
    get permissionHandler() {
      return permissionHandler
    },
    get checkHandler() {
      return checkHandler
    },
    get permissionSetCount() {
      return permissionSetCount
    },
    reset: () => {
      externalCalls.length = 0
      permissionHandler = null
      checkHandler = null
      permissionSetCount = 0
    },
  },
  __lock: {
    reset: () => {
      lockCalls = 0
      lockFails = false
      quitCount = 0
    },
    fail: () => {
      lockFails = true
    },
    get calls() {
      return lockCalls
    },
    get quits() {
      return quitCount
    },
  },
  __setPackaged: (next) => {
    packaged = next
  },
  __crash: {
    get exitCodes() {
      return exitCodes.slice()
    },
    reset: () => {
      exitCodes.length = 0
      for (const key of Object.keys(appHandlers)) delete appHandlers[key]
      for (const key of Object.keys(lastHandlers)) delete lastHandlers[key]
    },
  },
  __setDisplays: (next) => {
    displays = next
  },
  __ipc: {
    get channels() {
      return [...ipcHandlers.keys()]
    },
    invoke: (channel, payload) => {
      const handler = ipcHandlers.get(channel)
      if (!handler) throw new Error(`没有注册的通道：${channel}`)
      return handler({ sender: null }, payload)
    },
    reset: () => {
      ipcHandlers.clear()
    },
  },
}
