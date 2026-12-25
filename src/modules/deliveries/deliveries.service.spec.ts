import { randomUUID } from 'node:crypto'
import { ConflictException, NotFoundException } from '@nestjs/common'
import { drizzle } from 'drizzle-orm/node-postgres'
import { createDeliveries } from '../../../test/test-data'
import { clearTables, createTestPool } from '../../../test/test-database'
import { deliveries, deliveryAttempts } from '../../database/schema'
import { DeliveriesRepository } from './deliveries.repository'
import { DeliveriesService } from './deliveries.service'

describe('DeliveriesService', () => {
  const pool = createTestPool()
  const database = drizzle(pool)
  const repository = new DeliveriesRepository(database)
  const service = new DeliveriesService(repository)

  beforeEach(() => clearTables(pool))
  afterAll(() => pool.end())

  it('pages through every delivery exactly once, even with equal creation times', async () => {
    const deliveryIds = await createDeliveries(database, 5, { status: 'failed' })
    const listedIds: string[] = []
    let cursor: string | undefined

    do {
      const page = await service.list({ status: 'failed', limit: 2, cursor })

      listedIds.push(...page.data.map(({ id }) => id))
      cursor = page.next_cursor ?? undefined
    } while (cursor)

    expect(listedIds).toHaveLength(5)
    expect(listedIds.sort()).toEqual(deliveryIds.sort())
  })

  it('lists only the requested status', async () => {
    await createDeliveries(database, 1, { status: 'failed' })

    expect(await service.list({ status: 'pending', limit: 20 })).toEqual({
      data: [],
      next_cursor: null,
    })
  })

  it('restarts a failed delivery and keeps its attempt history', async () => {
    const [deliveryId = ''] = await createDeliveries(database, 1, {
      status: 'failed',
      attemptCount: 1,
    })
    const result = { statusCode: 200, error: null, durationMs: 1 }

    await database.insert(deliveryAttempts).values({ deliveryId, attemptNumber: 1, durationMs: 1 })

    expect(await service.retry(deliveryId)).toMatchObject({ status: 'pending', attempt_count: 0 })

    await repository.claimDue(1, 60000)

    const claimed = await repository.findClaimed(deliveryId)

    if (!claimed) {
      throw new Error('Delivery was not claimed')
    }

    await repository.recordAttempt(claimed, result, { status: 'succeeded' })

    const attempts = await database.select().from(deliveryAttempts)

    expect(attempts.map(({ attemptNumber }) => attemptNumber).sort()).toEqual([1, 2])
    expect(await database.select().from(deliveries)).toEqual([
      expect.objectContaining({ status: 'succeeded', attemptCount: 1 }),
    ])
  })

  it.each(['pending', 'processing', 'succeeded'] as const)(
    'refuses to retry a %s delivery',
    async (status) => {
      const [deliveryId = ''] = await createDeliveries(database, 1, { status })

      await expect(service.retry(deliveryId)).rejects.toThrow(ConflictException)
    },
  )

  it('rejects an unknown delivery', async () => {
    await expect(service.retry(randomUUID())).rejects.toThrow(NotFoundException)
  })
})
