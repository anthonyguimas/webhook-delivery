import type { Delivery } from './deliveries.repository'

export interface DeliveryResponse {
  id: string
  event_id: string
  endpoint_id: string
  status: Delivery['status']
  attempt_count: number
  next_attempt_at: Date
  created_at: Date
  updated_at: Date
}

export function toDeliveryResponse(delivery: Delivery): DeliveryResponse {
  return {
    id: delivery.id,
    event_id: delivery.eventId,
    endpoint_id: delivery.endpointId,
    status: delivery.status,
    attempt_count: delivery.attemptCount,
    next_attempt_at: delivery.nextAttemptAt,
    created_at: delivery.createdAt,
    updated_at: delivery.updatedAt,
  }
}
