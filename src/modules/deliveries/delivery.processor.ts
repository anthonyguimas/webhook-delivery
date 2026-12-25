import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq'
import { Logger } from '@nestjs/common'
import type { Job } from 'bullmq'
import { DELIVERY_QUEUE } from '../../consts'
import { describeError } from '../../database/describe-error'
import { DeliveriesRepository, type DeliveryClaim } from './deliveries.repository'
import { DeliveryPublisher } from './delivery.publisher'
import { DeliverySender } from './delivery.sender'
import { RetryPolicyService } from './retry-policy.service'

@Processor(DELIVERY_QUEUE)
export class DeliveryProcessor extends WorkerHost {
  private readonly logger = new Logger(DeliveryProcessor.name)

  constructor(
    private readonly repository: DeliveriesRepository,
    private readonly sender: DeliverySender,
    private readonly retryPolicy: RetryPolicyService,
    private readonly publisher: DeliveryPublisher,
  ) {
    super()
  }

  async process({ data }: Pick<Job<DeliveryClaim>, 'data'>): Promise<void> {
    const delivery = await this.repository.startAttempt(data)

    if (!delivery) {
      return
    }

    const result = await this.sender.send(delivery)
    const outcome = this.retryPolicy.decide(result, delivery.attemptCount)

    const isApplied = await this.repository.finishAttempt(delivery, result, outcome)
    const effect = isApplied ? outcome.status : 'unchanged by a late result'

    this.logger.log(
      `Delivery ${delivery.id} ${effect}: ${result.statusCode ?? result.error} in ${result.durationMs}ms`,
    )
  }

  @OnWorkerEvent('completed')
  onCompleted(): void {
    this.publisher.wakeUp()
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<DeliveryClaim> | undefined, error: Error): void {
    this.logger.error(`Delivery ${job?.data.deliveryId} not processed: ${describeError(error)}`)
  }

  @OnWorkerEvent('error')
  onError(error: Error): void {
    this.logger.error(`Worker error: ${describeError(error)}`)
  }
}
