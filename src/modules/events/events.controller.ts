import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common'
import { type CreateEventInput, createEventSchema, eventIdSchema } from './events.schema'
import { type AcceptedEventResponse, type EventResponse, EventsService } from './events.service'
import { Idempotency, type IdempotencyInput } from './idempotency.decorator'

@Controller('events')
export class EventsController {
  constructor(private readonly service: EventsService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  create(
    @Body({ schema: createEventSchema }) input: CreateEventInput,
    @Idempotency() idempotency?: IdempotencyInput,
  ): Promise<AcceptedEventResponse> {
    return this.service.create(input, idempotency)
  }

  @Get(':id')
  findById(@Param('id', { schema: eventIdSchema }) id: string): Promise<EventResponse> {
    return this.service.findById(id)
  }
}
