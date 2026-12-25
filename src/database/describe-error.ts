import { DrizzleQueryError } from 'drizzle-orm'

export function describeError(error: unknown): string {
  if (error instanceof DrizzleQueryError) {
    return error.cause?.message ?? 'Database query failed'
  }

  if (error instanceof AggregateError) {
    return error.errors.map(describeError).join(', ')
  }

  return error instanceof Error ? error.message : 'Unknown error'
}
