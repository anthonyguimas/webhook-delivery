import { Module } from '@nestjs/common'
import { EndpointsController } from './endpoints.controller'
import { EndpointsRepository } from './endpoints.repository'
import { EndpointsService } from './endpoints.service'
import { SecretCipherService } from './secret-cipher.service'

@Module({
  controllers: [EndpointsController],
  providers: [EndpointsRepository, EndpointsService, SecretCipherService],
  exports: [SecretCipherService],
})
export class EndpointsModule {}
