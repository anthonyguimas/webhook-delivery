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
import { DeliveriesRepository, type DeliveryClaim } from './deliveries.repository'

@Injectable()
export class DeliveryPublisher implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(DeliveryPublisher.name)
  private pause = new AbortController()
  private isStopping = false
  private running = Promise.resolve()

  constructor(
    @InjectQueue(DELIVERY_QUEUE) private readonly queue: Queue<DeliveryClaim>,
    private readonly repository: DeliveriesRepository,
    private readonly config: ConfigService<EnvConfig, true>,
  ) {}

  onApplicationBootstrap(): void {
    this.queue.on('error', (error) => this.logger.error(`Queue error: ${describeError(error)}`))
    this.running = this.run()
  }

  async onModuleDestroy(): Promise<void> {
    this.isStopping = true
    this.wakeUp()
    await this.running
  }

  wakeUp(): void {
    this.pause.abort()
  }

  async publishDue(): Promise<void> {
    const capacity = this.config.get('QUEUE_CAPACITY', { infer: true })
    const available = capacity - (await this.queue.getWaitingCount())

    if (available <= 0) {
      return
    }

    const claims = await this.repository.claimDue({
      limit: available,
      endpointLimit: this.config.get('ENDPOINT_CONCURRENCY', { infer: true }),
      lockMs: this.config.get('DELIVERY_LOCK_MS', { infer: true }),
    })

    await this.queue.addBulk(claims.map((claim) => ({ name: DELIVERY_QUEUE, data: claim })))
  }

  async releaseExpired(): Promise<void> {
    const maxAttempts = this.config.get('RETRY_DELAYS_MS', { infer: true }).length + 1
    const releasedCount = await this.repository.releaseExpired(maxAttempts)

    if (releasedCount > 0) {
      this.logger.warn(`Released ${releasedCount} deliveries with an expired lock`)
    }
  }

  private async run(): Promise<void> {
    const intervalMs = this.config.get('PUBLISHER_INTERVAL_MS', { infer: true })

    while (!this.isStopping) {
      this.pause = new AbortController()

      try {
        await this.releaseExpired()
        await this.publishDue()
      } catch (error) {
        this.logger.error(`Publishing failed: ${describeError(error)}`)
      }

      await sleep(intervalMs, undefined, { signal: this.pause.signal }).catch(() => undefined)
    }
  }
}
