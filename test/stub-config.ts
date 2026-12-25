import type { ConfigService } from '@nestjs/config'
import type { EnvConfig } from '../src/config/env.config'

export function stubConfig(values: Partial<EnvConfig>): ConfigService<EnvConfig, true> {
  return { get: (name: keyof EnvConfig) => values[name] } as unknown as ConfigService<
    EnvConfig,
    true
  >
}
