import { ConfigService } from '@nestjs/config'
import type { EnvConfig } from './config/env.config'
import { createApi } from './create-api'

async function bootstrap(): Promise<void> {
  const app = await createApi()
  const config = app.get<ConfigService<EnvConfig, true>>(ConfigService)

  app.enableShutdownHooks()

  await app.listen(config.get('PORT', { infer: true }))
}

void bootstrap()
