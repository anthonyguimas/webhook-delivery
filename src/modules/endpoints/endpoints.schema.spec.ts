import { createEndpointSchema, updateEndpointSchema } from './endpoints.schema'

function buildInput(overrides: Record<string, unknown> = {}) {
  return { url: 'https://example.com/hooks', event_types: ['order.created'], ...overrides }
}

describe('createEndpointSchema', () => {
  it.each(['https://example.com/hooks', 'http://localhost:4000/hooks'])('accepts %s', (url) => {
    expect(createEndpointSchema.parse(buildInput({ url })).url).toBe(url)
  })

  it.each([
    ['a non-HTTP URL', { url: 'ftp://example.com/hooks' }],
    ['a relative URL', { url: '/hooks' }],
    ['a missing URL', { url: undefined }],
    ['a URL with a user name', { url: 'https://user@example.com/hooks' }],
    ['a URL with a password', { url: 'https://:password@example.com/hooks' }],
    ['a URL that is too long', { url: `https://example.com/${'a'.repeat(2048)}` }],
    ['an event type that is too long', { event_types: ['a'.repeat(256)] }],
    ['too many event types', { event_types: Array(101).fill('order.created') }],
    ['no event types', { event_types: [] }],
    ['a blank event type', { event_types: [''] }],
    ['a wildcard event type', { event_types: ['order.*'] }],
    ['an unknown field', { secret: 'chosen-by-client' }],
  ])('rejects %s', (_description, overrides) => {
    expect(createEndpointSchema.safeParse(buildInput(overrides)).success).toBe(false)
  })
})

describe('updateEndpointSchema', () => {
  it.each([
    { url: 'https://example.com/new' },
    { event_types: ['order.paid'] },
    { is_active: false },
  ])('accepts %j', (changes) => {
    expect(updateEndpointSchema.parse(changes)).toEqual(changes)
  })

  it.each([{}, { url: 'ftp://example.com' }, { is_active: 'no' }, { secret: 'chosen-by-client' }])(
    'rejects %j',
    (changes) => {
      expect(updateEndpointSchema.safeParse(changes).success).toBe(false)
    },
  )
})
