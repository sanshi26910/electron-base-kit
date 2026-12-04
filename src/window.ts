import { BrowserWindow, screen } from 'electron'
import { settings } from './settings'
import type { WindowConfig } from '../types'

interface Bounds {
  x: number
  y: number
  width: number
  height: number
}

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

const FALLBACK = { width: 1200, height: 800, minWidth: 900, minHeight: 600 }

/** 窗口面积至少有这么比例落在某个屏幕上才算可见 */
const VISIBLE_RATIO = 0.3

/** 移动/缩放停止多久后写盘 */
const SAVE_DELAY = 300

let defaults: WindowConfig = {}

/** 按 id 记住创建过的窗口，供单实例锁、托盘、自动更新取用 */
const registry = new Map<string, BrowserWindow>()

export function setWindowDefaults(config?: WindowConfig): void {
  defaults = config ?? {}
}

/** 取窗口引用。已销毁的当作不存在。 */
export function getWindow(id = 'main'): BrowserWindow | undefined {
  const win = registry.get(id)
  if (!win) return undefined

  if (win.isDestroyed()) {
    registry.delete(id)
    return undefined
  }

  return win
}

/** 还原、显示、聚焦。窗口不存在时返回 false，不抛错。 */
export function focusWindow(id = 'main'): boolean {
  const win = getWindow(id)
  if (!win) return false

  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  return true
}

export interface CreateWindowOptions {
  /** preload 脚本绝对路径 */
  preload: string
  /** 生产环境入口绝对路径 */
  renderer: string
  /** 窗口标识，默认 main。决定记忆数据存在哪个键下 */
  id?: string
  width?: number
  height?: number
  minWidth?: number
  minHeight?: number
  remember?: boolean
  ensureVisible?: boolean
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

function intersectArea(a: Rect, b: Rect): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return width > 0 && height > 0 ? width * height : 0
}

function isBounds(value: unknown): value is Bounds {
  if (value === null || typeof value !== 'object') return false

  const bounds = value as Record<string, unknown>
  for (const key of ['x', 'y', 'width', 'height']) {
    if (!Number.isFinite(bounds[key] as number)) return false
  }
  return (bounds.width as number) > 0 && (bounds.height as number) > 0
}

/** 窗口和哪块屏幕重叠最多 */
function bestWorkArea(rect: Rect): Rect {
  let best = screen.getPrimaryDisplay().workArea
  let bestArea = 0

  for (const display of screen.getAllDisplays()) {
    const area = intersectArea(rect, display.workArea)
    if (area > bestArea) {
      bestArea = area
      best = display.workArea
    }
  }

  return best
}

/** 不可见时回主屏居中 */
function centerOnPrimary(size: { width: number; height: number }): Bounds {
  const primary = screen.getPrimaryDisplay().workArea
  const width = Math.min(size.width, primary.width)
  const height = Math.min(size.height, primary.height)

  return {
    x: primary.x + Math.round((primary.width - width) / 2),
    y: primary.y + Math.round((primary.height - height) / 2),
    width,
    height,
  }
}

function resolveBounds(
  saved: Bounds | undefined,
  size: { width: number; height: number },
  ensureVisible: boolean,
): { bounds: Partial<Bounds>; center: boolean } {
  if (!saved) {
    return { bounds: { width: size.width, height: size.height }, center: true }
  }

  if (!ensureVisible) {
    return { bounds: saved, center: false }
  }

  const area = bestWorkArea(saved)
  const ratio = intersectArea(saved, area) / (saved.width * saved.height)

  if (ratio < VISIBLE_RATIO) {
    return { bounds: centerOnPrimary(saved), center: false }
  }

  const width = Math.min(saved.width, area.width)
  const height = Math.min(saved.height, area.height)

  return {
    bounds: {
      x: clamp(saved.x, area.x, area.x + area.width - width),
      y: clamp(saved.y, area.y, area.y + area.height - height),
      width,
      height,
    },
    center: false,
  }
}

function attachPersistence(win: BrowserWindow, key: string): void {
  let timer: ReturnType<typeof setTimeout> | null = null

  const save = (): void => {
    if (win.isDestroyed()) return
    if (win.isMaximized() || win.isMinimized() || win.isFullScreen()) return

    settings.set(`${key}.bounds`, win.getBounds())
  }

  const schedule = (): void => {
    if (timer) clearTimeout(timer)

    timer = setTimeout(() => {
      timer = null
      save()
    }, SAVE_DELAY)

    timer.unref?.()
  }

  win.on('move', schedule)
  win.on('resize', schedule)
  win.on('maximize', () => settings.set(`${key}.maximized`, true))
  win.on('unmaximize', () => settings.set(`${key}.maximized`, false))
  win.on('close', () => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    save()
    // 窗口关闭后进程可能马上退出，这里直接落盘，不等 100ms 防抖
    void settings.flush()
  })
}

/** 受显示器变化保护的窗口，全局只注册一次 screen 监听 */
const guarded = new Set<BrowserWindow>()
let screenHooked = false

function guardAll(): void {
  for (const win of guarded) {
    if (win.isDestroyed()) {
      guarded.delete(win)
      continue
    }
    if (win.isMaximized() || win.isMinimized() || win.isFullScreen()) continue

    const current = win.getBounds()
    const area = bestWorkArea(current)
    if (intersectArea(current, area) / (current.width * current.height) >= VISIBLE_RATIO) continue

    win.setBounds(centerOnPrimary(current))
  }
}

function attachDisplayGuard(win: BrowserWindow): void {
  guarded.add(win)

  if (!screenHooked) {
    screenHooked = true
    screen.on('display-removed', guardAll)
    screen.on('display-metrics-changed', guardAll)
  }

  win.once('closed', () => {
    guarded.delete(win)
  })
}

/**
 * 创建窗口。位置和尺寸从 settings 里按 id 读写。
 *
 * 必须在 bootstrap 之后调用。
 */
export function createWindow(options: CreateWindowOptions): BrowserWindow {
  const id = options.id ?? 'main'
  const remember = options.remember ?? defaults.remember ?? true
  const ensureVisible = options.ensureVisible ?? defaults.ensureVisible ?? true

  const size = {
    width: options.width ?? defaults.width ?? FALLBACK.width,
    height: options.height ?? defaults.height ?? FALLBACK.height,
  }
  const minWidth = options.minWidth ?? defaults.minWidth ?? FALLBACK.minWidth
  const minHeight = options.minHeight ?? defaults.minHeight ?? FALLBACK.minHeight

  const key = `window.${id}`
  const saved = remember ? settings.get<unknown>(`${key}.bounds`, undefined) : undefined
  const maximized = remember ? settings.get<boolean>(`${key}.maximized`, false) : false

  if (!remember) {
    settings.remove(`${key}.bounds`)
    settings.remove(`${key}.maximized`)
  }

  const { bounds, center } = resolveBounds(isBounds(saved) ? saved : undefined, size, ensureVisible)

  const win = new BrowserWindow({
    ...bounds,
    minWidth,
    minHeight,
    center,
    show: false,
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: options.preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  if (maximized) win.maximize()

  win.once('ready-to-show', () => {
    win.show()

    // 先记一次初始位置，业务不拖窗口也能在 settings 里看到这条记录
    if (!remember) return
    if (win.isMaximized() || win.isMinimized() || win.isFullScreen()) return
    settings.set(`${key}.bounds`, win.getBounds())
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    win.loadFile(options.renderer)
  }

  if (remember) attachPersistence(win, key)
  if (ensureVisible) attachDisplayGuard(win)

  // 同一个 id 再创建会覆盖前一个引用，记忆数据也随之共用
  registry.set(id, win)
  win.once('closed', () => {
    if (registry.get(id) === win) registry.delete(id)
  })

  return win
}
