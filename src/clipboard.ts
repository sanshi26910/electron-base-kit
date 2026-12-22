import { clipboard as electronClipboard, ClipboardItem, nativeImage } from 'electron'
import { logger } from './logger'

const log = logger.child('clipboard')

let enabled = false

/** 由 bootstrap 调用。重复调用无副作用。 */
export function initClipboard(): void {
  enabled = true
}

function warnDisabled(): void {
  log.warn('剪贴板能力未启用，features.clipboard 为 false')
}

export interface ClipboardApi {
  /** 写入纯文本，成功返回 true */
  writeText(text: string): Promise<boolean>
  /** 读取纯文本，没有返回空字符串 */
  readText(): Promise<string>
  /** 写图片，接受 PNG dataURL 或本地文件绝对路径 */
  writeImage(source: string): Promise<boolean>
  /** 读图片，返回 PNG dataURL，没有图片返回空字符串 */
  readImage(): Promise<string>
  /** 清空剪贴板 */
  clear(): void
}

export const clipboard: ClipboardApi = {
  async writeText(text: string): Promise<boolean> {
    if (!enabled) {
      warnDisabled()
      return false
    }
    if (typeof text !== 'string') {
      log.warn('写入剪贴板的文本必须是字符串')
      return false
    }

    try {
      await electronClipboard.writeText(text)
    } catch (err) {
      log.error('写入剪贴板失败', err)
      return false
    }

    log.debug('写入文本', { length: text.length })
    return true
  },

  async readText(): Promise<string> {
    if (!enabled) {
      warnDisabled()
      return ''
    }

    try {
      const text = await electronClipboard.readText()
      log.debug('读取文本', { length: text.length })
      return text
    } catch (err) {
      log.error('读取剪贴板失败', err)
      return ''
    }
  },

  async writeImage(source: string): Promise<boolean> {
    if (!enabled) {
      warnDisabled()
      return false
    }
    if (typeof source !== 'string' || source.trim() === '') {
      log.warn('写入剪贴板的图片路径不能为空')
      return false
    }

    try {
      const image = source.startsWith('data:image/')
        ? nativeImage.createFromDataURL(source)
        : nativeImage.createFromPath(source)

      if (image.isEmpty()) {
        log.error('图片数据无效或文件不存在', { source: source.slice(0, 80) })
        return false
      }

      const png = image.toPNG()
      const item = new ClipboardItem({
        'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }),
      })
      await electronClipboard.write([item])
      log.debug('写入图片', { length: png.length })
      return true
    } catch (err) {
      log.error('写入剪贴板失败', err)
      return false
    }
  },

  async readImage(): Promise<string> {
    if (!enabled) {
      warnDisabled()
      return ''
    }

    try {
      const items = await electronClipboard.read()
      for (const item of items) {
        const type = item.types.includes('image/png')
          ? 'image/png'
          : item.types.find((value) => value.startsWith('image/'))
        if (!type) continue

        const payload = await item.getType(type)
        if (typeof payload === 'string') continue

        const buffer = Buffer.from(await (payload as Blob).arrayBuffer())
        const image = nativeImage.createFromBuffer(buffer)
        if (image.isEmpty()) continue

        const dataUrl = image.toDataURL()
        log.debug('读取图片', { length: dataUrl.length })
        return dataUrl
      }

      log.debug('读取图片', { length: 0 })
      return ''
    } catch (err) {
      log.error('读取剪贴板失败', err)
      return ''
    }
  },

  clear(): void {
    if (!enabled) {
      warnDisabled()
      return
    }

    try {
      electronClipboard.clear()
      log.debug('清空剪贴板')
    } catch (err) {
      log.error('清空剪贴板失败', err)
    }
  },
}
