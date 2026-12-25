import { Injectable } from '@nestjs/common'
import { asc, eq } from 'drizzle-orm'
import { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { endpoints } from '../../database/schema'

export type Endpoint = typeof endpoints.$inferSelect
export type NewEndpoint = typeof endpoints.$inferInsert

@Injectable()
export class EndpointsRepository {
  constructor(private readonly database: NodePgDatabase) {}

  async create(values: NewEndpoint): Promise<Endpoint> {
    const [endpoint] = await this.database.insert(endpoints).values(values).returning()

    if (!endpoint) {
      throw new Error('Endpoint insert returned no row')
    }

    return endpoint
  }

  findAll(): Promise<Endpoint[]> {
    return this.database
      .select()
      .from(endpoints)
      .orderBy(asc(endpoints.createdAt), asc(endpoints.id))
  }

  async update(id: string, changes: Partial<NewEndpoint>): Promise<Endpoint | undefined> {
    const [endpoint] = await this.database
      .update(endpoints)
      .set(changes)
      .where(eq(endpoints.id, id))
      .returning()

    return endpoint
  }
}
