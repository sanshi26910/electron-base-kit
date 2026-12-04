export type {
  AppConfig,
  FeatureFlags,
  LicenseConfig,
  LogConfig,
  LogLevel,
  SecurityConfig,
  UpdateConfig,
  UpdateProvider,
  WindowConfig,
} from './types'

export type { DeepLinkApi } from './src/deeplink'
export type { LoggerApi } from './src/logger'
export type { SettingsApi } from './src/settings'
export type { SingleInstanceOptions } from './src/single-instance'
export type { CreateWindowOptions } from './src/window'

export { bootstrap } from './src/bootstrap'
export { deepLink } from './src/deeplink'
export { logger } from './src/logger'
export { settings } from './src/settings'
export { acquireSingleInstance } from './src/single-instance'
export { createWindow, focusWindow, getWindow } from './src/window'
