import { app } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { UpdateConfig } from '../types'
import { logger } from './logger'
import { settings } from './settings'

const log = logger.child('updater')

export type UpdaterStatus =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'available'; version: string }
  | { state: 'downloading'; version: string; percent: number; transferred: number; total: number }
  | { state: 'downloaded'; version: string }
  | { state: 'not-available' }
  | { state: 'skipped'; version: string }
  | { state: 'manual-download'; version: string; url: string }
  | { state: 'error'; message: string }

export type UpdaterListener = (status: UpdaterStatus) => void

const SKIPPED_KEY = 'updater.skippedVersion'
const AUTO_CHECK_DELAY = 10_000

const listeners = new Set<UpdaterListener>()

let initialized = false
let status: UpdaterStatus = { state: 'idle' }
let autoDownload = true
let feed: { provider: 'generic' | 'github'; url: string; owner: string; repo: string; downloadUrl: string }
let checkPromise: Promise<UpdaterStatus> | null = null
let downloadPromise: Promise<void> | null = null
/** 当前处于检查还是下载阶段，决定错误日志写「检查失败」还是「下载失败」 */
let phase: 'check' | 'download' = 'check'
/** 同一个错误会被 error 事件和 rejected promise 各报一次，靠它去重 */
let lastError: unknown = null
let downloadingVersion = ''

function notify(next: UpdaterStatus): void {
  if (JSON.stringify(next) === JSON.stringify(status)) return
  status = next

  for (const listener of listeners) {
    // 回调抛错不能影响其他订阅者和状态机
    try {
      const result = listener(next) as unknown
      if (result && typeof (result as Promise<unknown>).catch === 'function') {
        ;(result as Promise<unknown>).catch((err) => log.error('onStatus 回调抛错', err))
      }
    } catch (err) {
      log.error('onStatus 回调抛错', err)
    }
  }
}

function versionOf(current: UpdaterStatus): string | undefined {
  return 'version' in current ? current.version : undefined
}

/** macOS 没有证书签不了名，Squirrel 装不上；Linux 只有 AppImage 能自动更新 */
function isManualPlatform(): boolean {
  if (process.platform === 'darwin') return true
  if (process.platform === 'linux') return !process.env.APPIMAGE
  return false
}

function resolveDownloadUrl(): string {
  if (feed.downloadUrl) return feed.downloadUrl
  if (feed.provider === 'github') return `https://github.com/${feed.owner}/${feed.repo}/releases/latest`
  return feed.url
}

function handleError(err: unknown): void {
  if (err === lastError) return
  lastError = err

  const error = err instanceof Error ? err : new Error(String(err))
  log.error(phase === 'download' ? '下载失败' : '检查失败', error)
  notify({ state: 'error', message: error.message })
}

function handleAvailable(version: string): void {
  log.info('发现新版本', { version })

  if (settings.get<string>(SKIPPED_KEY, '') === version) {
    log.info('跳过版本', { version })
    notify({ state: 'skipped', version })
    return
  }

  if (isManualPlatform()) {
    const url = resolveDownloadUrl()
    log.info('当前平台不支持自动更新，引导下载', { version, url })
    notify({ state: 'manual-download', version, url })
    return
  }

  notify({ state: 'available', version })
  if (autoDownload) void download()
}

function handleDownloaded(version: string): void {
  if (settings.get<string>(SKIPPED_KEY, '') === version) {
    // 下载途中用户点了跳过，不能让它退出时装上
    autoUpdater.autoInstallOnAppQuit = false
    log.debug('已下载的版本被跳过', { version })
    return
  }

  log.info('下载完成', { version })
  notify({ state: 'downloaded', version })
}

function check(): Promise<UpdaterStatus> {
  if (!initialized) return Promise.resolve(status)
  if (checkPromise) return checkPromise
  if (status.state === 'downloading' || status.state === 'downloaded') {
    return Promise.resolve(status)
  }

  phase = 'check'
  lastError = null
  log.debug('检查更新')

  checkPromise = autoUpdater
    .checkForUpdates()
    .then(() => status)
    .catch((err) => {
      handleError(err)
      return status
    })
    .finally(() => {
      checkPromise = null
    })

  return checkPromise
}

function download(): Promise<void> {
  if (!initialized) return Promise.resolve()
  if (downloadPromise) return downloadPromise
  if (status.state !== 'available') {
    log.warn('当前没有可下载的版本')
    return Promise.resolve()
  }

  const version = status.version
  downloadingVersion = version
  phase = 'download'
  lastError = null
  autoUpdater.autoInstallOnAppQuit = true
  notify({ state: 'downloading', version, percent: 0, transferred: 0, total: 0 })

  downloadPromise = autoUpdater
    .downloadUpdate()
    .then(() => undefined)
    .catch((err) => {
      handleError(err)
    })
    .finally(() => {
      downloadPromise = null
    })

  return downloadPromise
}

function install(): boolean {
  if (!initialized) return false
  if (status.state !== 'downloaded') {
    log.warn('没有已下载的更新')
    return false
  }

  log.info('退出并安装', { version: status.version })
  autoUpdater.quitAndInstall(true, true)
  return true
}

function skip(version?: string): boolean {
  if (!initialized) return false

  const target = version ?? versionOf(status)
  if (!target) {
    log.warn('当前没有可跳过的版本')
    return false
  }

  settings.set(SKIPPED_KEY, target)
  log.info('跳过版本', { version: target })

  if (versionOf(status) === target) {
    // 已经下好的包也不能在退出时装上
    autoUpdater.autoInstallOnAppQuit = false
    if (status.state !== 'skipped') notify({ state: 'skipped', version: target })
  }

  return true
}

function createUpdaterLogger() {
  return {
    info: (message?: unknown, ...args: unknown[]) => log.info(String(message), ...args),
    warn: (message?: unknown, ...args: unknown[]) => log.warn(String(message), ...args),
    error: (message?: unknown, ...args: unknown[]) => log.error(String(message), ...args),
    debug: (message?: unknown, ...args: unknown[]) => log.debug(String(message), ...args),
  }
}

/** 由 bootstrap 调用。重复调用无副作用。 */
export function initUpdater(config?: UpdateConfig): void {
  if (initialized) return

  const provider = config?.provider
  if (provider !== 'generic' && provider !== 'github') {
    log.error(`不支持的 provider "${String(provider)}"`)
    return
  }

  if (provider === 'generic' && !config?.url) {
    log.warn('未配置 update.url，跳过自动更新')
    return
  }
  if (provider === 'github' && (!config?.owner || !config?.repo)) {
    log.warn('未配置 update.owner 或 update.repo，跳过自动更新')
    return
  }

  // 开发模式不联网：electron-updater 在未打包时本身也不工作
  if (!app.isPackaged) {
    log.debug('开发模式不检查更新')
    return
  }

  initialized = true
  autoDownload = config?.autoDownload !== false
  feed = {
    provider,
    url: config?.url ?? '',
    owner: config?.owner ?? '',
    repo: config?.repo ?? '',
    downloadUrl: config?.downloadUrl ?? '',
  }

  // 下载时机自己控：要先过「跳过版本」和平台判断，不能让 electron-updater 发现就下
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.logger = createUpdaterLogger()

  if (provider === 'generic') {
    autoUpdater.setFeedURL({ provider: 'generic', url: feed.url })
  } else {
    autoUpdater.setFeedURL({ provider: 'github', owner: feed.owner, repo: feed.repo })
  }

  autoUpdater.on('checking-for-update', () => {
    phase = 'check'
    notify({ state: 'checking' })
  })

  autoUpdater.on('update-available', (info: { version: string }) => {
    handleAvailable(info.version)
  })

  autoUpdater.on('update-not-available', () => {
    log.debug('没有新版本')
    notify({ state: 'not-available' })
  })

  autoUpdater.on('download-progress', (progress: { percent: number; transferred: number; total: number }) => {
    notify({
      state: 'downloading',
      version: downloadingVersion,
      percent: Math.round(progress.percent),
      transferred: progress.transferred,
      total: progress.total,
    })
  })

  autoUpdater.on('update-downloaded', (info: { version: string }) => {
    handleDownloaded(info.version)
  })

  autoUpdater.on('error', (err: unknown) => {
    handleError(err)
  })

  if (config?.autoCheck !== false) {
    const timer = setTimeout(() => {
      void check()
    }, AUTO_CHECK_DELAY)
    timer.unref?.()
  }
}

export interface UpdaterApi {
  readonly status: UpdaterStatus
  /** 立即检查更新，返回检查后的状态。检查中重复调用共用同一次请求 */
  check(): Promise<UpdaterStatus>
  /** 手动下载，autoDownload 为 false 时用。下载中重复调用忽略 */
  download(): Promise<void>
  /** 退出并静默安装，Windows 上装完自动重启。状态不是 downloaded 时返回 false */
  install(): boolean
  /** 跳过指定版本，省略参数取当前可用版本。写入 settings 的 updater.skippedVersion */
  skip(version?: string): boolean
  /** 订阅状态变化，返回取消函数 */
  onStatus(listener: UpdaterListener): () => void
}

export const updater: UpdaterApi = {
  get status(): UpdaterStatus {
    return status
  },
  check,
  download,
  install,
  skip,
  onStatus(listener: UpdaterListener): () => void {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
}
