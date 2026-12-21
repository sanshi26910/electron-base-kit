import { app, Menu, Tray, nativeImage } from 'electron'
import type { MenuItemConstructorOptions } from 'electron'
import { logger } from './logger'
import { focusWindow } from './window'

const log = logger.child('tray')

export interface TrayMenuItem {
  label?: string
  type?: 'normal' | 'separator' | 'checkbox' | 'radio'
  checked?: boolean
  enabled?: boolean
  visible?: boolean
  click?: () => void
  submenu?: TrayMenuItem[]
}

export interface TrayOptions {
  /** 图标绝对路径，png / ico */
  icon: string
  /** 鼠标悬停提示，默认应用名 */
  tooltip?: string
  /** 右键菜单，不传用默认菜单（显示主窗口 / 退出） */
  menu?: TrayMenuItem[]
  /** 左键点击回调。不传默认 focusWindow('main')，传 null 不响应 */
  onClick?: (() => void) | null
}

let enabled = false
let instance: Tray | null = null
let tooltip = ''
let badge = 0

function applyTooltip(): void {
  if (!instance) return
  const suffix = badge > 0 && process.platform !== 'darwin' ? ` (${badge})` : ''
  instance.setToolTip(`${tooltip}${suffix}`)
}

function wrapClick(fn?: () => void): (() => void) | undefined {
  if (!fn) return undefined
  return () => {
    try {
      fn()
    } catch (err) {
      log.error('菜单点击回调抛错', err)
    }
  }
}

function toTemplate(items: TrayMenuItem[]): MenuItemConstructorOptions[] {
  return items.map((item) => {
    const entry: MenuItemConstructorOptions = {}
    if (item.label !== undefined) entry.label = item.label
    if (item.type !== undefined) entry.type = item.type
    if (item.checked !== undefined) entry.checked = item.checked
    if (item.enabled !== undefined) entry.enabled = item.enabled
    if (item.visible !== undefined) entry.visible = item.visible
    const click = wrapClick(item.click)
    if (click) entry.click = click
    if (item.submenu) entry.submenu = toTemplate(item.submenu)
    return entry
  })
}

function defaultMenu(): TrayMenuItem[] {
  return [
    { label: '显示主窗口', click: () => focusWindow('main') },
    { type: 'separator' },
    { label: '退出', click: () => app.quit() },
  ]
}

function applyMenu(items: TrayMenuItem[]): void {
  if (!instance) return
  instance.setContextMenu(Menu.buildFromTemplate(toTemplate(items)))
}

function destroy(): void {
  if (!instance) return
  instance.destroy()
  instance = null
  log.info('托盘已销毁')
}

/** 由 bootstrap 调用。重复调用无副作用。 */
export function initTray(): void {
  if (enabled) return
  enabled = true
  app.on('will-quit', destroy)
}

export interface TrayApi {
  readonly isCreated: boolean
  /** 创建托盘。已创建、图标读不到、能力没启用都返回 false */
  create(options: TrayOptions): boolean
  /** 替换右键菜单，托盘不存在时忽略 */
  setMenu(items: TrayMenuItem[]): void
  /** 未读角标，0 清除 */
  setBadge(count: number): void
  /** 鼠标悬停提示 */
  setTooltip(text: string): void
  /** 销毁托盘，可再次 create */
  destroy(): void
}

export const tray: TrayApi = {
  get isCreated(): boolean {
    return instance !== null
  },

  create(options: TrayOptions): boolean {
    if (!enabled) {
      log.warn('托盘能力未启用，features.tray 为 false')
      return false
    }
    if (instance) {
      log.warn('托盘已创建，先 destroy 再重建')
      return false
    }

    const image = nativeImage.createFromPath(options.icon)
    if (image.isEmpty()) {
      log.error('托盘图标不存在或无法读取', { icon: options.icon })
      return false
    }

    tooltip = options.tooltip ?? app.getName()
    badge = 0
    instance = new Tray(image)
    applyTooltip()
    applyMenu(options.menu ?? defaultMenu())

    const onClick = options.onClick === undefined ? () => focusWindow('main') : options.onClick
    if (onClick) {
      const handler = wrapClick(onClick)
      if (handler) instance.on('click', handler)
    }

    log.info('托盘已创建', { icon: options.icon })
    return true
  },

  setMenu(items: TrayMenuItem[]): void {
    applyMenu(items)
  },

  setBadge(count: number): void {
    badge = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0
    if (process.platform === 'darwin') {
      app.dock?.setBadge(badge > 0 ? String(badge) : '')
    }
    applyTooltip()
  },

  setTooltip(text: string): void {
    tooltip = text
    applyTooltip()
  },

  destroy,
}
