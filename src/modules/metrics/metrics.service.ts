import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { EnvConfig } from '../../config/env.config'
import type { Delivery } from '../deliveries/deliveries.repository'
import { MetricsRepository, type Percentiles } from './metrics.repository'

interface Metric {
  name: string
  help: string
  samples: { label?: string; value: number }[]
}

@Injectable()
export class MetricsService {
  constructor(
    private readonly repository: MetricsRepository,
    private readonly config: ConfigService<EnvConfig, true>,
  ) {}

  async render(): Promise<string> {
    const statuses: Delivery['status'][] = ['pending', 'processing', 'failed']
    const windowMs = this.config.get('METRICS_WINDOW_MS', { infer: true })
    const [totals, oldestDueAgeSeconds, attempts] = await Promise.all([
      this.repository.countByStatus(statuses),
      this.repository.findOldestDueAgeSeconds(),
      this.repository.summarizeAttempts(windowMs),
    ])
    const window = `in the last ${windowMs / 1000} seconds`
    const metrics: Metric[] = [
      {
        name: 'webhook_deliveries',
        help: 'Deliveries that have not succeeded, by status.',
        samples: statuses.map((status) => ({
          label: `status="${status}"`,
          value: totals.get(status) ?? 0,
        })),
      },
      {
        name: 'webhook_oldest_due_delivery_age_seconds',
        help: 'How long the oldest due delivery has been waiting to be claimed.',
        samples: [{ value: oldestDueAgeSeconds }],
      },
      {
        name: 'webhook_recent_attempts',
        help: `Attempts started ${window}, by result.`,
        samples: (['succeeded', 'rejected', 'unreachable', 'unfinished'] as const).map(
          (result) => ({ label: `result="${result}"`, value: attempts?.[result] ?? 0 }),
        ),
      },
      {
        name: 'webhook_recent_attempt_duration_seconds',
        help: `Duration percentiles of attempts started ${window}.`,
        samples: this.toSamples(attempts?.durationSeconds),
      },
      {
        name: 'webhook_recent_first_attempt_delay_seconds',
        help: `Percentiles of the time between accepting an event and its first attempt, ${window}.`,
        samples: this.toSamples(attempts?.firstAttemptDelaySeconds),
      },
    ]

    return metrics.map((metric) => this.format(metric)).join('')
  }

  private toSamples(percentiles: Percentiles = null): Metric['samples'] {
    if (!percentiles) {
      return []
    }

    const [p50, p95, p99] = percentiles

    return [
      { label: 'percentile="50"', value: p50 },
      { label: 'percentile="95"', value: p95 },
      { label: 'percentile="99"', value: p99 },
    ]
  }

  private format({ name, help, samples }: Metric): string {
    const lines = samples.map(({ label, value }) => `${name}${label ? `{${label}}` : ''} ${value}`)

    return `${[`# HELP ${name} ${help}`, `# TYPE ${name} gauge`, ...lines].join('\n')}\n`
  }
}
