import { z } from 'zod'
import { eventTypeSchema } from '../events/event-type.schema'

function hasNoCredentials(url: string): boolean {
  const { username, password } = URL.parse(url) ?? {}

  return !username && !password
}

export const createEndpointSchema = z.strictObject({
  url: z
    .url({ protocol: /^https?$/, normalize: true })
    .max(2048)
    .refine(hasNoCredentials, 'must not contain a user name or password'),
  event_types: z.array(eventTypeSchema).min(1).max(100),
})

export const updateEndpointSchema = createEndpointSchema
  .extend({ is_active: z.boolean() })
  .partial()
  .refine((changes) => Object.keys(changes).length > 0, 'must change at least one field')

export const endpointIdSchema = z.uuid()

export type CreateEndpointInput = z.infer<typeof createEndpointSchema>
export type UpdateEndpointInput = z.infer<typeof updateEndpointSchema>
