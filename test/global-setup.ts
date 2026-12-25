import { applyMigrations } from '../src/database/apply-migrations'
import { createTestPool } from './test-database'

export default function migrateTestDatabase(): Promise<void> {
  return applyMigrations(createTestPool())
}
