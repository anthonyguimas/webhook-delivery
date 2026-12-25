import { setTimeout as sleep } from 'node:timers/promises'
import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Redis } from 'ioredis'
import type { EnvConfig } from '../../config/env.config'

type DependencyStatus = 'up' | 'down'

export interface HealthResponse {
  postgres: DependencyStatus
  redis: DependencyStatus
}

@Injectable()
export class HealthService {
  constructor(
    private readonly database: NodePgDatabase,
    private readonly redis: Redis,
    private readonly config: ConfigService<EnvConfig, true>,
  ) {}

  async check(): Promise<HealthResponse> {
    const [postgres, redis] = await Promise.all([
      this.getStatus(this.database.execute('select 1')),
      this.getStatus(this.redis.ping()),
    ])

    return { postgres, redis }
  }

  private getStatus(probe: Promise<unknown>): Promise<DependencyStatus> {
    const timeoutMs = this.config.get('HEALTH_TIMEOUT_MS', { infer: true })

    return Promise.race([
      probe.then(
        () => 'up' as const,
        () => 'down' as const,
      ),
      sleep(timeoutMs, 'down' as const, { ref: false }),
    ])
  }
}
