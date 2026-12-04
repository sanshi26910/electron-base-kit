import { app } from 'electron'
import { logger } from './logger'
import { focusWindow } from './window'

const log = logger.child('single-instance')

let locked: boolean | null = null

export interface SingleInstanceOptions {
  /** 二次启动时唤起的窗口 id，默认 main。传 false 不自动唤起 */
  windowId?: string | false
}

/**
 * 拿单实例锁。拿不到时本进程会被 quit，返回 false。
 *
 * 重复调用返回第一次的结果。必须在创建任何窗口之前调用。
 */
export function acquireSingleInstance(options: SingleInstanceOptions = {}): boolean {
  if (locked !== null) return locked

  const windowId = options.windowId ?? 'main'

  locked = app.requestSingleInstanceLock()

  if (!locked) {
    log.info('已有实例在运行，本进程退出')
    app.quit()
    return false
  }

  app.on('second-instance', (_event, argv, workingDirectory) => {
    log.info('检测到二次启动', { cwd: workingDirectory })
    log.debug('二次启动参数', { argv: argv.slice(1) })

    if (windowId) focusWindow(windowId)
  })

  return true
}
