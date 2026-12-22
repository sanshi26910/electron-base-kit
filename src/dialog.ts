import { BrowserWindow, dialog as electronDialog } from 'electron'
import type { FileFilter, OpenDialogOptions, SaveDialogOptions } from 'electron'
import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { logger } from './logger'
import { settings } from './settings'

const log = logger.child('dialog')
const LAST_DIR_KEY = 'dialog.lastDir'

let enabled = false

/** 由 bootstrap 调用。重复调用无副作用。 */
export function initDialog(): void {
  enabled = true
}

export interface DialogFilter {
  name: string
  /** 扩展名不带点，例如 ['png', 'jpg'] */
  extensions: string[]
}

export interface DialogOptions {
  title?: string
  /** 初始路径，不填用上次记住的目录 */
  defaultPath?: string
  filters?: DialogFilter[]
  buttonLabel?: string
  /** 是否记住本次目录，默认 true */
  remember?: boolean
}

interface CommonOptions {
  title?: string
  defaultPath?: string
  filters?: FileFilter[]
  buttonLabel?: string
}

function warnDisabled(): void {
  log.warn('对话框能力未启用，features.dialog 为 false')
}

function baseOptions(options: DialogOptions): CommonOptions {
  const result: CommonOptions = {}
  if (options.title !== undefined) result.title = options.title
  if (options.buttonLabel !== undefined) result.buttonLabel = options.buttonLabel
  if (options.filters !== undefined) result.filters = options.filters

  let defaultPath = options.defaultPath
  if (defaultPath === undefined && options.remember !== false) {
    try {
      const last = settings.get<string>(LAST_DIR_KEY, '')
      if (last && existsSync(last)) defaultPath = last
    } catch {
      // settings 没初始化时忽略，不影响对话框本身
    }
  }
  if (defaultPath !== undefined) result.defaultPath = defaultPath

  return result
}

function rememberPath(options: DialogOptions, selected: string): void {
  if (options.remember === false) return
  try {
    settings.set(LAST_DIR_KEY, dirname(selected))
  } catch (err) {
    log.warn('记住目录失败', err)
  }
}

export interface DialogApi {
  /** 选一个已有文件，取消返回 null */
  openFile(options?: DialogOptions): Promise<string | null>
  /** 选多个已有文件，取消返回 [] */
  openFiles(options?: DialogOptions): Promise<string[]>
  /** 选一个目录，取消返回 null */
  selectDirectory(options?: DialogOptions): Promise<string | null>
  /** 选保存路径，不写文件，取消返回 null */
  save(options?: DialogOptions): Promise<string | null>
}

export const dialog: DialogApi = {
  async openFile(options: DialogOptions = {}): Promise<string | null> {
    if (!enabled) {
      warnDisabled()
      return null
    }

    try {
      const electronOptions: OpenDialogOptions = {
        ...baseOptions(options),
        properties: ['openFile'],
      }
      const win = BrowserWindow.getFocusedWindow()
      const result = win
        ? await electronDialog.showOpenDialog(win, electronOptions)
        : await electronDialog.showOpenDialog(electronOptions)

      if (result.canceled || result.filePaths.length === 0) {
        log.debug('取消选择', { kind: 'openFile' })
        return null
      }

      const selected = result.filePaths[0]
      rememberPath(options, selected)
      log.debug('打开文件', { result: selected })
      return selected
    } catch (err) {
      log.error('打开对话框失败', err)
      return null
    }
  },

  async openFiles(options: DialogOptions = {}): Promise<string[]> {
    if (!enabled) {
      warnDisabled()
      return []
    }

    try {
      const electronOptions: OpenDialogOptions = {
        ...baseOptions(options),
        properties: ['openFile', 'multiSelections'],
      }
      const win = BrowserWindow.getFocusedWindow()
      const result = win
        ? await electronDialog.showOpenDialog(win, electronOptions)
        : await electronDialog.showOpenDialog(electronOptions)

      if (result.canceled || result.filePaths.length === 0) {
        log.debug('取消选择', { kind: 'openFiles' })
        return []
      }

      const selected = result.filePaths
      rememberPath(options, selected[0])
      log.debug('打开文件', { count: selected.length })
      return selected
    } catch (err) {
      log.error('打开对话框失败', err)
      return []
    }
  },

  async selectDirectory(options: DialogOptions = {}): Promise<string | null> {
    if (!enabled) {
      warnDisabled()
      return null
    }

    try {
      const electronOptions: OpenDialogOptions = {
        ...baseOptions(options),
        properties: ['openDirectory', 'createDirectory'],
      }
      const win = BrowserWindow.getFocusedWindow()
      const result = win
        ? await electronDialog.showOpenDialog(win, electronOptions)
        : await electronDialog.showOpenDialog(electronOptions)

      if (result.canceled || result.filePaths.length === 0) {
        log.debug('取消选择', { kind: 'selectDirectory' })
        return null
      }

      const selected = result.filePaths[0]
      rememberPath(options, selected)
      log.debug('选择目录', { result: selected })
      return selected
    } catch (err) {
      log.error('打开对话框失败', err)
      return null
    }
  },

  async save(options: DialogOptions = {}): Promise<string | null> {
    if (!enabled) {
      warnDisabled()
      return null
    }

    try {
      const electronOptions: SaveDialogOptions = { ...baseOptions(options) }
      const win = BrowserWindow.getFocusedWindow()
      const result = win
        ? await electronDialog.showSaveDialog(win, electronOptions)
        : await electronDialog.showSaveDialog(electronOptions)

      if (result.canceled || !result.filePath) {
        log.debug('取消选择', { kind: 'save' })
        return null
      }

      rememberPath(options, result.filePath)
      log.debug('保存路径', { result: result.filePath })
      return result.filePath
    } catch (err) {
      log.error('打开对话框失败', err)
      return null
    }
  },
}
