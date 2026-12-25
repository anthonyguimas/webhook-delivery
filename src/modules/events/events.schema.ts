import { z } from 'zod'
import { eventTypeSchema } from './event-type.schema'

export const createEventSchema = z.strictObject({
  type: eventTypeSchema,
  payload: z.record(z.string(), z.unknown()),
})

export const eventIdSchema = z.uuid()

export type CreateEventInput = z.infer<typeof createEventSchema>
