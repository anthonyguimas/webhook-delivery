import { Logger } from '@nestjs/common'
import type { Queue } from 'bullmq'
import { drizzle } from 'drizzle-orm/node-postgres'
import { stubConfig } from '../../../test/stub-config'
import { createDeliveries } from '../../../test/test-data'
import { clearTables, createTestPool } from '../../../test/test-database'
import { deliveries } from '../../database/schema'
import { DeliveriesRepository } from './deliveries.repository'
import { type DeliveryJob, DeliveryPublisher } from './delivery.publisher'

describe('DeliveryPublisher', () => {
  const pool = createTestPool()
  const database = drizzle(pool)
  const config = stubConfig({ QUEUE_CAPACITY: 100, DELIVERY_LOCK_MS: 300000 })
  const getWaitingCount = jest.fn()
  const addBulk = jest.fn()
  const queue = { getWaitingCount, addBulk } as unknown as Queue<DeliveryJob>

  function createPublisher(): DeliveryPublisher {
    return new DeliveryPublisher(queue, new DeliveriesRepository(database), config)
  }

  function enqueuedIds(): string[] {
    return addBulk.mock.calls.flatMap(([jobs]) =>
      jobs.map(({ data }: { data: DeliveryJob }) => data.deliveryId),
    )
  }

  beforeEach(async () => {
    jest.resetAllMocks()
    getWaitingCount.mockResolvedValue(0)
    await clearTables(pool)
  })

  afterAll(() => pool.end())

  it('never enqueues the same delivery from two concurrent publishers', async () => {
    const deliveryIds = await createDeliveries(database, 1000)
    const publishers = [createPublisher(), createPublisher()]

    for (let cycle = 0; cycle < 5; cycle++) {
      await Promise.all(publishers.map((publisher) => publisher.publishDue()))
    }

    expect(enqueuedIds()).toHaveLength(1000)
    expect(enqueuedIds().sort()).toEqual(deliveryIds.sort())
  })

  it('skips deliveries locked by another transaction instead of waiting', async () => {
    const deliveryIds = await createDeliveries(database, 2)
    const lockingClient = await pool.connect()

    try {
      await lockingClient.query('begin')
      await lockingClient.query('select id from deliveries where id = $1 for update', [
        deliveryIds[0],
      ])
      await createPublisher().publishDue()
    } finally {
      await lockingClient.query('rollback')
      lockingClient.release()
    }

    expect(enqueuedIds()).toEqual([deliveryIds[1]])
  })

  it('marks claimed deliveries as processing with a future lock', async () => {
    await createDeliveries(database, 1)
    await createPublisher().publishDue()

    const [delivery] = await database.select().from(deliveries)

    expect(delivery?.status).toBe('processing')
    expect(delivery?.lockedUntil?.getTime()).toBeGreaterThan(Date.now())
  })

  it('ignores deliveries scheduled for the future', async () => {
    await createDeliveries(database, 1, { nextAttemptAt: new Date(Date.now() + 60000) })
    await createPublisher().publishDue()

    expect(enqueuedIds()).toEqual([])
  })

  it('claims only what fits in the queue', async () => {
    await createDeliveries(database, 5)
    getWaitingCount.mockResolvedValue(98)
    await createPublisher().publishDue()

    expect(enqueuedIds()).toHaveLength(2)
  })

  it('claims nothing when Redis is unavailable', async () => {
    await createDeliveries(database, 1)
    getWaitingCount.mockRejectedValue(new Error('Connection is closed'))

    await expect(createPublisher().publishDue()).rejects.toThrow('Connection is closed')

    const [delivery] = await database.select().from(deliveries)

    expect(delivery?.status).toBe('pending')
  })

  it('reclaims a delivery whose worker died while sending', async () => {
    const [deliveryId] = await createDeliveries(database, 1, {
      status: 'processing',
      lockedUntil: new Date(Date.now() - 1000),
    })
    const publisher = createPublisher()

    jest.spyOn(Logger.prototype, 'warn').mockImplementation()
    await publisher.releaseExpired()
    await publisher.publishDue()

    expect(enqueuedIds()).toEqual([deliveryId])
  })

  it('keeps deliveries that are still locked', async () => {
    await createDeliveries(database, 1, {
      status: 'processing',
      lockedUntil: new Date(Date.now() + 60000),
    })
    const publisher = createPublisher()

    await publisher.releaseExpired()
    await publisher.publishDue()

    expect(enqueuedIds()).toEqual([])
  })
})
