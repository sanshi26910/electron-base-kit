import { app, session, shell } from 'electron'
import type { SecurityConfig } from '../types'
import { logger } from './logger'

const log = logger.child('security')

let initialized = false

/** 应用自己的页面：打包后是 file://，开发时是 Vite 的地址 */
function isInternal(url: string): boolean {
  if (!url) return false
  if (url.startsWith('file://')) return true

  const dev = process.env.ELECTRON_RENDERER_URL
  if (!dev) return false

  try {
    return url.startsWith(new URL(dev).origin)
  } catch {
    return false
  }
}

/** 只对 http/https 唤起浏览器。自定义协议会打开别的应用，可能被利用 */
function openExternal(url: string): void {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return

  void shell.openExternal(url)
}

/** 由 bootstrap 调用。重复调用无副作用。 */
export function initSecurity(config?: SecurityConfig): void {
  if (initialized) return
  initialized = true

  const allowed = new Set<string>(config?.permissions ?? [])

  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (!isInternal(url)) {
        log.info('拦截新窗口', { url })
        openExternal(url)
      }
      return { action: 'deny' }
    })

    contents.on('will-navigate', (event, url) => {
      if (isInternal(url)) return

      event.preventDefault()
      log.info('拦截导航', { url })
      openExternal(url)
    })

    contents.on('will-attach-webview', (event) => {
      event.preventDefault()
      log.warn('拦截 webview')
    })
  })

  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => {
    const ok = allowed.has(permission)
    if (!ok) log.info('拒绝权限请求', { permission })
    callback(ok)
  })

  // 有些 API 先做 check 再发 request，两边都按白名单才不会漏
  session.defaultSession.setPermissionCheckHandler((_contents, permission) => allowed.has(permission))
}
