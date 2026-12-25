import { createHash, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Reflector } from '@nestjs/core'
import type { EnvConfig } from '../config/env.config'
import { Public } from './public.decorator'

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly config: ConfigService<EnvConfig, true>,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride(Public, [
      context.getHandler(),
      context.getClass(),
    ])

    if (isPublic || this.hasValidKey(context.switchToHttp().getRequest<IncomingMessage>())) {
      return true
    }

    throw new UnauthorizedException('Missing or invalid API key')
  }

  private hasValidKey({ headers }: IncomingMessage): boolean {
    const [, apiKey] = headers.authorization?.match(/^Bearer (\S+)$/i) ?? []

    if (!apiKey) {
      return false
    }

    const expectedHash = Buffer.from(this.config.get('API_KEY_HASH', { infer: true }), 'hex')

    return timingSafeEqual(createHash('sha256').update(apiKey).digest(), expectedHash)
  }
}
