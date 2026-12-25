import { createHmac } from 'node:crypto'

export interface SignedMessage {
  id: string
  timestamp: number
  body: Buffer
}

export function signWebhook(secret: string, { id, timestamp, body }: SignedMessage): string {
  const signature = createHmac('sha256', secret)
    .update(`${id}.${timestamp}.`)
    .update(body)
    .digest('hex')

  return `v1=${signature}`
}
