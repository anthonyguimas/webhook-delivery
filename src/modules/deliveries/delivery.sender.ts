import { request as httpRequest, type RequestOptions } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { EnvConfig } from '../../config/env.config'
import { AddressGuardService } from '../endpoints/address-guard.service'
import { SecretCipherService } from '../endpoints/secret-cipher.service'
import type { AttemptResult, StartedDelivery } from './deliveries.repository'
import { signWebhook } from './webhook-signer'

@Injectable()
export class DeliverySender {
  constructor(
    private readonly config: ConfigService<EnvConfig, true>,
    private readonly secretCipher: SecretCipherService,
    private readonly addressGuard: AddressGuardService,
  ) {}

  async send(delivery: StartedDelivery): Promise<AttemptResult> {
    const signal = AbortSignal.timeout(this.config.get('DELIVERY_TIMEOUT_MS', { infer: true }))
    const startedAt = performance.now()
    const response = await this.deliver(delivery, signal).then(
      (statusCode) => ({ statusCode, error: null }),
      (error: NodeJS.ErrnoException) => ({
        statusCode: null,
        error: signal.aborted ? 'TIMEOUT' : (error.code ?? error.message),
      }),
    )

    return { ...response, durationMs: Math.round(performance.now() - startedAt) }
  }

  private async deliver(
    { url, event, secretCiphertext }: StartedDelivery,
    signal: AbortSignal,
  ): Promise<number | null> {
    const body = Buffer.from(
      JSON.stringify({
        id: event.id,
        type: event.type,
        created_at: event.createdAt,
        data: event.payload,
      }),
    )
    const timestamp = Math.floor(Date.now() / 1000)
    const secret = this.secretCipher.decrypt(secretCiphertext)
    const headers = {
      'content-type': 'application/json',
      'content-length': body.length,
      'webhook-id': event.id,
      'webhook-timestamp': timestamp,
      'webhook-signature': signWebhook(secret, { id: event.id, timestamp, body }),
    }

    const target = new URL(url)

    this.addressGuard.assertLiteralAllowed(target)

    return this.post(target, body, { headers, signal, lookup: this.addressGuard.lookup })
  }

  private post(url: URL, body: Buffer, options: RequestOptions): Promise<number | null> {
    const request = url.protocol === 'https:' ? httpsRequest : httpRequest

    return new Promise((resolve, reject) => {
      request(url, { ...options, method: 'POST' })
        .on('response', (response) => {
          resolve(response.statusCode ?? null)
          response.destroy()
        })
        .on('upgrade', (response, socket) => {
          resolve(response.statusCode ?? null)
          socket.destroy()
        })
        .on('error', reject)
        .end(body)
    })
  }
}
