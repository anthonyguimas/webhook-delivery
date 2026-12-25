import { ServiceUnavailableException } from '@nestjs/common'
import type { ConfigService } from '@nestjs/config'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { Redis } from 'ioredis'
import type { EnvConfig } from '../../config/env.config'
import { HealthController } from './health.controller'
import { HealthService } from './health.service'

describe('HealthController', () => {
  const execute = jest.fn()
  const ping = jest.fn()
  const controller = new HealthController(
    new HealthService(
      { execute } as unknown as NodePgDatabase,
      { ping } as unknown as Redis,
      { get: () => 50 } as unknown as ConfigService<EnvConfig, true>,
    ),
  )

  beforeEach(() => {
    execute.mockResolvedValue([])
    ping.mockResolvedValue('PONG')
  })

  it('reports both dependencies as up', async () => {
    expect(await controller.check()).toEqual({ postgres: 'up', redis: 'up' })
  })

  it('stays healthy when only Redis is down', async () => {
    ping.mockRejectedValue(new Error('connection refused'))

    expect(await controller.check()).toEqual({ postgres: 'up', redis: 'down' })
  })

  it('is unavailable when PostgreSQL is down', async () => {
    execute.mockRejectedValue(new Error('connection refused'))

    await expect(controller.check()).rejects.toThrow(ServiceUnavailableException)
  })

  it('is unavailable when PostgreSQL does not answer in time', async () => {
    execute.mockReturnValue(new Promise(() => undefined))

    await expect(controller.check()).rejects.toThrow(ServiceUnavailableException)
  })
})
