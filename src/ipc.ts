import { ipcMain } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { logger } from './logger'
import { getWindow } from './window'

const log = logger.child('ipc')

export interface IpcResult<T> {
  ok: boolean
  data?: T
  error?: {
    message: string
    code?: string
  }
}

export type IpcHandler<Req = unknown, Res = unknown> = (
  payload: Req,
  event: IpcMainInvokeEvent,
) => Res | Promise<Res>

/** 域:动作。域小写可带连字符，动作允许驼峰 */
const CHANNEL = /^[a-z][a-z0-9-]*:[a-zA-Z][a-zA-Z0-9-]*$/

const registered = new Set<string>()

/** 把抛出的东西归一成信封里的 error */
function describe(err: unknown): { message: string; code?: string } {
  if (err instanceof Error) {
    const code = (err as Error & { code?: unknown }).code
    return { message: err.message, code: typeof code === 'string' ? code : undefined }
  }

  return { message: String(err) }
}

export interface IpcApi {
  /** 注册 invoke 通道。通道名不合规或重复注册时抛错 */
  handle<Req = unknown, Res = unknown>(channel: string, handler: IpcHandler<Req, Res>): void
  /** 注销单个通道 */
  remove(channel: string): void
  /** 向窗口推送。窗口不存在时返回 false，不抛错 */
  send(channel: string, payload?: unknown, windowId?: string): boolean
}

export const ipc: IpcApi = {
  handle<Req, Res>(channel: string, handler: IpcHandler<Req, Res>): void {
    if (!CHANNEL.test(channel)) {
      throw new Error(`ipc: 通道名不合规 "${channel}"，应为 域:动作，例如 order:list`)
    }

    if (registered.has(channel)) {
      throw new Error(`ipc: 通道 "${channel}" 已注册，同一个通道只能有一个 handler`)
    }

    registered.add(channel)

    ipcMain.handle(channel, async (event, payload: Req) => {
      const start = Date.now()
      // 无参数通道不要传 undefined，否则日志末尾多一个 "undefined"
      const extra = payload === undefined ? [] : [payload]

      try {
        const data = await handler(payload, event)
        log.debug(`${channel} ${Date.now() - start}ms`, ...extra)
        return { ok: true, data } as IpcResult<Res>
      } catch (err) {
        // payload 一起记：没有参数的失败日志定位不到具体是哪个调用
        log.error(`${channel} 失败 ${Date.now() - start}ms`, ...extra, err)
        return { ok: false, error: describe(err) } as IpcResult<Res>
      }
    })
  },

  remove(channel: string): void {
    if (!registered.delete(channel)) return
    ipcMain.removeHandler(channel)
  },

  send(channel: string, payload?: unknown, windowId = 'main'): boolean {
    if (!channel) throw new Error('ipc: 推送通道名不能为空')

    const win = getWindow(windowId)
    if (!win) {
      log.debug(`推送时窗口不存在 ${channel}`, { windowId })
      return false
    }

    win.webContents.send(channel, payload)
    return true
  },
}
