import type { AppConfig } from '../types'
import { initLogger } from './logger'
import { initSettings } from './settings'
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
 * 常开能力初始化失败直接抛；可选能力失败只记错误，继续启动。
 */
export function bootstrap(config: AppConfig): void {
  assertConfig(config)

  // 日志先起，settings 读写失败才有地方落
  initLogger(config.log)
  initSettings()
  setWindowDefaults(config.window)

  // 常开能力，按依赖顺序初始化
  // 单实例锁
  // 安全基线
  // IPC 契约
  // 崩溃捕获

  // 可选能力，由 app.config.json 的 features 控制
  if (config.features?.updater) {
    // 自动更新
  }
  if (config.features?.license) {
    // 授权校验
  }
  if (config.features?.tray) {
    // 系统托盘
  }
  if (config.features?.notify) {
    // 系统通知
  }
  if (config.features?.shortcut) {
    // 全局快捷键
  }
  if (config.features?.dialog) {
    // 文件对话框
  }
  if (config.features?.clipboard) {
    // 剪贴板
  }
  if (config.features?.autolaunch) {
    // 开机自启
  }
  if (config.features?.deeplink) {
    // deep link
  }
}
