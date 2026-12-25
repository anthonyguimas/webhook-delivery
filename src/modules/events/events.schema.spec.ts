import { createEventSchema } from './events.schema'

function nest(depth: number): unknown {
  return JSON.parse(`${'['.repeat(depth)}${']'.repeat(depth)}`)
}

describe('createEventSchema', () => {
  it('keeps the payload unchanged, including a "__proto__" key', () => {
    const payload = '{"order_id":42,"__proto__":{"nested":true}}'
    const event = createEventSchema.parse({ type: 'order.created', payload: JSON.parse(payload) })

    expect(JSON.stringify(event.payload)).toBe(payload)
  })

  it('accepts the deepest and longest allowed values', () => {
    const event = { type: 'a'.repeat(255), payload: { nested: nest(99) } }

    expect(createEventSchema.safeParse(event).success).toBe(true)
  })

  it.each([
    ['a type that is too long', { type: 'a'.repeat(256) }],
    ['a payload nested too deeply', { payload: { nested: nest(100) } }],
    ['a payload nested thousands of levels', { payload: { nested: nest(40000) } }],
    ['an array payload', { payload: [] }],
    ['a null payload', { payload: null }],
    ['a text payload', { payload: 'text' }],
    ['a missing payload', { payload: undefined }],
    ['an unknown field', { source: 'shop' }],
  ])('rejects %s', (_description, overrides) => {
    const event = { type: 'order.created', payload: {}, ...overrides }

    expect(createEventSchema.safeParse(event).success).toBe(false)
  })
})
