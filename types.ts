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
}

export interface LicenseConfig {
  /** 验签公钥，签发私钥不在此处 */
  publicKey: string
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
  window?: WindowConfig
}
