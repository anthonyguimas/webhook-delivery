import { Injectable } from '@nestjs/common'
import { and, arrayContains, asc, eq } from 'drizzle-orm'
import { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { DatabaseExecutor } from '../../database/database-executor'
import { deliveries, endpoints } from '../../database/schema'
import type { Event } from '../events/events.repository'

export type Delivery = typeof deliveries.$inferSelect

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
}
