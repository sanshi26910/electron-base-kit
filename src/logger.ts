import { app } from 'electron'
import { appendFileSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { LogConfig, LogLevel } from '../types'

const LEVELS: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 }

/** 只认自己命名的文件，目录里别的东西不碰 */
const FILE_PATTERN = /^\d{4}-\d{2}-\d{2}\.log$/

const DAY = 24 * 60 * 60 * 1000

let dir = ''
let level: LogLevel = 'info'
let consoleOn = true
let initialized = false

function pad(value: number, width = 2): string {
  return String(value).padStart(width, '0')
}

/** 本地日期，不是 UTC */
function dateStamp(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function timeStamp(date: Date): string {
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  return `${dateStamp(date)} ${time}.${pad(date.getMilliseconds(), 3)}`
}

function currentFile(): string {
  return dir ? join(dir, `${dateStamp(new Date())}.log`) : ''
}

/** 附加参数转文本。Error 展开成 name: message 加堆栈，其余 JSON 序列化，失败降级 String */
function formatExtra(args: unknown[]): string {
  if (args.length === 0) return ''

  const parts = args.map((arg) => {
    if (arg instanceof Error) {
      const head = `${arg.name}: ${arg.message}`
      const lines = (arg.stack ?? '')
        .split('\n')
        .slice(1)
        .filter((line) => line.trim() !== '')
        .map((line) => `    ${line.trim()}`)

      return lines.length > 0 ? [head, ...lines].join('\n') : head
    }

    if (typeof arg === 'string') return arg

    try {
      return JSON.stringify(arg) ?? String(arg)
    } catch {
      // 循环引用、BigInt 之类，不能让日志本身抛错
      return String(arg)
    }
  })

  return ` ${parts.join(' ')}`
}

function formatLine(at: LogLevel, tag: string, message: string, args: unknown[]): string {
  const tagPart = tag ? ` [${tag}]` : ''
  return `${timeStamp(new Date())} ${at.toUpperCase().padEnd(5)}${tagPart} ${message}${formatExtra(args)}\n`
}

/** 启动时删掉超过 maxDays 天的日志 */
function cleanOldFiles(maxDays: number): void {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return
  }

  const cutoff = Date.now() - maxDays * DAY

  for (const name of names) {
    if (!FILE_PATTERN.test(name)) continue

    const full = join(dir, name)
    try {
      if (statSync(full).mtimeMs < cutoff) unlinkSync(full)
    } catch {
      // 单个文件删不掉不影响其他
    }
  }
}

function emit(at: LogLevel, tag: string, message: string, args: unknown[]): void {
  if (LEVELS[at] < LEVELS[level]) return

  const line = formatLine(at, tag, message, args)

  if (!initialized) {
    // 漏了 bootstrap 也要能看出来，但不能让业务崩
    console[at](`[logger not initialized] ${line.trimEnd()}`)
    return
  }

  try {
    // 同步追加：崩溃前最后几条一定在文件里
    appendFileSync(currentFile(), line)
  } catch (err) {
    console.error('[electron-base-kit] 写日志失败：', err)
  }

  // warn / error 无论配置都打终端，打包后也能在系统日志里看到
  if (at === 'warn' || at === 'error' || consoleOn) {
    console[at](line.trimEnd())
  }
}

/** 由 bootstrap 调用。重复调用无副作用。 */
export function initLogger(config?: LogConfig): void {
  if (initialized) return

  const packaged = app.isPackaged === true

  level = config?.level ?? (packaged ? 'info' : 'debug')
  consoleOn = config?.console ?? !packaged

  dir = join(app.getPath('userData'), 'logs')
  initialized = true

  try {
    mkdirSync(dir, { recursive: true })
  } catch (err) {
    // 建不了目录不该让应用起不来，写的时候还会再兜一次
    console.error('[electron-base-kit] 创建日志目录失败：', err)
    return
  }

  cleanOldFiles(config?.maxDays ?? 7)
}

export interface LoggerApi {
  debug(message: string, ...args: unknown[]): void
  info(message: string, ...args: unknown[]): void
  warn(message: string, ...args: unknown[]): void
  error(message: string, ...args: unknown[]): void
  /** 加一个来源标签，文件、级别、配置共用同一份 */
  child(tag: string): LoggerApi
  /** 把所有日志按时间顺序拼成一个文本文件 */
  exportTo(target: string): Promise<void>
  readonly dir: string
  readonly file: string
  readonly level: LogLevel
}

function createLogger(tag: string): LoggerApi {
  return {
    debug: (message, ...args) => emit('debug', tag, message, args),
    info: (message, ...args) => emit('info', tag, message, args),
    warn: (message, ...args) => emit('warn', tag, message, args),
    error: (message, ...args) => emit('error', tag, message, args),

    child(next: string): LoggerApi {
      return createLogger(tag ? `${tag}:${next}` : next)
    },

    async exportTo(target: string): Promise<void> {
      if (!initialized) {
        throw new Error('logger 未初始化：请先在 app.whenReady() 中调用 bootstrap(config)')
      }

      let names: string[] = []
      try {
        names = readdirSync(dir).filter((name) => FILE_PATTERN.test(name)).sort()
      } catch {
        names = []
      }

      const chunks: string[] = []
      for (const name of names) {
        try {
          chunks.push(readFileSync(join(dir, name), 'utf8'))
        } catch {
          // 读不出的文件跳过，不中断导出
        }
      }

      await writeFile(target, chunks.join(''), 'utf8')
    },

    get dir(): string {
      return dir
    },

    get file(): string {
      return currentFile()
    },

    get level(): LogLevel {
      return level
    },
  }
}

export const logger: LoggerApi = createLogger('')
