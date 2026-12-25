import { z } from 'zod'
import { eventTypeSchema } from './event-type.schema'

function isObject(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNestedWithin(value: unknown, levels: number): boolean {
  if (typeof value !== 'object' || value === null) {
    return true
  }

  return levels > 0 && Object.values(value).every((child) => isNestedWithin(child, levels - 1))
}

export const createEventSchema = z.strictObject({
  type: eventTypeSchema,
  payload: z
    .custom<Record<string, unknown>>(isObject, 'must be an object')
    .refine((payload) => isNestedWithin(payload, 100), 'must have at most 100 levels of nesting'),
})

export const eventIdSchema = z.uuid()

export type CreateEventInput = z.infer<typeof createEventSchema>
