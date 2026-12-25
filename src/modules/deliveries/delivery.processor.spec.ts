import { Logger } from '@nestjs/common'
import { drizzle } from 'drizzle-orm/node-postgres'
import { createDeliveries, testEvent } from '../../../test/test-data'
import { clearTables, createTestPool } from '../../../test/test-database'
import { deliveries, deliveryAttempts } from '../../database/schema'
import { DeliveriesRepository } from './deliveries.repository'
import { DeliveryProcessor } from './delivery.processor'
import type { DeliverySender } from './delivery.sender'

describe('DeliveryProcessor', () => {
  const pool = createTestPool()
  const database = drizzle(pool)
  const send = jest.fn()
  const processor = new DeliveryProcessor(new DeliveriesRepository(database), {
    send,
  } as unknown as DeliverySender)

  async function createDelivery(status: 'pending' | 'processing'): Promise<string> {
    const [deliveryId = ''] = await createDeliveries(database, 1, {
      status,
      lockedUntil: new Date(Date.now() + 60000),
    })

    return deliveryId
  }

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation()
    send.mockReset()
    await clearTables(pool)
  })

  afterAll(() => pool.end())

  it.each([
    [{ statusCode: 200, error: null }, 'succeeded'],
    [{ statusCode: 299, error: null }, 'succeeded'],
    [{ statusCode: 302, error: null }, 'failed'],
    [{ statusCode: 500, error: null }, 'failed'],
    [{ statusCode: null, error: 'ECONNREFUSED' }, 'failed'],
  ])('records the attempt for %j and marks the delivery as %s', async (outcome, status) => {
    const deliveryId = await createDelivery('processing')

    send.mockResolvedValue({ ...outcome, durationMs: 12 })
    await processor.process({ data: { deliveryId } })

    expect(send).toHaveBeenCalledWith(expect.objectContaining({ event: testEvent }))
    expect(await database.select().from(deliveryAttempts)).toEqual([
      expect.objectContaining({ deliveryId, attemptNumber: 1, durationMs: 12, ...outcome }),
    ])
    expect(await database.select().from(deliveries)).toEqual([
      expect.objectContaining({ status, attemptCount: 1, lockedUntil: null }),
    ])
  })

  it('does not send a delivery that is not claimed', async () => {
    const deliveryId = await createDelivery('pending')

    await processor.process({ data: { deliveryId } })

    expect(send).not.toHaveBeenCalled()
  })
})
