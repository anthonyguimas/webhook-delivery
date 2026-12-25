import { type ArgumentsHost, BadRequestException, Catch } from '@nestjs/common'
import { BaseExceptionFilter } from '@nestjs/core'
import { DrizzleQueryError } from 'drizzle-orm'
import { DatabaseError } from 'pg'

@Catch(DrizzleQueryError)
export class DatabaseExceptionFilter extends BaseExceptionFilter {
  override catch(exception: DrizzleQueryError, host: ArgumentsHost): void {
    super.catch(this.toSafeException(exception), host)
  }

  private toSafeException({ cause }: DrizzleQueryError): Error {
    if (cause instanceof DatabaseError && this.isUnstorableJson(cause)) {
      return new BadRequestException('Request contains characters that cannot be stored')
    }

    return cause ?? new Error('Database query failed')
  }

  private isUnstorableJson({ code }: DatabaseError): boolean {
    return code === '22P05' || code === '22P02'
  }
}
