/** 能力开关。未声明的能力视为关闭。 */
export interface FeatureFlags {
  updater?: boolean
  license?: boolean
  tray?: boolean
  notify?: boolean
  shortcut?: boolean
  dialog?: boolean
  clipboard?: boolean
  autolaunch?: boolean
  deeplink?: boolean
}

export type UpdateProvider = 'generic' | 'github'

export interface UpdateConfig {
  provider: UpdateProvider
  /** generic 时必填，产物根地址，例如 https://dl.example.com/myapp */
  url?: string
  /** github 时必填 */
  owner?: string
  /** github 时必填 */
  repo?: string
  /** 启动 10 秒后自动检查一次，默认 true */
  autoCheck?: boolean
  /** 发现新版本自动下载，默认 true。false 时停在 available 等业务调 download() */
  autoDownload?: boolean
  /** manual-download 里的下载页地址。不填时 generic 用 url，github 用 releases/latest */
  downloadUrl?: string
}

export interface LicenseConfig {
  /** 验签公钥（Ed25519，base64 SPKI DER 或 PEM），签发私钥不在此处 */
  publicKey: string
  /** 填了的话授权码的 product 必须一致，不填不校验 */
  product?: string
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface LogConfig {
  /** 默认打包后 info，开发时 debug */
  level?: LogLevel
  /** 保留天数，启动时删掉更早的。默认 7 */
  maxDays?: number
  /** 是否同时打到终端。默认开发时 true，打包后 false */
  console?: boolean
}

export interface SecurityConfig {
  /**
   * 允许渲染进程申请的权限，不在列表里的全拒。默认空。
   *
   * 取值是 Electron 的权限名，常见的有 `media`（摄像头 + 麦克风）、`geolocation`、
   * `notifications`、`clipboard-read`、`display-capture`、`fullscreen`。
   */
  permissions?: string[]
}

export interface CrashConfig {
  /**
   * 主进程未捕获异常后是否 `app.exit(1)`。默认打包后 true，开发时 false。
   *
   * 关掉的话异常只记日志，进程继续跑——适合后台任务崩了不想闪退的产品。
   */
  exitOnUncaught?: boolean
}

export interface WindowConfig {
  width?: number
  height?: number
  minWidth?: number
  minHeight?: number
  /** 记忆位置和尺寸，默认 true */
  remember?: boolean
  /** 窗口跑到屏幕外时拉回来，默认 true */
  ensureVisible?: boolean
}

/** 由业务项目传入，框架不读文件。 */
export interface AppConfig {
  appId: string
  productName: string
  /** deep link 协议名，例如 myapp */
  protocol?: string
  features?: FeatureFlags
  update?: UpdateConfig
  license?: LicenseConfig
  log?: LogConfig
  security?: SecurityConfig
  crash?: CrashConfig
  window?: WindowConfig
}
