import { Module } from '@nestjs/common'
import { DeliveriesController } from './deliveries.controller'
import { DeliveriesRepository } from './deliveries.repository'
import { DeliveriesService } from './deliveries.service'

@Module({
  controllers: [DeliveriesController],
  providers: [DeliveriesRepository, DeliveriesService],
  exports: [DeliveriesRepository],
})
export class DeliveriesModule {}
