import { Module } from '@nestjs/common'
import { AddressGuardService } from './address-guard.service'
import { EndpointsController } from './endpoints.controller'
import { EndpointsRepository } from './endpoints.repository'
import { EndpointsService } from './endpoints.service'
import { SecretCipherService } from './secret-cipher.service'

@Module({
  controllers: [EndpointsController],
  providers: [AddressGuardService, EndpointsRepository, EndpointsService, SecretCipherService],
  exports: [AddressGuardService, SecretCipherService],
})
export class EndpointsModule {}
