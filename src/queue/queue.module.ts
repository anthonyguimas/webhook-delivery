import { BullModule } from '@nestjs/bullmq'
import { Module } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { EnvConfig } from '../config/env.config'
import { DELIVERY_QUEUE } from '../consts'

@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvConfig, true>) => ({
        connection: { url: config.get('REDIS_URL', { infer: true }) },
        defaultJobOptions: { removeOnComplete: true, removeOnFail: true },
        defaultWorkerOptions: {
          concurrency: config.get('WORKER_CONCURRENCY', { infer: true }),
          maxStalledCount: 0,
        },
      }),
    }),
    BullModule.registerQueue({ name: DELIVERY_QUEUE }),
  ],
  exports: [BullModule],
})
export class QueueModule {}
