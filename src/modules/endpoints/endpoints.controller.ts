import { Body, Controller, Get, Post } from '@nestjs/common'
import { type CreateEndpointInput, createEndpointSchema } from './endpoints.schema'
import {
  type CreatedEndpointResponse,
  type EndpointResponse,
  EndpointsService,
} from './endpoints.service'

@Controller('endpoints')
export class EndpointsController {
  constructor(private readonly service: EndpointsService) {}

  @Post()
  create(
    @Body({ schema: createEndpointSchema }) input: CreateEndpointInput,
  ): Promise<CreatedEndpointResponse> {
    return this.service.create(input)
  }

  @Get()
  list(): Promise<EndpointResponse[]> {
    return this.service.list()
  }
}
