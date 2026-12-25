import { DrizzleQueryError } from 'drizzle-orm'
import { describeError } from './describe-error'

describe('describeError', () => {
  it('leaves query parameters out of database errors', () => {
    const error = new DrizzleQueryError('insert', ['private payload'], new Error('deadlock'))

    expect(describeError(error)).toBe('deadlock')
  })

  it('lists every cause of an aggregate error', () => {
    const error = new AggregateError([new Error('refused ::1'), new Error('refused 127.0.0.1')])

    expect(describeError(error)).toBe('refused ::1, refused 127.0.0.1')
  })

  it('describes values that are not errors', () => {
    expect(describeError('boom')).toBe('Unknown error')
  })
})
