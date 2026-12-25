import { Module } from '@nestjs/common'
import { ConfigModule } from './config/config.module'
import { DatabaseModule } from './database/database.module'
import { DeliveriesModule } from './modules/deliveries/deliveries.module'
import { DeliveryProcessor } from './modules/deliveries/delivery.processor'
import { DeliveryPublisher } from './modules/deliveries/delivery.publisher'
import { DeliverySender } from './modules/deliveries/delivery.sender'
import { RetryPolicyService } from './modules/deliveries/retry-policy.service'
import { EndpointsModule } from './modules/endpoints/endpoints.module'
import { QueueModule } from './queue/queue.module'

@Module({
  imports: [ConfigModule, DatabaseModule, QueueModule, DeliveriesModule, EndpointsModule],
  providers: [DeliveryPublisher, DeliveryProcessor, DeliverySender, RetryPolicyService],
})
export class WorkerModule {}
