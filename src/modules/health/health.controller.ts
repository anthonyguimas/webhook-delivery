import { Controller, Get, ServiceUnavailableException } from '@nestjs/common'
import { Public } from '../../auth/public.decorator'
import { type HealthResponse, HealthService } from './health.service'

@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly service: HealthService) {}

  @Get()
  async check(): Promise<HealthResponse> {
    const health = await this.service.check()

    if (health.postgres === 'down') {
      throw new ServiceUnavailableException(health)
    }

    return health
  }
}
