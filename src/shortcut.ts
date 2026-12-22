import { app, globalShortcut } from 'electron'
import { logger } from './logger'

const log = logger.child('shortcut')

let enabled = false
/** 本包注册成功的快捷键，注销和退出清理都以它为准 */
const registered = new Set<string>()

function unregisterAll(): void {
  if (registered.size === 0) return
  for (const accelerator of registered) {
    try {
      globalShortcut.unregister(accelerator)
    } catch (err) {
      log.error('快捷键注销抛错', err)
    }
  }
  log.info('已注销全部快捷键', { count: registered.size })
  registered.clear()
}

/** 由 bootstrap 调用。重复调用无副作用。 */
export function initShortcut(): void {
  if (enabled) return
  enabled = true
  app.on('will-quit', unregisterAll)
}

export interface ShortcutApi {
  /** 注册全局快捷键，成功返回 true */
  register(accelerator: string, handler: () => void): boolean
  /** 注销单个快捷键，没注册过时忽略 */
  unregister(accelerator: string): void
  /** 注销本包注册的全部快捷键 */
  unregisterAll(): void
  /** 当前是否注册成功 */
  isRegistered(accelerator: string): boolean
}

export const shortcut: ShortcutApi = {
  register(accelerator: string, handler: () => void): boolean {
    if (!enabled) {
      log.warn('快捷键能力未启用，features.shortcut 为 false')
      return false
    }
    if (typeof accelerator !== 'string' || accelerator.trim() === '') {
      log.warn('快捷键不能为空')
      return false
    }
    if (typeof handler !== 'function') {
      log.warn('快捷键回调必须是函数', { accelerator })
      return false
    }
    if (registered.has(accelerator)) {
      log.warn('快捷键已注册，先 unregister 再换回调', { accelerator })
      return false
    }
    if (!app.isReady()) {
      log.warn('应用尚未就绪，快捷键要在 app.whenReady() 之后注册', { accelerator })
      return false
    }

    const wrapped = (): void => {
      try {
        handler()
      } catch (err) {
        log.error('快捷键回调抛错', err)
      }
    }

    let ok = false
    try {
      ok = globalShortcut.register(accelerator, wrapped)
    } catch (err) {
      log.error('快捷键注册抛错', err)
      return false
    }

    if (!ok) {
      log.warn('快捷键注册失败，可能被其他应用占用', { accelerator })
      return false
    }

    registered.add(accelerator)
    log.info('快捷键已注册', { accelerator })
    return true
  },

  unregister(accelerator: string): void {
    if (!registered.has(accelerator)) return
    try {
      globalShortcut.unregister(accelerator)
    } catch (err) {
      log.error('快捷键注销抛错', err)
    }
    registered.delete(accelerator)
    log.info('快捷键已注销', { accelerator })
  },

  unregisterAll,

  isRegistered(accelerator: string): boolean {
    return registered.has(accelerator)
  },
}
