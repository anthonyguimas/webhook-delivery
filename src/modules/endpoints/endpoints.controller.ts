import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common'
import {
  type CreateEndpointInput,
  createEndpointSchema,
  endpointIdSchema,
  type UpdateEndpointInput,
  updateEndpointSchema,
} from './endpoints.schema'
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

  @Patch(':id')
  update(
    @Param('id', { schema: endpointIdSchema }) id: string,
    @Body({ schema: updateEndpointSchema }) input: UpdateEndpointInput,
  ): Promise<EndpointResponse> {
    return this.service.update(id, input)
  }
}
