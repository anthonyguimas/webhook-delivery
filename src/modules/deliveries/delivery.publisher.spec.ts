import { Logger } from '@nestjs/common'
import type { Queue } from 'bullmq'
import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { stubConfig } from '../../../test/stub-config'
import { createBacklog, createDeliveries } from '../../../test/test-data'
import { clearTables, createTestPool } from '../../../test/test-database'
import { waitForCalls } from '../../../test/wait-for-calls'
import { deliveries } from '../../database/schema'
import { DeliveriesRepository, type DeliveryClaim } from './deliveries.repository'
import { DeliveryPublisher } from './delivery.publisher'

describe('DeliveryPublisher', () => {
  const pool = createTestPool()
  const database = drizzle(pool)
  const config = stubConfig({
    PUBLISHER_INTERVAL_MS: 60000,
    QUEUE_CAPACITY: 100,
    ENDPOINT_CONCURRENCY: 3,
    DELIVERY_LOCK_MS: 300000,
    RETRY_DELAYS_MS: [60000, 120000],
  })
  const getWaitingCount = jest.fn()
  const addBulk = jest.fn()
  const queue = { getWaitingCount, addBulk, on: jest.fn() } as unknown as Queue<DeliveryClaim>

  function createPublisher(): DeliveryPublisher {
    return new DeliveryPublisher(queue, new DeliveriesRepository(database), config)
  }

  function enqueuedIds(): string[] {
    return addBulk.mock.calls.flatMap(([jobs]) =>
      jobs.map(({ data }: { data: DeliveryClaim }) => data.deliveryId),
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

  it('limits the deliveries in progress for each endpoint', async () => {
    const endpointId = await createBacklog(database, 200)
    const otherIds = await createDeliveries(database, 5)
    const publisher = createPublisher()

    await publisher.publishDue()

    expect(enqueuedIds()).toHaveLength(8)
    expect(enqueuedIds()).toEqual(expect.arrayContaining(otherIds))

    await publisher.publishDue()

    expect(enqueuedIds()).toHaveLength(8)

    const [finished] = await database
      .select()
      .from(deliveries)
      .where(and(eq(deliveries.endpointId, endpointId), eq(deliveries.status, 'processing')))
      .limit(1)

    await database
      .update(deliveries)
      .set({ status: 'succeeded' })
      .where(eq(deliveries.id, finished?.id ?? ''))
    await publisher.publishDue()

    expect(enqueuedIds()).toHaveLength(9)
  })

  it('keeps the endpoint limit with concurrent publishers', async () => {
    await createBacklog(database, 50)

    const publishers = Array.from({ length: 4 }, createPublisher)

    for (let cycle = 0; cycle < 5; cycle++) {
      await Promise.all(publishers.map((publisher) => publisher.publishDue()))
    }

    expect(enqueuedIds()).toHaveLength(3)
  })

  it('publishes again as soon as it is woken up', async () => {
    const publisher = createPublisher()

    publisher.onApplicationBootstrap()
    await waitForCalls(addBulk, 1)
    await createDeliveries(database, 1)
    publisher.wakeUp()
    await waitForCalls(addBulk, 2)
    await publisher.onModuleDestroy()

    expect(enqueuedIds()).toHaveLength(1)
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

  it('gives up on a delivery whose worker died during the last attempt', async () => {
    await createDeliveries(database, 1, {
      status: 'processing',
      attemptCount: 3,
      lockedUntil: new Date(Date.now() - 1000),
    })
    jest.spyOn(Logger.prototype, 'warn').mockImplementation()
    await createPublisher().releaseExpired()

    expect(await database.select().from(deliveries)).toEqual([
      expect.objectContaining({ status: 'failed', attemptCount: 3, lockedUntil: null }),
    ])
  })

  it('recovers deliveries that were claimed but never reached the queue', async () => {
    const [deliveryId] = await createDeliveries(database, 1)
    const publisher = createPublisher()

    addBulk.mockRejectedValueOnce(new Error('Connection is closed'))
    await expect(publisher.publishDue()).rejects.toThrow('Connection is closed')
    await database.update(deliveries).set({ lockedUntil: new Date(0) })
    addBulk.mockClear()
    jest.spyOn(Logger.prototype, 'warn').mockImplementation()
    await publisher.releaseExpired()
    await publisher.publishDue()

    expect(addBulk).toHaveBeenCalledWith([
      expect.objectContaining({ data: { deliveryId, attemptCount: 0 } }),
    ])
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
