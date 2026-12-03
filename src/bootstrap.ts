import type { AppConfig } from '../types'

/**
 * 初始化框架。
 *
 * 骨架阶段只保存配置，各能力后续逐个接入。
 */
export function bootstrap(config: AppConfig): void {
  void config
}
