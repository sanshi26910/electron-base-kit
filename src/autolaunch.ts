import { app } from 'electron'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { logger } from './logger'

const log = logger.child('autolaunch')

let enabled = false
let desktopFile = ''

function isSupportedPlatform(): boolean {
  return process.platform === 'darwin' || process.platform === 'win32' || process.platform === 'linux'
}

function autostartDir(): string {
  const base = process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
  return join(base, 'autostart')
}

function safeName(appId: string): string {
  const cleaned = appId.replace(/[^a-zA-Z0-9._-]/g, '-')
  return cleaned === '' ? 'app' : cleaned
}

/** 由 bootstrap 调用。重复调用无副作用。 */
export function initAutolaunch(appId: string): void {
  if (enabled) return
  enabled = true
  desktopFile = join(autostartDir(), `${safeName(appId)}.desktop`)
}

/** 按 Desktop Entry 规范给 Exec 加引号并转义 */
function quoteExec(value: string): string {
  if (!/[\s"'\\$`]/.test(value)) return value
  const escaped = value.replace(/(["`$\\])/g, '\\$1')
  return `"${escaped}"`
}

function linuxExec(): string {
  // AppImage 运行时 execPath 指向挂载目录里的临时文件，要用 APPIMAGE 指向原文件
  return process.env.APPIMAGE || process.execPath
}

function isEffective(state: { openAtLogin: boolean; status?: string }): boolean {
  return state.openAtLogin === true && state.status !== 'requires-approval'
}

function warnDisabled(): void {
  log.warn('开机自启能力未启用，features.autolaunch 为 false')
}

function enable(): boolean {
  if (!enabled) {
    warnDisabled()
    return false
  }
  if (!isSupportedPlatform()) {
    log.warn('当前平台不支持开机自启', { platform: process.platform })
    return false
  }
  if (!app.isPackaged) {
    log.warn('开发模式下不写入开机自启，打包后生效')
    return false
  }

  try {
    if (process.platform === 'linux') {
      const name = String(app.getName()).replace(/[\r\n]+/g, ' ')
      const content = [
        '[Desktop Entry]',
        'Type=Application',
        `Name=${name}`,
        `Exec=${quoteExec(linuxExec())}`,
        'X-GNOME-Autostart-enabled=true',
        '',
      ].join('\n')
      mkdirSync(dirname(desktopFile), { recursive: true })
      writeFileSync(desktopFile, content)
      log.info('已开启开机自启')
      return existsSync(desktopFile)
    }

    app.setLoginItemSettings({ openAtLogin: true })
    const state = app.getLoginItemSettings()
    if (!isEffective(state)) {
      log.warn('开机自启未生效，可能需要在系统设置里允许', { status: state.status })
      return false
    }
    log.info('已开启开机自启')
    return true
  } catch (err) {
    log.error('开启开机自启失败', err)
    return false
  }
}

function disable(): boolean {
  if (!enabled) {
    warnDisabled()
    return false
  }
  if (!isSupportedPlatform()) {
    log.warn('当前平台不支持开机自启', { platform: process.platform })
    return false
  }
  if (!app.isPackaged) {
    log.warn('开发模式下不写入开机自启，打包后生效')
    return false
  }

  try {
    if (process.platform === 'linux') {
      rmSync(desktopFile, { force: true })
      const ok = !existsSync(desktopFile)
      if (ok) log.info('已关闭开机自启')
      return ok
    }

    app.setLoginItemSettings({ openAtLogin: false })
    const state = app.getLoginItemSettings()
    if (state.openAtLogin) {
      log.warn('关闭开机自启未生效', { status: state.status })
      return false
    }
    log.info('已关闭开机自启')
    return true
  } catch (err) {
    log.error('关闭开机自启失败', err)
    return false
  }
}

export interface AutolaunchApi {
  /** 当前平台是否支持 */
  readonly supported: boolean
  /** 当前是否已设为开机自启 */
  isEnabled(): boolean
  /** 开启开机自启，回读确认生效后返回 true */
  enable(): boolean
  /** 关闭开机自启，确认移除后返回 true */
  disable(): boolean
  /** 按布尔值开启或关闭 */
  set(enabled: boolean): boolean
}

export const autolaunch: AutolaunchApi = {
  get supported(): boolean {
    return isSupportedPlatform()
  },

  isEnabled(): boolean {
    if (!isSupportedPlatform()) return false
    try {
      if (process.platform === 'linux') return existsSync(desktopFile)
      return isEffective(app.getLoginItemSettings())
    } catch (err) {
      log.error('读取开机自启状态失败', err)
      return false
    }
  },

  enable,

  disable,

  set(value: boolean): boolean {
    return value ? enable() : disable()
  },
}
