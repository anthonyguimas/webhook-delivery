import { Injectable } from '@nestjs/common'
import { eq, isNotNull } from 'drizzle-orm'
import { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { DatabaseExecutor } from '../../database/database-executor'
import { events } from '../../database/schema'

export type Event = typeof events.$inferSelect
export type NewEvent = typeof events.$inferInsert

@Injectable()
export class EventsRepository {
  constructor(private readonly database: NodePgDatabase) {}

  async create(values: NewEvent, executor: DatabaseExecutor): Promise<Event | undefined> {
    const [event] = await executor
      .insert(events)
      .values(values)
      .onConflictDoNothing({
        target: events.idempotencyKey,
        where: isNotNull(events.idempotencyKey),
      })
      .returning()

    return event
  }

  async findByIdempotencyKey(idempotencyKey: string): Promise<Event | undefined> {
    const [event] = await this.database
      .select()
      .from(events)
      .where(eq(events.idempotencyKey, idempotencyKey))

    return event
  }

  async findById(id: string): Promise<Event | undefined> {
    const [event] = await this.database.select().from(events).where(eq(events.id, id))

    return event
  }
}
