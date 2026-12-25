import { ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { DeliveriesRepository } from './deliveries.repository'
import type { ListDeliveriesQuery } from './deliveries.schema'
import { type DeliveryResponse, toDeliveryResponse } from './delivery.response'

export interface DeliveryPageResponse {
  data: DeliveryResponse[]
  next_cursor: string | null
}

@Injectable()
export class DeliveriesService {
  constructor(private readonly repository: DeliveriesRepository) {}

  async list({ status, limit, cursor }: ListDeliveriesQuery): Promise<DeliveryPageResponse> {
    const deliveries = await this.repository.findPage(status, limit + 1, cursor)
    const page = deliveries.slice(0, limit)
    const hasMore = deliveries.length > limit

    return {
      data: page.map(toDeliveryResponse),
      next_cursor: hasMore ? (page.at(-1)?.id ?? null) : null,
    }
  }

  async retry(id: string): Promise<DeliveryResponse> {
    const delivery = await this.repository.restartFailed(id)

    if (delivery) {
      return toDeliveryResponse(delivery)
    }

    if (await this.repository.exists(id)) {
      throw new ConflictException('Only failed deliveries can be retried')
    }

    throw new NotFoundException('Delivery not found')
  }
}
