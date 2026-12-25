import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { EnvConfig } from '../../config/env.config'
import { BLOCKED_ADDRESS } from '../../consts'
import type { AttemptResult, DeliveryOutcome } from './deliveries.repository'

@Injectable()
export class RetryPolicyService {
  constructor(private readonly config: ConfigService<EnvConfig, true>) {}

  decide({ statusCode, error }: AttemptResult, previousAttempts: number): DeliveryOutcome {
    if (statusCode !== null && this.isBetween(statusCode, 200, 299)) {
      return { status: 'succeeded' }
    }

    const delayMs = this.config.get('RETRY_DELAYS_MS', { infer: true })[previousAttempts]

    if (delayMs === undefined || error === BLOCKED_ADDRESS || !this.isRetryable(statusCode)) {
      return { status: 'failed' }
    }

    return { status: 'pending', retryInMs: this.addJitter(delayMs) }
  }

  private isRetryable(statusCode: number | null): boolean {
    return (
      statusCode === null ||
      statusCode === 408 ||
      statusCode === 429 ||
      this.isBetween(statusCode, 500, 599)
    )
  }

  private isBetween(value: number, minimum: number, maximum: number): boolean {
    return value >= minimum && value <= maximum
  }

  private addJitter(delayMs: number): number {
    const jitterRatio = this.config.get('RETRY_JITTER_RATIO', { infer: true })

    return Math.round(delayMs * (1 + Math.random() * jitterRatio))
  }
}
