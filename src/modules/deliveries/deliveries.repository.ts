import { Injectable } from '@nestjs/common'
import { and, arrayContains, asc, eq, lte, sql } from 'drizzle-orm'
import { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { DatabaseExecutor } from '../../database/database-executor'
import { deliveries, deliveryAttempts, endpoints, events } from '../../database/schema'
import type { Event } from '../events/events.repository'

export type Delivery = typeof deliveries.$inferSelect

export interface ClaimedDelivery {
  id: string
  attemptCount: number
  url: string
  event: Pick<Event, 'id' | 'type' | 'payload' | 'createdAt'>
}

export interface AttemptResult {
  statusCode: number | null
  error: string | null
  durationMs: number
}

@Injectable()
export class DeliveriesRepository {
  constructor(private readonly database: NodePgDatabase) {}

  async createForSubscribers(event: Event, executor: DatabaseExecutor): Promise<void> {
    const subscribers = await executor
      .select({ endpointId: endpoints.id })
      .from(endpoints)
      .where(and(eq(endpoints.isActive, true), arrayContains(endpoints.eventTypes, [event.type])))

    if (subscribers.length === 0) {
      return
    }

    await executor
      .insert(deliveries)
      .values(subscribers.map(({ endpointId }) => ({ eventId: event.id, endpointId })))
  }

  findByEventId(eventId: string): Promise<Delivery[]> {
    return this.database
      .select()
      .from(deliveries)
      .where(eq(deliveries.eventId, eventId))
      .orderBy(asc(deliveries.createdAt), asc(deliveries.id))
  }

  async claimDue(limit: number, lockMs: number): Promise<string[]> {
    const due = this.database.$with('due').as(
      this.database
        .select({ id: deliveries.id })
        .from(deliveries)
        .where(and(eq(deliveries.status, 'pending'), lte(deliveries.nextAttemptAt, sql`now()`)))
        .orderBy(asc(deliveries.nextAttemptAt))
        .limit(limit)
        .for('update', { skipLocked: true }),
    )
    const claimed = await this.database
      .with(due)
      .update(deliveries)
      .set({
        status: 'processing',
        lockedUntil: sql`now() + ${lockMs} * interval '1 millisecond'`,
      })
      .from(due)
      .where(eq(deliveries.id, due.id))
      .returning({ id: deliveries.id })

    return claimed.map(({ id }) => id)
  }

  async findClaimed(id: string): Promise<ClaimedDelivery | undefined> {
    const [delivery] = await this.database
      .select({
        id: deliveries.id,
        attemptCount: deliveries.attemptCount,
        url: endpoints.url,
        event: {
          id: events.id,
          type: events.type,
          payload: events.payload,
          createdAt: events.createdAt,
        },
      })
      .from(deliveries)
      .innerJoin(events, eq(events.id, deliveries.eventId))
      .innerJoin(endpoints, eq(endpoints.id, deliveries.endpointId))
      .where(and(eq(deliveries.id, id), eq(deliveries.status, 'processing')))

    return delivery
  }

  async recordAttempt(
    delivery: ClaimedDelivery,
    result: AttemptResult,
    status: Delivery['status'],
  ): Promise<void> {
    const attemptNumber = delivery.attemptCount + 1

    await this.database.transaction(async (transaction) => {
      await transaction
        .insert(deliveryAttempts)
        .values({ deliveryId: delivery.id, attemptNumber, ...result })
      await transaction
        .update(deliveries)
        .set({ status, attemptCount: attemptNumber, lockedUntil: null })
        .where(eq(deliveries.id, delivery.id))
    })
  }
}
