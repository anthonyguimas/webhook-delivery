import type { NestApplicationOptions } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { ApiModule } from './api.module'

export async function createApi(options?: NestApplicationOptions): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(ApiModule, {
    ...options,
    rawBody: true,
    bodyParser: false,
  })

  return app.useBodyParser('json')
}
