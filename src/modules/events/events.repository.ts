import { Injectable } from '@nestjs/common'
import { eq } from 'drizzle-orm'
import { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { DatabaseExecutor } from '../../database/database-executor'
import { events } from '../../database/schema'

export type Event = typeof events.$inferSelect
export type NewEvent = typeof events.$inferInsert

@Injectable()
export class EventsRepository {
  constructor(private readonly database: NodePgDatabase) {}

  async create(values: NewEvent, executor: DatabaseExecutor): Promise<Event> {
    const [event] = await executor.insert(events).values(values).returning()

    if (!event) {
      throw new Error('Event insert returned no row')
    }

    return event
  }

  async findById(id: string): Promise<Event | undefined> {
    const [event] = await this.database.select().from(events).where(eq(events.id, id))

    return event
  }
}
