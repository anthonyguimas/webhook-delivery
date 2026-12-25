import { type ArgumentsHost, Catch } from '@nestjs/common'
import { BaseExceptionFilter } from '@nestjs/core'
import { DrizzleQueryError } from 'drizzle-orm'

@Catch(DrizzleQueryError)
export class DatabaseExceptionFilter extends BaseExceptionFilter {
  override catch(exception: DrizzleQueryError, host: ArgumentsHost): void {
    super.catch(exception.cause ?? new Error('Database query failed'), host)
  }
}
