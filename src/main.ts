import { ConfigService } from '@nestjs/config'
import { NestFactory } from '@nestjs/core'
import { ApiModule } from './api.module'
import type { EnvConfig } from './config/env.config'

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(ApiModule, { rawBody: true })
  const config = app.get<ConfigService<EnvConfig, true>>(ConfigService)

  app.enableShutdownHooks()

  await app.listen(config.get('PORT', { infer: true }))
}

void bootstrap()
