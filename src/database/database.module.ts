import { Global, Logger, Module, type OnApplicationShutdown } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import type { EnvConfig } from '../config/env.config'

function createPool(config: ConfigService<EnvConfig, true>): Pool {
  const logger = new Logger(DatabaseModule.name)
  const timeoutMs = config.get('DATABASE_TIMEOUT_MS', { infer: true })
  const pool = new Pool({
    connectionString: config.get('DATABASE_URL', { infer: true }),
    connectionTimeoutMillis: timeoutMs,
    statement_timeout: timeoutMs,
    idle_in_transaction_session_timeout: timeoutMs,
    keepAlive: true,
  })

  pool.on('error', () => undefined)
  pool.on('connect', (client) => {
    client.on('error', (error) => logger.error(`Database connection failed: ${error.message}`))
  })

  return pool
}

@Global()
@Module({
  providers: [
    { provide: Pool, useFactory: createPool, inject: [ConfigService] },
    { provide: NodePgDatabase, useFactory: (pool: Pool) => drizzle(pool), inject: [Pool] },
  ],
  exports: [NodePgDatabase],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(private readonly pool: Pool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end()
  }
}
