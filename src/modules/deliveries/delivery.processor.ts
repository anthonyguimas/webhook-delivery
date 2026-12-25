import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq'
import { Logger } from '@nestjs/common'
import type { Job } from 'bullmq'
import { DELIVERY_QUEUE } from '../../consts'
import { describeError } from '../../database/describe-error'
import { DeliveriesRepository } from './deliveries.repository'
import type { DeliveryJob } from './delivery.publisher'
import { DeliverySender } from './delivery.sender'
import { RetryPolicyService } from './retry-policy.service'

@Processor(DELIVERY_QUEUE)
export class DeliveryProcessor extends WorkerHost {
  private readonly logger = new Logger(DeliveryProcessor.name)

  constructor(
    private readonly repository: DeliveriesRepository,
    private readonly sender: DeliverySender,
    private readonly retryPolicy: RetryPolicyService,
  ) {
    super()
  }

  async process({ data }: Pick<Job<DeliveryJob>, 'data'>): Promise<void> {
    const delivery = await this.repository.findClaimed(data.deliveryId)

    if (!delivery) {
      return
    }

    const result = await this.sender.send(delivery)
    const outcome = this.retryPolicy.decide(result, delivery.attemptCount)

    await this.repository.recordAttempt(delivery, result, outcome)
    this.logger.log(
      `Delivery ${delivery.id} ${outcome.status}: ${result.statusCode ?? result.error} in ${result.durationMs}ms`,
    )
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<DeliveryJob> | undefined, error: Error): void {
    this.logger.error(`Delivery ${job?.data.deliveryId} not processed: ${describeError(error)}`)
  }

  @OnWorkerEvent('error')
  onError(error: Error): void {
    this.logger.error(`Worker error: ${describeError(error)}`)
  }
}
