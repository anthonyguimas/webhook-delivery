import { Injectable } from '@nestjs/common'
import {
  and,
  between,
  count,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  type SQL,
  sql,
} from 'drizzle-orm'
import { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { PgColumn } from 'drizzle-orm/pg-core'
import { deliveries, deliveryAttempts } from '../../database/schema'
import type { Delivery } from '../deliveries/deliveries.repository'

export type Percentiles = [p50: number, p95: number, p99: number] | null

export interface AttemptSummary {
  succeeded: number
  rejected: number
  unreachable: number
  unfinished: number
  durationSeconds: Percentiles
  firstAttemptDelaySeconds: Percentiles
}

@Injectable()
export class MetricsRepository {
  constructor(private readonly database: NodePgDatabase) {}

  async countByStatus(statuses: Delivery['status'][]): Promise<Map<string, number>> {
    const rows = await this.database
      .select({ status: deliveries.status, total: count() })
      .from(deliveries)
      .where(inArray(deliveries.status, statuses))
      .groupBy(deliveries.status)

    return new Map(rows.map(({ status, total }) => [status, total]))
  }

  async findOldestDueAgeSeconds(): Promise<number> {
    const [oldest] = await this.database
      .select({
        ageSeconds: sql<number>`coalesce(${this.secondsBetween(sql`min(${deliveries.nextAttemptAt})`, sql`now()`)}, 0)::float8`,
      })
      .from(deliveries)
      .where(and(eq(deliveries.status, 'pending'), lte(deliveries.nextAttemptAt, sql`now()`)))

    return oldest?.ageSeconds ?? 0
  }

  async summarizeAttempts(windowMs: number): Promise<AttemptSummary | undefined> {
    const { statusCode, error, durationMs, attemptNumber, createdAt } = deliveryAttempts
    const [summary] = await this.database
      .select({
        succeeded: this.countWhere(between(statusCode, 200, 299)),
        rejected: this.countWhere(sql`${statusCode} not between 200 and 299`),
        unreachable: this.countWhere(isNotNull(error)),
        unfinished: this.countWhere(isNull(durationMs)),
        durationSeconds: this.percentiles(sql`${durationMs} / 1000.0`, isNotNull(durationMs)),
        firstAttemptDelaySeconds: this.percentiles(
          this.secondsBetween(deliveries.createdAt, createdAt),
          eq(attemptNumber, 1),
        ),
      })
      .from(deliveryAttempts)
      .innerJoin(deliveries, eq(deliveries.id, deliveryAttempts.deliveryId))
      .where(gt(createdAt, sql`now() - ${windowMs} * interval '1 millisecond'`))

    return summary
  }

  private countWhere(condition: SQL | undefined): SQL<number> {
    return sql`count(*) filter (where ${condition})`.mapWith(Number)
  }

  private percentiles(value: SQL, condition: SQL): SQL<Percentiles> {
    return sql`percentile_cont(array[0.5, 0.95, 0.99]) within group (order by (${value})::float8) filter (where ${condition})`
  }

  private secondsBetween(start: SQL | PgColumn, end: SQL | PgColumn): SQL {
    return sql`extract(epoch from ${end} - ${start})`
  }
}
