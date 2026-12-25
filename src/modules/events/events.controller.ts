import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common'
import { type CreateEventInput, createEventSchema, eventIdSchema } from './events.schema'
import { type AcceptedEventResponse, type EventResponse, EventsService } from './events.service'

@Controller('events')
export class EventsController {
  constructor(private readonly service: EventsService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  create(
    @Body({ schema: createEventSchema }) input: CreateEventInput,
  ): Promise<AcceptedEventResponse> {
    return this.service.create(input)
  }

  @Get(':id')
  findById(@Param('id', { schema: eventIdSchema }) id: string): Promise<EventResponse> {
    return this.service.findById(id)
  }
}
