import { type ArgumentsHost, Logger } from '@nestjs/common'
import type { AbstractHttpAdapter } from '@nestjs/core'
import { DrizzleQueryError } from 'drizzle-orm'
import { DatabaseError } from 'pg'
import { DatabaseExceptionFilter } from './database-exception.filter'

describe('DatabaseExceptionFilter', () => {
  const reply = jest.fn()
  const logError = jest.spyOn(Logger.prototype, 'error').mockImplementation()
  const adapter = { reply, isHeadersSent: () => false } as unknown as AbstractHttpAdapter
  const host = { getArgByIndex: () => ({}) } as unknown as ArgumentsHost
  const filter = new DatabaseExceptionFilter(adapter)

  function catchDatabaseError(code: string): void {
    const cause = new DatabaseError('database message', 0, 'error')

    cause.code = code
    filter.catch(new DrizzleQueryError('insert into events', ['private payload'], cause), host)
  }

  beforeEach(() => jest.clearAllMocks())

  it.each(['22P05', '22P02'])('answers 400 when JSON is rejected with code %s', (code) => {
    catchDatabaseError(code)

    expect(reply).toHaveBeenCalledWith(expect.anything(), expect.anything(), 400)
  })

  it('answers a generic 500 and never logs the query parameters', () => {
    catchDatabaseError('57P01')

    expect(reply).toHaveBeenCalledWith(
      expect.anything(),
      { statusCode: 500, message: 'Internal server error' },
      500,
    )
    expect(logError).toHaveBeenCalledTimes(1)
    expect(String(logError.mock.calls[0]?.[0])).not.toContain('private payload')
  })
})
