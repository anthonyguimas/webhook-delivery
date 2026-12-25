import type { IncomingMessage } from 'node:http'
import {
  BadRequestException,
  createParamDecorator,
  type ExecutionContext,
  type RawBodyRequest,
} from '@nestjs/common'

export interface IdempotencyInput {
  key: string
  rawBody: Buffer
}

export function readIdempotency(
  request: Pick<RawBodyRequest<IncomingMessage>, 'headers' | 'rawBody'>,
): IdempotencyInput | undefined {
  const key = request.headers['idempotency-key']

  if (key === undefined) {
    return undefined
  }

  if (typeof key !== 'string' || key.length === 0 || key.length > 255) {
    throw new BadRequestException('Idempotency-Key must have between 1 and 255 characters')
  }

  return { key, rawBody: request.rawBody ?? Buffer.alloc(0) }
}

export const Idempotency = createParamDecorator((_data: unknown, context: ExecutionContext) =>
  readIdempotency(context.switchToHttp().getRequest()),
)
