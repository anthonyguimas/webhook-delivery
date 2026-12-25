import { z } from 'zod'
import { deliveries } from '../../database/schema'

export const listDeliveriesSchema = z.strictObject({
  status: z.enum(deliveries.status.enumValues),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.uuid().optional(),
})

export const deliveryIdSchema = z.uuid()

export type ListDeliveriesQuery = z.infer<typeof listDeliveriesSchema>
