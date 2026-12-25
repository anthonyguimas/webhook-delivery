import { Logger, Module, type OnApplicationShutdown } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Redis } from 'ioredis'
import type { EnvConfig } from '../../config/env.config'
import { describeError } from '../../database/describe-error'
import { HealthController } from './health.controller'
import { HealthService } from './health.service'

function createRedisClient(config: ConfigService<EnvConfig, true>): Redis {
  const logger = new Logger(HealthModule.name)
  const client = new Redis(config.get('REDIS_URL', { infer: true }), { enableOfflineQueue: false })

  client.on('error', (error) => logger.warn(`Redis unavailable: ${describeError(error)}`))

  return client
}

@Module({
  controllers: [HealthController],
  providers: [
    HealthService,
    { provide: Redis, useFactory: createRedisClient, inject: [ConfigService] },
  ],
})
export class HealthModule implements OnApplicationShutdown {
  constructor(private readonly redis: Redis) {}

  onApplicationShutdown(): void {
    this.redis.disconnect()
  }
}
