import { Injectable } from '@nestjs/common'
import { and, arrayContains, asc, count, desc, eq, gt, lte, type SQL, sql } from 'drizzle-orm'
import { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { DatabaseExecutor } from '../../database/database-executor'
import { deliveries, deliveryAttempts, endpoints, events } from '../../database/schema'
import type { Event } from '../events/events.repository'

export type Delivery = typeof deliveries.$inferSelect

export interface DeliveryClaim {
  deliveryId: string
  attemptCount: number
}

export interface ClaimOptions {
  limit: number
  endpointLimit: number
  lockMs: number
}

export interface StartedDelivery {
  id: string
  attemptCount: number
  attemptNumber: number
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

  claimDue({ limit, endpointLimit, lockMs }: ClaimOptions): Promise<DeliveryClaim[]> {
    const inProgress = this.database.$with('in_progress').as(
      this.database
        .select({ endpointId: deliveries.endpointId, total: count().as('total') })
        .from(deliveries)
        .where(eq(deliveries.status, 'processing'))
        .groupBy(deliveries.endpointId),
    )
    const oldestDue = this.database
      .select({
        id: deliveries.id,
        position: sql<number>`row_number() over (order by ${deliveries.nextAttemptAt})`.as(
          'position',
        ),
      })
      .from(deliveries)
      .where(
        and(
          eq(deliveries.endpointId, endpoints.id),
          eq(deliveries.status, 'pending'),
          lte(deliveries.nextAttemptAt, sql`now()`),
        ),
      )
      .orderBy(asc(deliveries.nextAttemptAt))
      .limit(endpointLimit)
      .as('oldest_due')
    const candidates = this.database
      .with(inProgress)
      .select({ id: oldestDue.id })
      .from(endpoints)
      .crossJoinLateral(oldestDue)
      .leftJoin(inProgress, eq(inProgress.endpointId, endpoints.id))
      .where(sql`${oldestDue.position} + coalesce(${inProgress.total}, 0) <= ${endpointLimit}`)
    const due = this.database.$with('due').as(
      this.database
        .select({ id: deliveries.id })
        .from(deliveries)
        .where(
          and(eq(deliveries.status, 'pending'), sql`${deliveries.id} = any(array(${candidates}))`),
        )
        .orderBy(asc(deliveries.nextAttemptAt))
        .limit(limit)
        .for('update', { skipLocked: true }),
    )

    return this.database
      .with(due)
      .update(deliveries)
      .set({
        status: 'processing',
        lockedUntil: this.millisecondsFromNow(lockMs),
      })
      .from(due)
      .where(eq(deliveries.id, due.id))
      .returning({ deliveryId: deliveries.id, attemptCount: deliveries.attemptCount })
  }

  async releaseExpired(maxAttempts: number): Promise<number> {
    const { rowCount } = await this.database
      .update(deliveries)
      .set({
        status: sql`case when ${deliveries.attemptCount} < ${maxAttempts} then 'pending' else 'failed' end`,
        lockedUntil: null,
      })
      .where(and(eq(deliveries.status, 'processing'), lte(deliveries.lockedUntil, sql`now()`)))

    return rowCount ?? 0
  }

  startAttempt({ deliveryId, attemptCount }: DeliveryClaim): Promise<StartedDelivery | undefined> {
    return this.database.transaction(async (transaction) => {
      const { rowCount } = await transaction
        .update(deliveries)
        .set({ attemptCount: attemptCount + 1 })
        .where(
          and(
            eq(deliveries.id, deliveryId),
            eq(deliveries.status, 'processing'),
            eq(deliveries.attemptCount, attemptCount),
            gt(deliveries.lockedUntil, sql`now()`),
          ),
        )

      if (!rowCount) {
        return undefined
      }

      const previousAttempts = await transaction.$count(
        deliveryAttempts,
        eq(deliveryAttempts.deliveryId, deliveryId),
      )
      const attemptNumber = previousAttempts + 1

      await transaction.insert(deliveryAttempts).values({ deliveryId, attemptNumber })

      const [delivery] = await transaction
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
        .where(eq(deliveries.id, deliveryId))

      return delivery && { ...delivery, attemptNumber }
    })
  }

  finishAttempt(
    { id, attemptNumber }: StartedDelivery,
    result: AttemptResult,
    outcome: DeliveryOutcome,
  ): Promise<boolean> {
    return this.database.transaction(async (transaction) => {
      const [delivery] = await transaction
        .select({ status: deliveries.status })
        .from(deliveries)
        .where(eq(deliveries.id, id))
        .for('update')

      await transaction
        .update(deliveryAttempts)
        .set(result)
        .where(
          and(
            eq(deliveryAttempts.deliveryId, id),
            eq(deliveryAttempts.attemptNumber, attemptNumber),
          ),
        )

      const laterAttempts = await transaction.$count(
        deliveryAttempts,
        and(eq(deliveryAttempts.deliveryId, id), gt(deliveryAttempts.attemptNumber, attemptNumber)),
      )
      const isCurrentAttempt = delivery?.status === 'processing' && laterAttempts === 0

      if (outcome.status !== 'succeeded' && !isCurrentAttempt) {
        return false
      }

      await transaction
        .update(deliveries)
        .set({
          status: outcome.status,
          lockedUntil: null,
          ...(outcome.status === 'pending' && {
            nextAttemptAt: this.millisecondsFromNow(outcome.retryInMs),
          }),
        })
        .where(eq(deliveries.id, id))

      return true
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
