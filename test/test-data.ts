import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { deliveries, endpoints, events } from '../src/database/schema'

export const testEvent = {
  id: '6f1f0c1e-0d1c-4f5e-9d53-0a4c9f0f7a11',
  type: 'order.created',
  payload: { order_id: 42, note: 'olá' },
  createdAt: new Date('2026-12-25T18:00:00.000Z'),
}

export async function createDeliveries(
  database: NodePgDatabase,
  count: number,
  overrides: Partial<typeof deliveries.$inferInsert> = {},
): Promise<string[]> {
  await database.insert(events).values(testEvent)

  const createdEndpoints = await database
    .insert(endpoints)
    .values(
      Array.from({ length: count }, () => ({
        url: 'https://example.com/hooks',
        eventTypes: [testEvent.type],
        secretCiphertext: 'ciphertext',
      })),
    )
    .returning({ endpointId: endpoints.id })
  const createdDeliveries = await database
    .insert(deliveries)
    .values(
      createdEndpoints.map(({ endpointId }) => ({
        eventId: testEvent.id,
        endpointId,
        ...overrides,
      })),
    )
    .returning({ id: deliveries.id })

  return createdDeliveries.map(({ id }) => id)
}

export async function createBacklog(database: NodePgDatabase, count: number): Promise<string> {
  const [endpoint] = await database
    .insert(endpoints)
    .values({
      url: 'https://example.com/backlog',
      eventTypes: ['order.paid'],
      secretCiphertext: 'ciphertext',
    })
    .returning()
  const createdEvents = await database
    .insert(events)
    .values(Array.from({ length: count }, () => ({ type: 'order.paid', payload: {} })))
    .returning()
  const endpointId = endpoint?.id ?? ''

  await database
    .insert(deliveries)
    .values(
      createdEvents.map(({ id }) => ({ eventId: id, endpointId, nextAttemptAt: new Date(0) })),
    )

  return endpointId
}
