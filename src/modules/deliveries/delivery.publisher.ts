import { setTimeout as sleep } from 'node:timers/promises'
import { InjectQueue } from '@nestjs/bullmq'
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Queue } from 'bullmq'
import type { EnvConfig } from '../../config/env.config'
import { DELIVERY_QUEUE } from '../../consts'
import { describeError } from '../../database/describe-error'
import { DeliveriesRepository } from './deliveries.repository'

export interface DeliveryJob {
  deliveryId: string
}

@Injectable()
export class DeliveryPublisher implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(DeliveryPublisher.name)
  private readonly shutdown = new AbortController()
  private running = Promise.resolve()

  constructor(
    @InjectQueue(DELIVERY_QUEUE) private readonly queue: Queue<DeliveryJob>,
    private readonly repository: DeliveriesRepository,
    private readonly config: ConfigService<EnvConfig, true>,
  ) {}

  onApplicationBootstrap(): void {
    this.queue.on('error', (error) => this.logger.error(`Queue error: ${describeError(error)}`))
    this.running = this.run()
  }

  async onModuleDestroy(): Promise<void> {
    this.shutdown.abort()
    await this.running
  }

  async publishDue(): Promise<void> {
    const capacity = this.config.get('QUEUE_CAPACITY', { infer: true })
    const available = capacity - (await this.queue.getWaitingCount())

    if (available <= 0) {
      return
    }

    const lockMs = this.config.get('DELIVERY_LOCK_MS', { infer: true })
    const deliveryIds = await this.repository.claimDue(available, lockMs)

    await this.queue.addBulk(
      deliveryIds.map((deliveryId) => ({ name: DELIVERY_QUEUE, data: { deliveryId } })),
    )
  }

  async releaseExpired(): Promise<void> {
    const releasedCount = await this.repository.releaseExpired()

    if (releasedCount > 0) {
      this.logger.warn(`Released ${releasedCount} deliveries with an expired lock`)
    }
  }

  private async run(): Promise<void> {
    const { signal } = this.shutdown
    const intervalMs = this.config.get('PUBLISHER_INTERVAL_MS', { infer: true })

    while (!signal.aborted) {
      try {
        await this.releaseExpired()
        await this.publishDue()
      } catch (error) {
        this.logger.error(`Publishing failed: ${describeError(error)}`)
      }

      await sleep(intervalMs, undefined, { signal }).catch(() => undefined)
    }
  }
}
