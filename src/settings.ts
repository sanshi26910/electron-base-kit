import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { logger } from './logger'

type Dict = Record<string, unknown>
type Listener = (value: unknown) => void

const WRITE_DELAY = 100

/** logger 在 settings 之后初始化，这里的错误在启动早期会带 not initialized 前缀 */
const log = logger.child('settings')

let store: Dict | null = null
let filePath = ''
let dirty = false
let timer: ReturnType<typeof setTimeout> | null = null
const listeners = new Map<string, Set<Listener>>()

function assertInit(): Dict {
  if (store === null) {
    throw new Error('settings 未初始化：请先在 app.whenReady() 中调用 bootstrap(config)')
  }
  return store
}

/** 读盘。文件损坏时改名留档，按空对象启动。 */
function load(): Dict {
  if (!existsSync(filePath)) return {}

  let raw: string
  try {
    raw = readFileSync(filePath, 'utf8')
  } catch (err) {
    log.error('读取 settings 失败', err)
    return {}
  }

  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('根节点不是对象')
    }
    return parsed as Dict
  } catch (err) {
    log.error('settings 内容无效，已改名留档', err)
    try {
      renameSync(filePath, join(dirname(filePath), 'settings.bad.json'))
    } catch (renameErr) {
      log.error('留档失败', renameErr)
    }
    return {}
  }
}

function writeNow(): void {
  if (!dirty || store === null) return

  try {
    const tmp = `${filePath}.tmp`
    writeFileSync(tmp, `${JSON.stringify(store, null, 2)}\n`)
    renameSync(tmp, filePath)
    dirty = false
  } catch (err) {
    // 保留 dirty，下次 flush 重试
    log.error('写入 settings 失败', err)
  }
}

function schedule(): void {
  dirty = true
  if (timer) return

  timer = setTimeout(() => {
    timer = null
    writeNow()
  }, WRITE_DELAY)

  timer.unref?.()
}

function emit(key: string, value: unknown): void {
  const set = listeners.get(key)
  if (!set) return

  for (const fn of [...set]) {
    try {
      fn(value)
    } catch (err) {
      log.error(`onChange(${key}) 回调抛错`, err)
    }
  }
}

/** 由 bootstrap 调用。重复调用无副作用。 */
export function initSettings(): void {
  if (store !== null) return

  filePath = join(app.getPath('userData'), 'settings.json')
  mkdirSync(dirname(filePath), { recursive: true })
  store = load()

  const flushNow = (): void => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    writeNow()
  }

  // before-quit 早于窗口 close，will-quit 晚于 close，两个都挂上才不会漏最后一次写入
  app.on('before-quit', flushNow)
  app.on('will-quit', flushNow)
}

export interface SettingsApi {
  get<T>(key: string, fallback: T): T
  set(key: string, value: unknown): void
  has(key: string): boolean
  remove(key: string): void
  all(): Record<string, unknown>
  onChange(key: string, listener: Listener): () => void
  flush(): Promise<void>
  readonly filePath: string
}

export const settings: SettingsApi = {
  get<T>(key: string, fallback: T): T {
    const data = assertInit()
    return key in data && data[key] !== undefined ? (data[key] as T) : fallback
  },

  set(key: string, value: unknown): void {
    const data = assertInit()

    let serialized: string | undefined
    try {
      serialized = JSON.stringify(value)
    } catch {
      throw new TypeError(`settings.set('${key}') 的值无法序列化为 JSON`)
    }
    if (serialized === undefined) {
      throw new TypeError(`settings.set('${key}') 的值无法序列化为 JSON`)
    }

    const previous = key in data ? JSON.stringify(data[key]) : undefined
    if (previous === serialized) return

    data[key] = value
    schedule()
    emit(key, value)
  },

  has(key: string): boolean {
    const data = assertInit()
    return key in data && data[key] !== undefined
  },

  remove(key: string): void {
    const data = assertInit()
    if (!(key in data)) return

    delete data[key]
    schedule()
    emit(key, undefined)
  },

  all(): Record<string, unknown> {
    return { ...assertInit() }
  },

  onChange(key: string, listener: Listener): () => void {
    assertInit()

    let set = listeners.get(key)
    if (!set) {
      set = new Set()
      listeners.set(key, set)
    }
    set.add(listener)

    return () => {
      const current = listeners.get(key)
      if (!current) return
      current.delete(listener)
      if (current.size === 0) listeners.delete(key)
    }
  },

  async flush(): Promise<void> {
    assertInit()
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    writeNow()
  },

  get filePath(): string {
    assertInit()
    return filePath
  },
}
