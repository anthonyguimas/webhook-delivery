import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { EnvConfig } from '../../config/env.config'
import type { AttemptResult, ClaimedDelivery } from './deliveries.repository'

@Injectable()
export class DeliverySender {
  constructor(private readonly config: ConfigService<EnvConfig, true>) {}

  async send({ url, event }: ClaimedDelivery): Promise<AttemptResult> {
    const body = Buffer.from(
      JSON.stringify({
        id: event.id,
        type: event.type,
        created_at: event.createdAt,
        data: event.payload,
      }),
    )
    const signal = AbortSignal.timeout(this.config.get('DELIVERY_TIMEOUT_MS', { infer: true }))
    const startedAt = performance.now()
    const response = await this.post(new URL(url), body, signal).then(
      (statusCode) => ({ statusCode, error: null }),
      (error: NodeJS.ErrnoException) => ({
        statusCode: null,
        error: signal.aborted ? 'TIMEOUT' : (error.code ?? error.message),
      }),
    )

    return { ...response, durationMs: Math.round(performance.now() - startedAt) }
  }

  private post(url: URL, body: Buffer, signal: AbortSignal): Promise<number | null> {
    const request = url.protocol === 'https:' ? httpsRequest : httpRequest

    return new Promise((resolve, reject) => {
      request(url, {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json', 'content-length': body.length },
      })
        .on('response', (response) => {
          resolve(response.statusCode ?? null)
          response.destroy()
        })
        .on('error', reject)
        .end(body)
    })
  }
}
