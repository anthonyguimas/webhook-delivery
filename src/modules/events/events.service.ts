import { createHash } from 'node:crypto'
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { DeliveriesRepository, type Delivery } from '../deliveries/deliveries.repository'
import { type Event, EventsRepository } from './events.repository'
import type { CreateEventInput } from './events.schema'
import type { IdempotencyInput } from './idempotency.decorator'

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

  async create(
    input: CreateEventInput,
    idempotency?: IdempotencyInput,
  ): Promise<AcceptedEventResponse> {
    const payloadHash = idempotency && this.hash(idempotency.rawBody)
    const values = { ...input, idempotencyKey: idempotency?.key, payloadHash }
    const createdEvent = await this.database.transaction(async (transaction) => {
      const event = await this.eventsRepository.create(values, transaction)

      if (event) {
        await this.deliveriesRepository.createForSubscribers(event, transaction)
      }

      return event
    })
    const event = createdEvent ?? (await this.findOriginal(idempotency?.key, payloadHash))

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

  private async findOriginal(idempotencyKey = '', payloadHash = ''): Promise<Event> {
    const event = await this.eventsRepository.findByIdempotencyKey(idempotencyKey)

    if (event?.payloadHash !== payloadHash) {
      throw new ConflictException('Idempotency-Key was already used with a different request body')
    }

    return event
  }

  private hash(content: Buffer): string {
    return createHash('sha256').update(content).digest('hex')
  }
}
