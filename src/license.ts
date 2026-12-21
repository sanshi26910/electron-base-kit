import { execFileSync } from 'node:child_process'
import { createHash, createPublicKey, randomUUID, verify as verifySignature } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { LicenseConfig } from '../types'
import { logger } from './logger'
import { settings } from './settings'

const log = logger.child('license')

const TOKEN_KEY = 'license.token'
const FALLBACK_KEY = 'license.fallbackMachineId'

export interface LicenseInfo {
  version: 1
  /** 被授权人，显示用，比如邮箱或公司名 */
  licensee: string
  /** 签发时绑定的产品，配置了 license.product 才校验 */
  product?: string
  /** 绑定的机器码，不填表示不绑机器 */
  machine?: string
  /** 签发时间，秒级 Unix 时间戳 */
  issuedAt: number
  /** 到期时间，秒级 Unix 时间戳；null 表示永久 */
  expiresAt: number | null
  /** 功能开关，业务自己解释 */
  features?: string[]
}

export type LicenseReason = 'not-configured' | 'missing' | 'invalid' | 'machine-mismatch' | 'expired'

export type LicenseStatus =
  | { valid: true; license: LicenseInfo }
  | { valid: false; reason: LicenseReason }

export type LicenseErrorCode =
  | 'LICENSE_NOT_CONFIGURED'
  | 'LICENSE_INVALID_FORMAT'
  | 'LICENSE_BAD_SIGNATURE'
  | 'LICENSE_PRODUCT_MISMATCH'
  | 'LICENSE_MACHINE_MISMATCH'
  | 'LICENSE_EXPIRED'

let initialized = false
let publicKey: KeyObject | null = null
let product = ''
let machineIdCache: string | null = null

function fail(code: LicenseErrorCode, message: string): Error & { code: LicenseErrorCode } {
  const err = new Error(message) as Error & { code: LicenseErrorCode }
  err.code = code
  return err
}

/** 系统自带的机器标识，读不到返回 undefined */
function osMachineId(): string | undefined {
  try {
    if (process.platform === 'darwin') {
      const out = execFileSync('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], {
        encoding: 'utf8',
        timeout: 3000,
      })
      return out.match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/)?.[1]
    }
    if (process.platform === 'win32') {
      const out = execFileSync(
        'reg',
        ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'],
        { encoding: 'utf8', timeout: 3000, windowsHide: true },
      )
      return out.match(/MachineGuid\s+REG_SZ\s+(\S+)/)?.[1]
    }
    if (process.platform === 'linux') {
      return readFileSync('/etc/machine-id', 'utf8').trim() || undefined
    }
  } catch {
    // 命令不存在、无权限、文件不存在都走兜底
  }
  return undefined
}

function machineId(): string {
  if (machineIdCache) return machineIdCache

  const raw = osMachineId()
  if (raw) {
    machineIdCache = createHash('sha256')
      .update(`${process.platform}:${raw}`)
      .digest('hex')
      .slice(0, 32)
    return machineIdCache
  }

  let fallback = settings.get<string>(FALLBACK_KEY, '')
  if (!fallback) {
    fallback = randomUUID()
    settings.set(FALLBACK_KEY, fallback)
  }
  machineIdCache = createHash('sha256').update(`fallback:${fallback}`).digest('hex').slice(0, 32)
  return machineIdCache
}

function parsePublicKey(input: string): KeyObject | null {
  const trimmed = input.trim()
  try {
    if (trimmed.includes('BEGIN')) return createPublicKey(trimmed)
    return createPublicKey({ key: Buffer.from(trimmed, 'base64'), format: 'der', type: 'spki' })
  } catch (err) {
    log.error('公钥无法解析', err)
    return null
  }
}

interface TokenFailure {
  ok: false
  reason: LicenseReason
  code: LicenseErrorCode
  message: string
}

type TokenResult = { ok: true; license: LicenseInfo } | TokenFailure

function decodePayload(raw: string): LicenseInfo | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null

  const p = parsed as Record<string, unknown>
  if (p.version !== 1) return null
  if (typeof p.licensee !== 'string' || p.licensee.trim() === '') return null
  if (typeof p.issuedAt !== 'number' || !Number.isFinite(p.issuedAt)) return null
  if (p.expiresAt !== undefined && p.expiresAt !== null) {
    if (typeof p.expiresAt !== 'number' || !Number.isFinite(p.expiresAt)) return null
  }
  if (p.machine !== undefined && typeof p.machine !== 'string') return null
  if (p.product !== undefined && typeof p.product !== 'string') return null
  if (
    p.features !== undefined &&
    (!Array.isArray(p.features) || p.features.some((item) => typeof item !== 'string'))
  ) {
    return null
  }

  const info: LicenseInfo = {
    version: 1,
    licensee: p.licensee,
    issuedAt: p.issuedAt,
    expiresAt: typeof p.expiresAt === 'number' ? p.expiresAt : null,
  }
  if (typeof p.product === 'string' && p.product !== '') info.product = p.product
  if (typeof p.machine === 'string' && p.machine !== '') info.machine = p.machine
  if (Array.isArray(p.features)) info.features = p.features as string[]
  return info
}

function checkToken(token: string): TokenResult {
  if (!initialized || !publicKey) {
    return {
      ok: false,
      reason: 'not-configured',
      code: 'LICENSE_NOT_CONFIGURED',
      message: '未配置 license.publicKey，授权校验未启用',
    }
  }

  const parts = token.trim().split('.')
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return {
      ok: false,
      reason: 'invalid',
      code: 'LICENSE_INVALID_FORMAT',
      message: '授权码格式不正确',
    }
  }

  const [body, signature] = parts
  let payloadRaw: string
  try {
    payloadRaw = Buffer.from(body, 'base64url').toString('utf8')
  } catch {
    return {
      ok: false,
      reason: 'invalid',
      code: 'LICENSE_INVALID_FORMAT',
      message: '授权码格式不正确',
    }
  }

  const info = decodePayload(payloadRaw)
  if (!info) {
    return {
      ok: false,
      reason: 'invalid',
      code: 'LICENSE_INVALID_FORMAT',
      message: '授权码格式不正确',
    }
  }

  let validSignature = false
  try {
    validSignature = verifySignature(
      null,
      Buffer.from(body, 'utf8'),
      publicKey,
      Buffer.from(signature, 'base64url'),
    )
  } catch {
    validSignature = false
  }
  if (!validSignature) {
    return {
      ok: false,
      reason: 'invalid',
      code: 'LICENSE_BAD_SIGNATURE',
      message: '授权码签名无效',
    }
  }

  if (product && info.product !== product) {
    return {
      ok: false,
      reason: 'invalid',
      code: 'LICENSE_PRODUCT_MISMATCH',
      message: '授权码不是本应用的',
    }
  }

  if (info.machine && info.machine !== machineId()) {
    return {
      ok: false,
      reason: 'machine-mismatch',
      code: 'LICENSE_MACHINE_MISMATCH',
      message: '授权码绑定的不是这台机器',
    }
  }

  if (info.expiresAt !== null && Date.now() / 1000 > info.expiresAt) {
    return {
      ok: false,
      reason: 'expired',
      code: 'LICENSE_EXPIRED',
      message: '授权已过期',
    }
  }

  return { ok: true, license: info }
}

function currentStatus(): LicenseStatus {
  if (!initialized) return { valid: false, reason: 'not-configured' }

  const token = settings.get<string>(TOKEN_KEY, '')
  if (!token) return { valid: false, reason: 'missing' }

  const result = checkToken(token)
  if (!result.ok) return { valid: false, reason: result.reason }
  return { valid: true, license: result.license }
}

/** 由 bootstrap 调用。重复调用无副作用。 */
export function initLicense(config?: LicenseConfig): void {
  if (initialized) return

  const raw = config?.publicKey?.trim() ?? ''
  if (!raw) {
    log.warn('未配置 license.publicKey，授权校验不启用')
    return
  }

  const key = parsePublicKey(raw)
  if (!key) return

  publicKey = key
  product = config?.product?.trim() ?? ''
  initialized = true

  const token = settings.get<string>(TOKEN_KEY, '')
  if (token) {
    const result = checkToken(token)
    if (result.ok) {
      log.info('授权有效', { licensee: result.license.licensee, expiresAt: result.license.expiresAt })
    } else {
      log.warn('本机授权无效', { reason: result.reason })
    }
  }
}

export interface LicenseApi {
  readonly status: LicenseStatus
  readonly machineId: string
  /** 校验并保存授权码，失败抛错，Error 上带 code */
  activate(token: string): LicenseInfo
  /** 清除本机授权 */
  clear(): void
}

export const license: LicenseApi = {
  get status(): LicenseStatus {
    return currentStatus()
  },

  get machineId(): string {
    return machineId()
  },

  activate(token: string): LicenseInfo {
    const result = checkToken(token)
    if (!result.ok) throw fail(result.code, result.message)

    settings.set(TOKEN_KEY, token.trim())
    log.info('授权已激活', { licensee: result.license.licensee })
    return result.license
  },

  clear(): void {
    settings.remove(TOKEN_KEY)
    log.info('已清除授权')
  },
}
