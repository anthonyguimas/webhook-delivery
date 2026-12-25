import { DrizzleQueryError } from 'drizzle-orm'

export function describeError(error: unknown): string {
  if (error instanceof DrizzleQueryError) {
    return error.cause?.message ?? 'Database query failed'
  }

  return error instanceof Error ? error.message : 'Unknown error'
}
