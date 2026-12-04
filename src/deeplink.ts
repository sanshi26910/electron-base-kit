import { app } from 'electron'
import { resolve } from 'node:path'
import { logger } from './logger'

const log = logger.child('deeplink')

type Listener = (url: string) => void

/** 协议名：小写字母开头，可含数字、+、-、. */
const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*$/

let protocol = ''
let registered = false
let pending: string[] = []
const listeners = new Set<Listener>()

/** 还没人订阅时先存着，onUrl 注册时补发 */
function emit(url: string): void {
  if (listeners.size === 0) {
    pending.push(url)
    return
  }

  for (const fn of [...listeners]) {
    try {
      fn(url)
    } catch (err) {
      log.error('onUrl 回调抛错', err)
    }
  }
}

function findUrl(argv: string[]): string | undefined {
  if (!protocol) return undefined

  const prefix = `${protocol}://`
  return argv.find((arg) => arg.toLowerCase().startsWith(prefix))
}

function registerProtocol(scheme: string): boolean {
  try {
    // 开发模式下注册的是 Electron 本身，得把可执行文件和脚本路径一起传
    if (process.defaultApp && process.argv.length >= 2) {
      return app.setAsDefaultProtocolClient(scheme, process.execPath, [resolve(process.argv[1])])
    }
    return app.setAsDefaultProtocolClient(scheme)
  } catch (err) {
    log.error('注册协议失败', err)
    return false
  }
}

/**
 * 注册协议并开始收集 URL。
 *
 * macOS 冷启动的 open-url 在 ready 之前触发，必须在 app.whenReady() 前调用。
 * 幂等；scheme 为空时什么都不做，也不标记已处理。
 */
export function initDeepLink(scheme?: string): void {
  if (registered) return

  const cleaned = scheme?.trim().toLowerCase()
  if (!cleaned) return

  if (!SCHEME_PATTERN.test(cleaned)) {
    log.warn('协议名不合法，跳过注册', { scheme })
    return
  }

  registered = true
  protocol = cleaned

  if (!registerProtocol(cleaned)) {
    log.warn('协议注册失败，系统可能拒绝或开发模式路径不对', { scheme: cleaned })
  }

  app.on('open-url', (event, url) => {
    event.preventDefault()
    log.info('收到 open-url', { url })
    emit(url)
  })

  app.on('second-instance', (_event, argv) => {
    const url = findUrl(argv)
    if (!url) return

    log.info('从 argv 收到 URL', { url })
    emit(url)
  })

  // Windows / Linux 冷启动的 URL 直接在 argv 里，macOS 走 open-url
  const initial = findUrl(process.argv)
  if (initial) {
    log.info('冷启动 URL', { url: initial })
    emit(initial)
  }
}

/** 订阅 URL。注册时会把之前缓存的 URL 补发一遍。 */
export function onDeepLinkUrl(listener: Listener): () => void {
  listeners.add(listener)

  if (pending.length > 0) {
    const queued = pending
    pending = []

    for (const url of queued) {
      try {
        listener(url)
      } catch (err) {
        log.error('onUrl 回调抛错', err)
      }
    }
  }

  return () => {
    listeners.delete(listener)
  }
}

export interface DeepLinkApi {
  /** 注册协议，必须在 app.whenReady() 之前调用 */
  init(scheme?: string): void
  /** 订阅 URL，返回取消函数 */
  onUrl(listener: Listener): () => void
}

export const deepLink: DeepLinkApi = {
  init: initDeepLink,
  onUrl: onDeepLinkUrl,
}
