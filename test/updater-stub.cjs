// 测试用的 electron-updater 桩。通过 Module._load 钩子替换真实模块。
const { EventEmitter } = require('node:events')

class FakeUpdater extends EventEmitter {
  constructor() {
    super()
    this.autoDownload = true
    this.autoInstallOnAppQuit = true
    this.logger = console
    this.feedURL = null
    this.checkCalls = 0
    this.downloadCalls = 0
    this.quitAndInstallCalls = []
  }

  setFeedURL(options) {
    this.feedURL = options
  }

  checkForUpdates() {
    this.checkCalls += 1
    return controller.checkImpl(this)
  }

  downloadUpdate() {
    this.downloadCalls += 1
    return controller.downloadImpl(this)
  }

  quitAndInstall(...args) {
    this.quitAndInstallCalls.push(args)
  }
}

const autoUpdater = new FakeUpdater()

const controller = {
  checkImpl: () => Promise.resolve(null),
  downloadImpl: () => Promise.resolve([]),
}

module.exports = {
  autoUpdater,
  __updater: {
    get checkCalls() {
      return autoUpdater.checkCalls
    },
    get downloadCalls() {
      return autoUpdater.downloadCalls
    },
    get feedURL() {
      return autoUpdater.feedURL
    },
    get quitAndInstallCalls() {
      return autoUpdater.quitAndInstallCalls.slice()
    },
    get autoInstallOnAppQuit() {
      return autoUpdater.autoInstallOnAppQuit
    },
    get autoDownload() {
      return autoUpdater.autoDownload
    },
    get logger() {
      return autoUpdater.logger
    },
    /** 检查时执行什么：默认什么事件都不发直接返回 */
    onCheck(impl) {
      controller.checkImpl = impl
    },
    /** 下载时执行什么 */
    onDownload(impl) {
      controller.downloadImpl = impl
    },
    emit(event, payload) {
      autoUpdater.emit(event, payload)
    },
    reset() {
      autoUpdater.removeAllListeners()
      autoUpdater.autoDownload = true
      autoUpdater.autoInstallOnAppQuit = true
      autoUpdater.logger = console
      autoUpdater.feedURL = null
      autoUpdater.checkCalls = 0
      autoUpdater.downloadCalls = 0
      autoUpdater.quitAndInstallCalls.length = 0
      controller.checkImpl = () => Promise.resolve(null)
      controller.downloadImpl = () => Promise.resolve([])
    },
  },
}
