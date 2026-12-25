import { Module } from '@nestjs/common'
import { DeliveriesModule } from '../deliveries/deliveries.module'
import { EventsController } from './events.controller'
import { EventsRepository } from './events.repository'
import { EventsService } from './events.service'

@Module({
  imports: [DeliveriesModule],
  controllers: [EventsController],
  providers: [EventsRepository, EventsService],
})
export class EventsModule {}
