import { Injectable, NotFoundException } from '@nestjs/common'
import { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { DeliveriesRepository, type Delivery } from '../deliveries/deliveries.repository'
import { EventsRepository } from './events.repository'
import type { CreateEventInput } from './events.schema'

export interface AcceptedEventResponse {
  id: string
  type: string
  created_at: Date
}

export interface EventResponse extends AcceptedEventResponse {
  payload: unknown
  deliveries: DeliveryResponse[]
}

export interface DeliveryResponse {
  id: string
  endpoint_id: string
  status: Delivery['status']
  attempt_count: number
  next_attempt_at: Date
}

@Injectable()
export class EventsService {
  constructor(
    private readonly database: NodePgDatabase,
    private readonly eventsRepository: EventsRepository,
    private readonly deliveriesRepository: DeliveriesRepository,
  ) {}

  async create(input: CreateEventInput): Promise<AcceptedEventResponse> {
    const event = await this.database.transaction(async (transaction) => {
      const createdEvent = await this.eventsRepository.create(input, transaction)

      await this.deliveriesRepository.createForSubscribers(createdEvent, transaction)

      return createdEvent
    })

    return { id: event.id, type: event.type, created_at: event.createdAt }
  }

  async findById(id: string): Promise<EventResponse> {
    const event = await this.eventsRepository.findById(id)

    if (!event) {
      throw new NotFoundException('Event not found')
    }

    const deliveries = await this.deliveriesRepository.findByEventId(id)

    return {
      id: event.id,
      type: event.type,
      payload: event.payload,
      created_at: event.createdAt,
      deliveries: deliveries.map((delivery) => ({
        id: delivery.id,
        endpoint_id: delivery.endpointId,
        status: delivery.status,
        attempt_count: delivery.attemptCount,
        next_attempt_at: delivery.nextAttemptAt,
      })),
    }
  }
}
