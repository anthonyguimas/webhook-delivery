import { Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common'
import {
  deliveryIdSchema,
  type ListDeliveriesQuery,
  listDeliveriesSchema,
} from './deliveries.schema'
import { DeliveriesService, type DeliveryPageResponse } from './deliveries.service'
import type { DeliveryResponse } from './delivery.response'

@Controller('deliveries')
export class DeliveriesController {
  constructor(private readonly service: DeliveriesService) {}

  @Get()
  list(
    @Query({ schema: listDeliveriesSchema }) query: ListDeliveriesQuery,
  ): Promise<DeliveryPageResponse> {
    return this.service.list(query)
  }

  @Post(':id/retry')
  @HttpCode(HttpStatus.ACCEPTED)
  retry(@Param('id', { schema: deliveryIdSchema }) id: string): Promise<DeliveryResponse> {
    return this.service.retry(id)
  }
}
