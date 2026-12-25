import { Injectable } from '@nestjs/common'
import { and, arrayContains, asc, desc, eq, gt, lte, type SQL, sql } from 'drizzle-orm'
import { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { DatabaseExecutor } from '../../database/database-executor'
import { deliveries, deliveryAttempts, endpoints, events } from '../../database/schema'
import type { Event } from '../events/events.repository'

export type Delivery = typeof deliveries.$inferSelect

export interface ClaimedDelivery {
  id: string
  attemptCount: number
  url: string
  secretCiphertext: string
  event: Pick<Event, 'id' | 'type' | 'payload' | 'createdAt'>
}

export interface AttemptResult {
  statusCode: number | null
  error: string | null
  durationMs: number
}

export type DeliveryOutcome =
  { status: 'succeeded' | 'failed' } | { status: 'pending'; retryInMs: number }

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

  findPage(status: Delivery['status'], limit: number, cursor?: string): Promise<Delivery[]> {
    return this.database
      .select()
      .from(deliveries)
      .where(and(eq(deliveries.status, status), cursor ? this.isListedAfter(cursor) : undefined))
      .orderBy(desc(deliveries.createdAt), desc(deliveries.id))
      .limit(limit)
  }

  async restartFailed(id: string): Promise<Delivery | undefined> {
    const [delivery] = await this.database
      .update(deliveries)
      .set({ status: 'pending', attemptCount: 0, nextAttemptAt: sql`now()` })
      .where(and(eq(deliveries.id, id), eq(deliveries.status, 'failed')))
      .returning()

    return delivery
  }

  async exists(id: string): Promise<boolean> {
    return (await this.database.$count(deliveries, eq(deliveries.id, id))) > 0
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
        lockedUntil: this.millisecondsFromNow(lockMs),
      })
      .from(due)
      .where(eq(deliveries.id, due.id))
      .returning({ id: deliveries.id })

    return claimed.map(({ id }) => id)
  }

  async releaseExpired(): Promise<number> {
    const { rowCount } = await this.database
      .update(deliveries)
      .set({ status: 'pending', lockedUntil: null })
      .where(and(eq(deliveries.status, 'processing'), lte(deliveries.lockedUntil, sql`now()`)))

    return rowCount ?? 0
  }

  async findClaimed(id: string): Promise<ClaimedDelivery | undefined> {
    const [delivery] = await this.database
      .select({
        id: deliveries.id,
        attemptCount: deliveries.attemptCount,
        url: endpoints.url,
        secretCiphertext: endpoints.secretCiphertext,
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
      .where(
        and(
          eq(deliveries.id, id),
          eq(deliveries.status, 'processing'),
          gt(deliveries.lockedUntil, sql`now()`),
        ),
      )

    return delivery
  }

  async recordAttempt(
    { id, attemptCount }: ClaimedDelivery,
    result: AttemptResult,
    outcome: DeliveryOutcome,
  ): Promise<void> {
    await this.database.transaction(async (transaction) => {
      await transaction
        .select({ id: deliveries.id })
        .from(deliveries)
        .where(eq(deliveries.id, id))
        .for('update')

      const previousAttempts = await transaction.$count(
        deliveryAttempts,
        eq(deliveryAttempts.deliveryId, id),
      )

      await transaction
        .insert(deliveryAttempts)
        .values({ deliveryId: id, attemptNumber: previousAttempts + 1, ...result })
      await transaction
        .update(deliveries)
        .set({
          status: outcome.status,
          attemptCount: attemptCount + 1,
          lockedUntil: null,
          ...(outcome.status === 'pending' && {
            nextAttemptAt: this.millisecondsFromNow(outcome.retryInMs),
          }),
        })
        .where(
          and(
            eq(deliveries.id, id),
            eq(deliveries.status, 'processing'),
            eq(deliveries.attemptCount, attemptCount),
          ),
        )
    })
  }

  private isListedAfter(deliveryId: string): SQL {
    const position = this.database
      .select({ createdAt: deliveries.createdAt, id: deliveries.id })
      .from(deliveries)
      .where(eq(deliveries.id, deliveryId))

    return sql`(${deliveries.createdAt}, ${deliveries.id}) < (${position})`
  }

  private millisecondsFromNow(milliseconds: number): SQL<Date> {
    return sql`now() + ${milliseconds} * interval '1 millisecond'`
  }
}
