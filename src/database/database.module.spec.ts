import { Logger } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import { sql } from 'drizzle-orm'
import { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { createTestPool } from '../../test/test-database'
import { ConfigModule } from '../config/config.module'
import { DatabaseModule } from './database.module'

describe('DatabaseModule', () => {
  const adminPool = createTestPool()
  let module: TestingModule
  let database: NodePgDatabase

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation()
    module = await Test.createTestingModule({ imports: [ConfigModule, DatabaseModule] }).compile()
    database = module.get(NodePgDatabase)
  })

  afterEach(() => module.close())
  afterAll(() => adminPool.end())

  it('cancels a query that takes too long', async () => {
    await expect(database.execute(sql`select pg_sleep(3)`)).rejects.toMatchObject({
      cause: { code: '57014' },
    })
  })

  it('survives losing the connection between two queries of a transaction', async () => {
    const transaction = database.transaction(async (executor) => {
      const { rows } = await executor.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)

      await adminPool.query('select pg_terminate_backend($1, 1000)', [rows[0]?.pid])
      await executor.execute(sql`select 1`)
    })

    await expect(transaction).rejects.toThrow()
    expect((await database.execute(sql`select 1 as alive`)).rows).toEqual([{ alive: 1 }])
  })
})
