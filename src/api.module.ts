import { Module, StandardSchemaValidationPipe } from '@nestjs/common'
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core'
import { ApiKeyGuard } from './auth/api-key.guard'
import { ConfigModule } from './config/config.module'
import { DatabaseModule } from './database/database.module'
import { DatabaseExceptionFilter } from './database/database-exception.filter'
import { EndpointsModule } from './modules/endpoints/endpoints.module'
import { EventsModule } from './modules/events/events.module'
import { HealthModule } from './modules/health/health.module'

@Module({
  imports: [ConfigModule, DatabaseModule, EndpointsModule, EventsModule, HealthModule],
  providers: [
    { provide: APP_GUARD, useClass: ApiKeyGuard },
    { provide: APP_PIPE, useClass: StandardSchemaValidationPipe },
    { provide: APP_FILTER, useClass: DatabaseExceptionFilter },
  ],
})
export class ApiModule {}
