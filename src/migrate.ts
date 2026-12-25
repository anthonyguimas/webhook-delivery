import { Pool } from 'pg'
import { envSchema } from './config/env.config'
import { applyMigrations } from './database/apply-migrations'

const { DATABASE_URL } = envSchema.pick({ DATABASE_URL: true }).parse(process.env)

void applyMigrations(new Pool({ connectionString: DATABASE_URL }))
