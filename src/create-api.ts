import type { NestApplicationOptions } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { ApiModule } from './api.module'

export function createApi(options?: NestApplicationOptions): Promise<NestExpressApplication> {
  return NestFactory.create<NestExpressApplication>(ApiModule, { ...options, rawBody: true })
}
