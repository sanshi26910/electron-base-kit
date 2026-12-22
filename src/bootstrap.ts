import type { AppConfig } from '../types'
import { initAutolaunch } from './autolaunch'
import { initClipboard } from './clipboard'
import { initCrash } from './crash'
import { initDeepLink } from './deeplink'
import { initDialog } from './dialog'
import { initLicense } from './license'
import { initLogger } from './logger'
import { initNotify } from './notify'
import { initSecurity } from './security'
import { initSettings } from './settings'
import { initShortcut } from './shortcut'
import { acquireSingleInstance } from './single-instance'
import { initTray } from './tray'
import { initUpdater } from './updater'
import { setWindowDefaults } from './window'

function assertConfig(config: AppConfig): void {
  if (!config || typeof config !== 'object') {
    throw new TypeError('bootstrap: 缺少 config')
  }
  if (!config.appId) {
    throw new Error('bootstrap: config.appId 不能为空')
  }
  if (!config.productName) {
    throw new Error('bootstrap: config.productName 不能为空')
  }
}

/**
 * 初始化框架。
 *
 * 返回 false 表示已有实例持锁，本进程正在退出，业务不要再建窗口。
 * 常开能力初始化失败直接抛；可选能力失败只记错误，继续启动。
 */
export function bootstrap(config: AppConfig): boolean {
  assertConfig(config)

  // 日志先起，后面任何失败都有地方落
  initLogger(config.log)

  // 拿不到锁就直接退出，不初始化其余能力
  if (!acquireSingleInstance()) return false

  initSettings()
  setWindowDefaults(config.window)

  // 兜底。业务应该更早在 whenReady 之前调，否则 macOS 冷启动的 URL 会丢
  initDeepLink(config.protocol)

  // 常开能力，按依赖顺序初始化
  initSecurity(config.security)
  // IPC 契约不需要初始化，ipc.handle 随时可调
  initCrash(config.crash)

  // 可选能力，由 app.config.json 的 features 控制
  if (config.features?.updater) {
    initUpdater(config.update)
  }
  if (config.features?.license) {
    initLicense(config.license)
  }
  if (config.features?.tray) {
    initTray()
  }
  if (config.features?.notify) {
    initNotify(config.appId)
  }
  if (config.features?.shortcut) {
    initShortcut()
  }
  if (config.features?.dialog) {
    initDialog()
  }
  if (config.features?.clipboard) {
    initClipboard()
  }
  if (config.features?.autolaunch) {
    initAutolaunch(config.appId)
  }

  return true
}
