// 测试用的 electron 桩。通过 Module._load 钩子替换真实的 electron 模块。
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const userData =
  process.env.KIT_TEST_USERDATA || path.join(os.tmpdir(), `kit-test-${process.pid}`)

const instances = []
const appHandlers = {}
const lastHandlers = {}
let displays = [{ workArea: { x: 0, y: 0, width: 1440, height: 900 } }]
let packaged = false
let appReady = true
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

  minimize() {
    this.minimized = true
    this.emit('minimize')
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

BrowserWindow.getFocusedWindow = () => [...instances].reverse().find((win) => win.focused) ?? null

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

/* ---------- 托盘 ---------- */

const trays = []
const menuBuilds = []
const dockBadges = []

class Tray extends EventEmitter {
  constructor(image) {
    super()
    this.image = image
    this.tooltip = ''
    this.title = ''
    this.contextMenu = null
    this.destroyed = false
    trays.push(this)
  }

  setToolTip(text) {
    this.tooltip = text
  }

  setContextMenu(menu) {
    this.contextMenu = menu
  }

  setTitle(title) {
    this.title = title
  }

  destroy() {
    this.destroyed = true
  }

  isDestroyed() {
    return this.destroyed
  }
}

const Menu = {
  buildFromTemplate: (template) => {
    const menu = { template }
    menuBuilds.push(menu)
    return menu
  },
}

const nativeImage = {
  createFromPath: (file) => {
    const exists = typeof file === 'string' && file !== '' && fs.existsSync(file)
    return {
      path: file,
      isEmpty: () => !exists,
      toDataURL: () => (exists ? 'data:image/png;base64,STUB' : ''),
      toPNG: () => (exists ? Buffer.from('png-from-file') : Buffer.alloc(0)),
    }
  },
  createFromDataURL: (url) => ({
    dataUrl: url,
    isEmpty: () => !url,
    toDataURL: () => url,
    toPNG: () => (url ? Buffer.from('png-from-dataurl') : Buffer.alloc(0)),
  }),
  createFromBuffer: (buffer) => ({
    buffer,
    isEmpty: () => !buffer || buffer.length === 0,
    toDataURL: () => `data:image/png;base64,${Buffer.from(buffer).toString('base64')}`,
    toPNG: () => Buffer.from(buffer),
  }),
  createEmpty: () => ({
    isEmpty: () => true,
    toDataURL: () => '',
    toPNG: () => Buffer.alloc(0),
  }),
}

/* ---------- 通知 ---------- */

const notifications = []
let notificationSupported = true

class Notification extends EventEmitter {
  constructor(options) {
    super()
    this.options = options
    this.shown = false
    this.closed = false
    notifications.push(this)
  }

  static isSupported() {
    return notificationSupported
  }

  show() {
    this.shown = true
    this.emit('show')
  }

  close() {
    this.closed = true
    this.emit('close')
  }
}

/* ---------- 全局快捷键 ---------- */

const shortcutHandlers = new Map()
const shortcutTaken = new Set()
let shortcutUnregisterAllCalls = 0

const globalShortcut = {
  register: (accelerator, callback) => {
    if (shortcutTaken.has(accelerator)) return false
    if (shortcutHandlers.has(accelerator)) return false
    shortcutHandlers.set(accelerator, callback)
    return true
  },
  unregister: (accelerator) => {
    shortcutHandlers.delete(accelerator)
  },
  isRegistered: (accelerator) => shortcutHandlers.has(accelerator),
  unregisterAll: () => {
    shortcutHandlers.clear()
    shortcutUnregisterAllCalls += 1
  },
}

/* ---------- 对话框 ---------- */

const dialogCalls = []
let dialogOpenResult = { canceled: true, filePaths: [] }
let dialogSaveResult = { canceled: true, filePath: undefined }
let dialogError = null

const dialog = {
  showOpenDialog: async (...args) => {
    dialogCalls.push({ kind: 'open', args })
    if (dialogError) throw dialogError
    return dialogOpenResult
  },
  showSaveDialog: async (...args) => {
    dialogCalls.push({ kind: 'save', args })
    if (dialogError) throw dialogError
    return dialogSaveResult
  },
}

/* ---------- 剪贴板（Electron 45+ W3C 异步 API） ---------- */

class ClipboardItem {
  constructor(items) {
    this._items = items
    this.types = Object.keys(items)
  }

  async getType(type) {
    if (!(type in this._items)) throw new Error(`没有类型：${type}`)
    return this._items[type]
  }
}

const clip = { text: '', items: [], cleared: 0 }
let clipError = null

function assertClip() {
  if (clipError) throw clipError
}

const clipboard = {
  writeText: async (text) => {
    assertClip()
    clip.text = text
  },
  readText: async () => {
    assertClip()
    return clip.text
  },
  write: async (items) => {
    assertClip()
    clip.items = items
  },
  read: async () => {
    assertClip()
    return clip.items
  },
  has: async (mime) => {
    assertClip()
    if (clip.items.some((item) => item.types.includes(mime))) return true
    return mime === 'text/plain' && clip.text !== ''
  },
  clear: () => {
    assertClip()
    clip.text = ''
    clip.items = []
    clip.cleared += 1
  },
}

/* ---------- 登录项 ---------- */

let loginItemSettings = { openAtLogin: false }
const loginCalls = []
let appUserModelId = null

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
    getName: () => 'TestApp',
    getVersion: () => '0.1.0',
    getAppPath: () => '/app',
    isReady: () => appReady,
    dock: {
      setBadge: (text) => {
        dockBadges.push(text)
      },
    },
    setAppUserModelId: (id) => {
      appUserModelId = id
    },
    setLoginItemSettings: (settings) => {
      loginCalls.push(settings)
      loginItemSettings = { ...loginItemSettings, ...settings }
    },
    getLoginItemSettings: () => ({ ...loginItemSettings }),
  },
  BrowserWindow,
  Tray,
  Menu,
  nativeImage,
  Notification,
  ClipboardItem,
  globalShortcut,
  dialog,
  clipboard,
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
  __setReady: (next) => {
    appReady = next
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
  __tray: {
    get instances() {
      return trays.slice()
    },
    get menus() {
      return menuBuilds.slice()
    },
    get dockBadges() {
      return dockBadges.slice()
    },
    reset: () => {
      trays.length = 0
      menuBuilds.length = 0
      dockBadges.length = 0
    },
  },
  __notify: {
    get instances() {
      return notifications.slice()
    },
    setSupported: (value) => {
      notificationSupported = value
    },
    reset: () => {
      notifications.length = 0
      notificationSupported = true
    },
  },
  __shortcut: {
    take: (accelerator) => shortcutTaken.add(accelerator),
    release: (accelerator) => shortcutTaken.delete(accelerator),
    trigger: (accelerator) => {
      const handler = shortcutHandlers.get(accelerator)
      if (!handler) throw new Error(`没有注册的快捷键：${accelerator}`)
      handler()
    },
    get registered() {
      return [...shortcutHandlers.keys()]
    },
    get unregisterAllCalls() {
      return shortcutUnregisterAllCalls
    },
    reset: () => {
      shortcutHandlers.clear()
      shortcutTaken.clear()
      shortcutUnregisterAllCalls = 0
    },
  },
  __dialog: {
    get calls() {
      return dialogCalls.slice()
    },
    setOpenResult: (result) => {
      dialogOpenResult = result
    },
    setSaveResult: (result) => {
      dialogSaveResult = result
    },
    setError: (error) => {
      dialogError = error
    },
    reset: () => {
      dialogCalls.length = 0
      dialogOpenResult = { canceled: true, filePaths: [] }
      dialogSaveResult = { canceled: true, filePath: undefined }
      dialogError = null
    },
  },
  __clipboard: {
    get text() {
      return clip.text
    },
    get items() {
      return clip.items.slice()
    },
    get cleared() {
      return clip.cleared
    },
    setError: (error) => {
      clipError = error
    },
    reset: () => {
      clip.text = ''
      clip.items = []
      clip.cleared = 0
      clipError = null
    },
  },
  __login: {
    get calls() {
      return loginCalls.slice()
    },
    get settings() {
      return { ...loginItemSettings }
    },
    reset: () => {
      loginCalls.length = 0
      loginItemSettings = { openAtLogin: false }
      appUserModelId = null
    },
  },
  __getAppUserModelId: () => appUserModelId,
}
