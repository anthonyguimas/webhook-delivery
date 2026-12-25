import { z } from 'zod'
import { eventTypeSchema } from '../events/event-type.schema'

export const createEndpointSchema = z.strictObject({
  url: z.url({ protocol: /^https?$/, normalize: true }),
  event_types: z.array(eventTypeSchema).min(1),
})

export type CreateEndpointInput = z.infer<typeof createEndpointSchema>
