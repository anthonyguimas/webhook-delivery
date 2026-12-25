import { Logger } from '@nestjs/common'
import { drizzle } from 'drizzle-orm/node-postgres'
import { stubConfig } from '../../../test/stub-config'
import { createDeliveries, testEvent } from '../../../test/test-data'
import { clearTables, createTestPool } from '../../../test/test-database'
import { waitForCalls } from '../../../test/wait-for-calls'
import { deliveries, deliveryAttempts } from '../../database/schema'
import {
  type AttemptResult,
  DeliveriesRepository,
  type DeliveryClaim,
} from './deliveries.repository'
import { DeliveryProcessor } from './delivery.processor'
import type { DeliveryPublisher } from './delivery.publisher'
import type { DeliverySender } from './delivery.sender'
import { RetryPolicyService } from './retry-policy.service'

describe('DeliveryProcessor', () => {
  const pool = createTestPool()
  const database = drizzle(pool)
  const repository = new DeliveriesRepository(database)
  const send = jest.fn()
  const wakeUp = jest.fn()
  const log = jest.spyOn(Logger.prototype, 'log').mockImplementation()
  const processor = new DeliveryProcessor(
    repository,
    { send } as unknown as DeliverySender,
    new RetryPolicyService(stubConfig({ RETRY_DELAYS_MS: [60000, 120000], RETRY_JITTER_RATIO: 0 })),
    { wakeUp } as unknown as DeliveryPublisher,
  )

  async function createDelivery(
    overrides: Partial<typeof deliveries.$inferInsert> = {},
  ): Promise<DeliveryClaim> {
    const [deliveryId = ''] = await createDeliveries(database, 1, {
      status: 'processing',
      lockedUntil: new Date(Date.now() + 60000),
      ...overrides,
    })

    return { deliveryId, attemptCount: overrides.attemptCount ?? 0 }
  }

  async function reclaim(): Promise<DeliveryClaim> {
    await database.update(deliveries).set({ status: 'pending', nextAttemptAt: new Date(0) })

    const [claim] = await repository.claimDue({ limit: 1, endpointLimit: 1, lockMs: 60000 })

    return claim as DeliveryClaim
  }

  async function findDelivery() {
    const [delivery] = await database.select().from(deliveries)

    return delivery
  }

  beforeEach(async () => {
    log.mockClear()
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
    const claim = await createDelivery()

    send.mockResolvedValue({ statusCode, error: null, durationMs: 12 })
    await processor.process({ data: claim })

    expect(send).toHaveBeenCalledWith(expect.objectContaining({ event: testEvent }))
    expect(await database.select().from(deliveryAttempts)).toEqual([
      expect.objectContaining({ attemptNumber: 1, statusCode, durationMs: 12 }),
    ])
    expect(await findDelivery()).toMatchObject({
      status,
      attemptCount: 1,
      lockedUntil: null,
    })
  })

  it('schedules the next attempt after the configured delay', async () => {
    const claim = await createDelivery()

    send.mockResolvedValue({ statusCode: null, error: 'ECONNREFUSED', durationMs: 1 })
    await processor.process({ data: claim })

    const delivery = await findDelivery()
    const waitMs = (delivery?.nextAttemptAt.getTime() ?? 0) - Date.now()

    expect(waitMs).toBeGreaterThan(55000)
    expect(waitMs).toBeLessThanOrEqual(60000)
  })

  it('delivers on the third attempt after two failures', async () => {
    await createDelivery()

    for (const statusCode of [503, 503, 200]) {
      send.mockResolvedValueOnce({ statusCode, error: null, durationMs: 1 })
      await processor.process({ data: await reclaim() })
    }

    const attempts = await database.select().from(deliveryAttempts)

    expect(await findDelivery()).toMatchObject({ status: 'succeeded', attemptCount: 3 })
    expect(attempts.map(({ attemptNumber }) => attemptNumber).sort()).toEqual([1, 2, 3])
  })

  it('fails after the last configured attempt', async () => {
    const claim = await createDelivery({ attemptCount: 2 })

    send.mockResolvedValue({ statusCode: 503, error: null, durationMs: 1 })
    await processor.process({ data: claim })

    expect(await findDelivery()).toMatchObject({ status: 'failed', attemptCount: 3 })
  })

  it.each([
    ['not claimed', { status: 'pending' as const }],
    ['claimed with an expired lock', { lockedUntil: new Date(0) }],
  ])('does not send a delivery that is %s', async (_description, overrides) => {
    const claim = await createDelivery(overrides)

    await processor.process({ data: claim })

    expect(send).not.toHaveBeenCalled()
  })

  it('sends a claimed delivery only once when its job is duplicated', async () => {
    const claim = await createDelivery()

    send.mockImplementationOnce(async () => {
      await processor.process({ data: claim })

      return { statusCode: 200, error: null, durationMs: 1 }
    })
    await processor.process({ data: claim })

    expect(send).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a late failure', 503, 200, 'succeeded'],
    ['a late success', 200, 503, 'succeeded'],
    ['a late permanent failure', 404, 503, 'pending'],
  ])('is not misled by %s', async (_description, lateStatusCode, statusCode, status) => {
    const lateClaim = await createDelivery()
    const lateResponse = Promise.withResolvers<AttemptResult>()

    send.mockReturnValueOnce(lateResponse.promise)

    const lateProcessing = processor.process({ data: lateClaim })

    await waitForCalls(send, 1)
    send.mockResolvedValueOnce({ statusCode, error: null, durationMs: 1 })
    await processor.process({ data: await reclaim() })
    lateResponse.resolve({ statusCode: lateStatusCode, error: null, durationMs: 9000 })
    await lateProcessing

    expect(await findDelivery()).toMatchObject({ status, attemptCount: 2 })
    expect(
      await database.select().from(deliveryAttempts).orderBy(deliveryAttempts.attemptNumber),
    ).toEqual([
      expect.objectContaining({ attemptNumber: 1, statusCode: lateStatusCode }),
      expect.objectContaining({ attemptNumber: 2, statusCode }),
    ])
  })

  it('ignores a failure that arrives after the delivery was restarted', async () => {
    const lateClaim = await createDelivery()
    const lateResponse = Promise.withResolvers<AttemptResult>()
    const currentResponse = Promise.withResolvers<AttemptResult>()

    send.mockReturnValueOnce(lateResponse.promise).mockReturnValueOnce(currentResponse.promise)

    const lateProcessing = processor.process({ data: lateClaim })

    await waitForCalls(send, 1)
    await database.update(deliveries).set({ status: 'failed' })
    await repository.restartFailed(lateClaim.deliveryId)

    const currentProcessing = processor.process({ data: await reclaim() })

    await waitForCalls(send, 2)
    lateResponse.resolve({ statusCode: 404, error: null, durationMs: 9000 })
    await lateProcessing

    expect(await findDelivery()).toMatchObject({ status: 'processing', attemptCount: 1 })
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining('unchanged by a late result'))

    currentResponse.resolve({ statusCode: 200, error: null, durationMs: 1 })
    await currentProcessing

    expect(await findDelivery()).toMatchObject({ status: 'succeeded', attemptCount: 1 })
  })

  it('wakes the publisher up when a slot becomes free', () => {
    processor.onCompleted()

    expect(wakeUp).toHaveBeenCalledTimes(1)
  })

  it('counts an attempt whose result was never recorded', async () => {
    const claim = await createDelivery()

    send.mockRejectedValue(new Error('Worker crashed'))
    await expect(processor.process({ data: claim })).rejects.toThrow('Worker crashed')

    expect(await findDelivery()).toMatchObject({ status: 'processing', attemptCount: 1 })
    expect(await database.select().from(deliveryAttempts)).toEqual([
      expect.objectContaining({ attemptNumber: 1, statusCode: null, durationMs: null }),
    ])
  })
})
