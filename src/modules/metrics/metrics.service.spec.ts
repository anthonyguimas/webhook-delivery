import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { stubConfig } from '../../../test/stub-config'
import { createDeliveries } from '../../../test/test-data'
import { clearTables, createTestPool } from '../../../test/test-database'
import { deliveries, deliveryAttempts } from '../../database/schema'
import { MetricsRepository } from './metrics.repository'
import { MetricsService } from './metrics.service'

describe('MetricsService', () => {
  const pool = createTestPool()
  const database = drizzle(pool)
  const service = new MetricsService(
    new MetricsRepository(database),
    stubConfig({ METRICS_WINDOW_MS: 60000 }),
  )

  function secondsAgo(seconds: number): Date {
    return new Date(Date.now() - seconds * 1000)
  }

  async function readSamples(): Promise<Record<string, number>> {
    const lines = (await service.render()).split('\n')
    const samples = lines.filter((line) => line !== '' && !line.startsWith('#'))

    return Object.fromEntries(
      samples.map((sample) => {
        const separator = sample.lastIndexOf(' ')

        return [sample.slice(0, separator), Number(sample.slice(separator + 1))]
      }),
    )
  }

  beforeEach(() => clearTables(pool))
  afterAll(() => pool.end())

  it('reports zeros and leaves percentiles out when there is no data', async () => {
    expect(await readSamples()).toEqual({
      'webhook_deliveries{status="pending"}': 0,
      'webhook_deliveries{status="processing"}': 0,
      'webhook_deliveries{status="failed"}': 0,
      webhook_oldest_due_delivery_age_seconds: 0,
      'webhook_recent_attempts{result="succeeded"}': 0,
      'webhook_recent_attempts{result="rejected"}': 0,
      'webhook_recent_attempts{result="unreachable"}': 0,
      'webhook_recent_attempts{result="unfinished"}': 0,
    })
  })

  it('counts deliveries by status and measures how late the oldest due one is', async () => {
    const [overdue, scheduled, processing, failed] = await createDeliveries(database, 5, {
      status: 'succeeded',
    })
    const changes = [
      { id: overdue, status: 'pending', nextAttemptAt: secondsAgo(30) },
      { id: scheduled, status: 'pending', nextAttemptAt: secondsAgo(-60) },
      { id: processing, status: 'processing' },
      { id: failed, status: 'failed' },
    ] as const

    for (const { id = '', ...change } of changes) {
      await database.update(deliveries).set(change).where(eq(deliveries.id, id))
    }

    const samples = await readSamples()

    expect(samples).toMatchObject({
      'webhook_deliveries{status="pending"}': 2,
      'webhook_deliveries{status="processing"}': 1,
      'webhook_deliveries{status="failed"}': 1,
    })
    expect(samples.webhook_oldest_due_delivery_age_seconds).toBeGreaterThanOrEqual(30)
    expect(samples.webhook_oldest_due_delivery_age_seconds).toBeLessThan(35)
  })

  it('summarizes only the attempts inside the window', async () => {
    const createdAt = secondsAgo(10)
    const [deliveryId = ''] = await createDeliveries(database, 1, { createdAt: secondsAgo(12) })
    const attempts = [
      { statusCode: 200, durationMs: 100 },
      { statusCode: 204, durationMs: 200 },
      { statusCode: 503, durationMs: 300 },
      { error: 'TIMEOUT', durationMs: 10000 },
      {},
      { statusCode: 200, durationMs: 90000, createdAt: secondsAgo(120) },
    ]

    await database.insert(deliveryAttempts).values(
      attempts.map((attempt, index) => ({
        deliveryId,
        attemptNumber: index + 1,
        createdAt,
        ...attempt,
      })),
    )

    const samples = await readSamples()

    expect(samples).toMatchObject({
      'webhook_recent_attempts{result="succeeded"}': 2,
      'webhook_recent_attempts{result="rejected"}': 1,
      'webhook_recent_attempts{result="unreachable"}': 1,
      'webhook_recent_attempts{result="unfinished"}': 1,
      'webhook_recent_attempt_duration_seconds{percentile="50"}': 0.25,
    })
    expect(samples['webhook_recent_attempt_duration_seconds{percentile="99"}']).toBeCloseTo(9.709)
    expect(samples['webhook_recent_first_attempt_delay_seconds{percentile="95"}']).toBeCloseTo(2, 1)
  })

  it('describes every metric before its samples and ends with a line break', async () => {
    const output = await service.render()

    expect(output).toMatch(
      /^# HELP webhook_deliveries .+\n# TYPE webhook_deliveries gauge\nwebhook_deliveries\{status="pending"\} 0\n/,
    )
    expect(output.endsWith('\n')).toBe(true)
    expect(output).not.toContain('\n\n')
  })
})
