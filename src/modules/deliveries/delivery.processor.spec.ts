import { Logger } from '@nestjs/common'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { stubConfig } from '../../../test/stub-config'
import { createDeliveries, testEvent } from '../../../test/test-data'
import { clearTables, createTestPool } from '../../../test/test-database'
import { deliveries, deliveryAttempts } from '../../database/schema'
import { DeliveriesRepository } from './deliveries.repository'
import { DeliveryProcessor } from './delivery.processor'
import type { DeliverySender } from './delivery.sender'
import { RetryPolicyService } from './retry-policy.service'

describe('DeliveryProcessor', () => {
  const pool = createTestPool()
  const database = drizzle(pool)
  const repository = new DeliveriesRepository(database)
  const send = jest.fn()
  const processor = new DeliveryProcessor(
    repository,
    { send } as unknown as DeliverySender,
    new RetryPolicyService(stubConfig({ RETRY_DELAYS_MS: [60000, 120000], RETRY_JITTER_RATIO: 0 })),
  )

  async function createDelivery(
    overrides: Partial<typeof deliveries.$inferInsert> = {},
  ): Promise<string> {
    const [deliveryId = ''] = await createDeliveries(database, 1, {
      status: 'processing',
      lockedUntil: new Date(Date.now() + 60000),
      ...overrides,
    })

    return deliveryId
  }

  async function findDelivery(id: string) {
    const [delivery] = await database.select().from(deliveries).where(eq(deliveries.id, id))

    return delivery
  }

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation()
    send.mockReset()
    await clearTables(pool)
  })

  afterAll(() => pool.end())

  it.each([
    [200, 'succeeded'],
    [302, 'failed'],
    [404, 'failed'],
    [503, 'pending'],
  ])('records a %i response and leaves the delivery %s', async (statusCode, status) => {
    const deliveryId = await createDelivery()

    send.mockResolvedValue({ statusCode, error: null, durationMs: 12 })
    await processor.process({ data: { deliveryId } })

    expect(send).toHaveBeenCalledWith(expect.objectContaining({ event: testEvent }))
    expect(await database.select().from(deliveryAttempts)).toEqual([
      expect.objectContaining({ deliveryId, attemptNumber: 1, statusCode, durationMs: 12 }),
    ])
    expect(await findDelivery(deliveryId)).toMatchObject({
      status,
      attemptCount: 1,
      lockedUntil: null,
    })
  })

  it('schedules the next attempt after the configured delay', async () => {
    const deliveryId = await createDelivery()

    send.mockResolvedValue({ statusCode: null, error: 'ECONNREFUSED', durationMs: 1 })
    await processor.process({ data: { deliveryId } })

    const delivery = await findDelivery(deliveryId)
    const waitMs = (delivery?.nextAttemptAt.getTime() ?? 0) - Date.now()

    expect(waitMs).toBeGreaterThan(55000)
    expect(waitMs).toBeLessThanOrEqual(60000)
  })

  it('delivers on the third attempt after two failures', async () => {
    const deliveryId = await createDelivery()

    for (const statusCode of [503, 503, 200]) {
      send.mockResolvedValueOnce({ statusCode, error: null, durationMs: 1 })
      await processor.process({ data: { deliveryId } })
      await database.update(deliveries).set({ nextAttemptAt: new Date(0) })
      await repository.claimDue(1, 60000)
    }

    const attempts = await database.select().from(deliveryAttempts)

    expect(await findDelivery(deliveryId)).toMatchObject({ status: 'succeeded', attemptCount: 3 })
    expect(attempts.map(({ attemptNumber }) => attemptNumber).sort()).toEqual([1, 2, 3])
  })

  it('fails after the last configured attempt', async () => {
    const deliveryId = await createDelivery({ attemptCount: 2 })

    send.mockResolvedValue({ statusCode: 503, error: null, durationMs: 1 })
    await processor.process({ data: { deliveryId } })

    expect(await findDelivery(deliveryId)).toMatchObject({ status: 'failed', attemptCount: 3 })
  })

  it.each([
    ['not claimed', { status: 'pending' as const }],
    ['claimed with an expired lock', { lockedUntil: new Date(0) }],
  ])('does not send a delivery that is %s', async (_description, overrides) => {
    const deliveryId = await createDelivery(overrides)

    await processor.process({ data: { deliveryId } })

    expect(send).not.toHaveBeenCalled()
  })

  it('keeps the first outcome when a slow worker reports after losing its lock', async () => {
    const deliveryId = await createDelivery()

    send.mockImplementationOnce(async () => {
      send.mockResolvedValueOnce({ statusCode: 200, error: null, durationMs: 1 })
      await processor.process({ data: { deliveryId } })

      return { statusCode: 503, error: null, durationMs: 9000 }
    })
    await processor.process({ data: { deliveryId } })

    expect(await findDelivery(deliveryId)).toMatchObject({ status: 'succeeded', attemptCount: 1 })
    expect(await database.$count(deliveryAttempts)).toBe(2)
  })
})
