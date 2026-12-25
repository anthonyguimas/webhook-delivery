import { Pool } from 'pg'

export function createTestPool(): Pool {
  const connectionString = process.env.TEST_DATABASE_URL

  if (!connectionString || !new URL(connectionString).pathname.endsWith('_test')) {
    throw new Error('TEST_DATABASE_URL must point to a database whose name ends with "_test"')
  }

  return new Pool({ connectionString, lock_timeout: 2000 })
}

export async function clearTables(pool: Pool): Promise<void> {
  await pool.query('truncate deliveries, delivery_attempts, endpoints, events')
}
