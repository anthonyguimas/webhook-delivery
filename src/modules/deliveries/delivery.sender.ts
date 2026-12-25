import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { Injectable } from '@nestjs/common'
import type { AttemptResult, ClaimedDelivery } from './deliveries.repository'

@Injectable()
export class DeliverySender {
  async send({ url, event }: ClaimedDelivery): Promise<AttemptResult> {
    const body = Buffer.from(
      JSON.stringify({
        id: event.id,
        type: event.type,
        created_at: event.createdAt,
        data: event.payload,
      }),
    )
    const startedAt = performance.now()
    const outcome = await this.post(new URL(url), body).then(
      (statusCode) => ({ statusCode, error: null }),
      (error: NodeJS.ErrnoException) => ({ statusCode: null, error: error.code ?? error.message }),
    )

    return { ...outcome, durationMs: Math.round(performance.now() - startedAt) }
  }

  private post(url: URL, body: Buffer): Promise<number | null> {
    const request = url.protocol === 'https:' ? httpsRequest : httpRequest

    return new Promise((resolve, reject) => {
      request(url, {
        method: 'POST',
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
