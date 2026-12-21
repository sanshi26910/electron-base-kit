import { app, Notification } from 'electron'
import { logger } from './logger'

const log = logger.child('notify')

export interface NotifyOptions {
  title: string
  body?: string
  /** 业务标识，点击回调里原样带回 */
  id?: string
  /** 图标绝对路径 */
  icon?: string
  silent?: boolean
}

export interface NotifyClickEvent {
  id?: string
}

export type NotifyClickListener = (event: NotifyClickEvent) => void

let enabled = false
const listeners = new Set<NotifyClickListener>()
/** 通知实例必须保留引用，否则被 GC 后 click 事件不会触发 */
const active = new Set<Notification>()

function emitClick(id?: string): void {
  const event: NotifyClickEvent = id === undefined ? {} : { id }
  for (const listener of listeners) {
    try {
      const result = listener(event) as unknown
      if (result && typeof (result as Promise<unknown>).catch === 'function') {
        ;(result as Promise<unknown>).catch((err) => log.error('onClick 回调抛错', err))
      }
    } catch (err) {
      log.error('onClick 回调抛错', err)
    }
  }
}

/** 由 bootstrap 调用。win32 上设 AppUserModelID，否则通知不显示。重复调用无副作用。 */
export function initNotify(appId: string): void {
  if (enabled) return
  enabled = true

  if (process.platform === 'win32' && appId) {
    app.setAppUserModelId(appId)
  }
}

export interface NotifyApi {
  readonly supported: boolean
  /** 弹通知，成功返回 true */
  show(options: NotifyOptions): boolean
  /** 点击回调，返回取消函数 */
  onClick(listener: NotifyClickListener): () => void
}

export const notify: NotifyApi = {
  get supported(): boolean {
    return Notification.isSupported()
  },

  show(options: NotifyOptions): boolean {
    if (!enabled) {
      log.warn('通知能力未启用，features.notify 为 false')
      return false
    }
    if (!options?.title || options.title.trim() === '') {
      log.warn('通知标题不能为空')
      return false
    }
    if (!Notification.isSupported()) {
      log.warn('当前平台不支持系统通知')
      return false
    }

    const notification = new Notification({
      title: options.title,
      body: options.body ?? '',
      ...(options.icon ? { icon: options.icon } : {}),
      ...(options.silent ? { silent: true } : {}),
    })
    active.add(notification)

    notification.on('show', () => {
      log.debug('通知已展示', { id: options.id })
    })
    notification.on('click', () => {
      active.delete(notification)
      emitClick(options.id)
    })
    notification.on('close', () => {
      active.delete(notification)
    })
    notification.on('failed', (_event, error) => {
      active.delete(notification)
      log.error('通知展示失败', error)
    })

    try {
      notification.show()
    } catch (err) {
      active.delete(notification)
      log.error('通知展示失败', err)
      return false
    }

    log.info('发送通知', { title: options.title, id: options.id })
    return true
  },

  onClick(listener: NotifyClickListener): () => void {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
}
