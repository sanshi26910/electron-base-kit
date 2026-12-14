import { app } from 'electron'
import type { CrashConfig } from '../types'
import { logger } from './logger'

const log = logger.child('crash')

export interface CrashReport {
  /** 事件来源 */
  source: 'uncaughtException' | 'unhandledRejection' | 'renderer' | 'child' | 'preload'
  /** 具体原因，取自 Electron 的 reason，主进程事件里是自己填的 */
  reason: string
  /** 渲染进程崩溃时是页面地址 */
  url?: string
  /** 子进程类型：GPU / Utility / Zygote 等 */
  processType?: string
  /** Utility 进程的具体名字，如 Network Service、Audio Service */
  processName?: string
  exitCode?: number
  error?: Error
  /** 时间戳，毫秒 */
  at: number
}

export type CrashListener = (report: CrashReport) => void

const listeners = new Set<CrashListener>()

let initialized = false
/** 正在处理崩溃。回调里抛错会再次进入同一个处理函数，靠它挡住 */
let handling = false
let exitOnUncaught = true
/** 第一个窗口建出来就算启动完成。之前的失败说明应用没装配完 */
let startupDone = false

function notify(report: CrashReport): void {
  for (const listener of listeners) {
    // 回调抛错不能往外冒，否则会再触发一次 uncaughtException
    try {
      const result = listener(report) as unknown
      // async 回调抛错变成 rejected promise，不接住会再触发 unhandledRejection
      if (result && typeof (result as Promise<unknown>).catch === 'function') {
        ;(result as Promise<unknown>).catch((err) => log.error('onCrash 回调抛错', err))
      }
    } catch (err) {
      log.error('onCrash 回调抛错', err)
    }
  }
}

function currentUrl(contents: Electron.WebContents): string | undefined {
  try {
    return contents.getURL() || undefined
  } catch {
    // 已经销毁的 webContents 拿不到地址
    return undefined
  }
}

/** 由 bootstrap 调用。重复调用无副作用。 */
export function initCrash(config?: CrashConfig): void {
  if (initialized) return
  initialized = true

  exitOnUncaught = config?.exitOnUncaught ?? app.isPackaged === true

  process.on('uncaughtException', (error) => {
    // 重入：处理过程中又崩了。不再写日志、不再调回调，只负责收尾
    if (handling) {
      if (exitOnUncaught) app.exit(1)
      return
    }

    handling = true
    try {
      log.error('未捕获异常', error)
      notify({ source: 'uncaughtException', reason: 'uncaughtException', error, at: Date.now() })
    } finally {
      handling = false
    }

    // 未捕获异常后进程状态不可信，继续跑可能写坏数据
    if (exitOnUncaught) app.exit(1)
  })

  // 未处理的 rejection 大多不致命，只记不退出。
  // 但启动期例外：应用还没装配完，窗口都不会出现，留一个僵尸进程没有意义
  process.on('unhandledRejection', (reason) => {
    if (handling) {
      if (!startupDone && exitOnUncaught) app.exit(1)
      return
    }

    handling = true
    try {
      const error = reason instanceof Error ? reason : undefined
      log.error('未处理的 Promise 拒绝', reason)
      notify({ source: 'unhandledRejection', reason: 'unhandledRejection', error, at: Date.now() })
    } finally {
      handling = false
    }

    if (!startupDone && exitOnUncaught) app.exit(1)
  })

  app.once('browser-window-created', () => {
    startupDone = true
  })

  app.on('render-process-gone', (_event, contents, details) => {
    // 正常关窗口也会触发，不算崩溃
    if (details.reason === 'clean-exit') {
      log.debug('渲染进程正常退出', { exitCode: details.exitCode })
      return
    }

    const url = currentUrl(contents)
    log.error('渲染进程消失', { reason: details.reason, exitCode: details.exitCode, url })

    notify({
      source: 'renderer',
      reason: details.reason,
      exitCode: details.exitCode,
      url,
      at: Date.now(),
    })
  })

  // GPU 崩溃 Chromium 会自己拉起，业务没有可执行的动作，只留日志
  app.on('child-process-gone', (_event, details) => {
    const payload = {
      type: details.type,
      name: details.name,
      reason: details.reason,
      exitCode: details.exitCode,
    }

    if (details.reason === 'clean-exit') log.debug('子进程正常退出', payload)
    else log.warn('子进程消失', payload)
  })

  app.on('web-contents-created', (_event, contents) => {
    contents.on('preload-error', (_e, preloadPath, error) => {
      log.error('preload 脚本报错', { preloadPath }, error)
      notify({ source: 'preload', reason: 'preload-error', error, at: Date.now() })
    })
  })
}

export interface CrashApi {
  /** 订阅崩溃报告，返回取消函数。不订阅也会写日志 */
  onCrash(listener: CrashListener): () => void
}

export const crash: CrashApi = {
  onCrash(listener: CrashListener): () => void {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
}
