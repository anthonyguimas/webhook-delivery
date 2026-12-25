import { BadRequestException } from '@nestjs/common'
import { readIdempotency } from './idempotency.decorator'

describe('readIdempotency', () => {
  const rawBody = Buffer.from('{}')

  function read(key?: string) {
    return readIdempotency({ headers: { 'idempotency-key': key }, rawBody })
  }

  it('returns nothing when the header is absent', () => {
    expect(read()).toBeUndefined()
  })

  it('returns the key with the raw body', () => {
    expect(read('key-1')).toEqual({ key: 'key-1', rawBody })
  })

  it.each(['', 'x'.repeat(256)])('rejects an invalid key', (key) => {
    expect(() => read(key)).toThrow(BadRequestException)
  })
})
