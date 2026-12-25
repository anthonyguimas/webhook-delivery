import { randomBytes } from 'node:crypto'
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { AddressGuardService } from './address-guard.service'
import { type Endpoint, EndpointsRepository } from './endpoints.repository'
import type { CreateEndpointInput, UpdateEndpointInput } from './endpoints.schema'
import { SecretCipherService } from './secret-cipher.service'

export interface EndpointResponse {
  id: string
  url: string
  event_types: string[]
  is_active: boolean
  created_at: Date
}

export interface CreatedEndpointResponse extends EndpointResponse {
  secret: string
}

@Injectable()
export class EndpointsService {
  constructor(
    private readonly repository: EndpointsRepository,
    private readonly secretCipher: SecretCipherService,
    private readonly addressGuard: AddressGuardService,
  ) {}

  async create(input: CreateEndpointInput): Promise<CreatedEndpointResponse> {
    await this.rejectBlockedAddress(input.url)

    const secret = `whsec_${randomBytes(32).toString('base64url')}`
    const endpoint = await this.repository.create({
      url: input.url,
      eventTypes: input.event_types,
      secretCiphertext: this.secretCipher.encrypt(secret),
    })

    return { ...this.toResponse(endpoint), secret }
  }

  async list(): Promise<EndpointResponse[]> {
    const endpoints = await this.repository.findAll()

    return endpoints.map((endpoint) => this.toResponse(endpoint))
  }

  async update(id: string, input: UpdateEndpointInput): Promise<EndpointResponse> {
    if (input.url) {
      await this.rejectBlockedAddress(input.url)
    }

    const endpoint = await this.repository.update(id, {
      url: input.url,
      eventTypes: input.event_types,
      isActive: input.is_active,
    })

    if (!endpoint) {
      throw new NotFoundException('Endpoint not found')
    }

    return this.toResponse(endpoint)
  }

  private async rejectBlockedAddress(url: string): Promise<void> {
    if (await this.addressGuard.pointsToBlockedAddress(new URL(url))) {
      throw new BadRequestException('url must not point to a private or reserved address')
    }
  }

  private toResponse(endpoint: Endpoint): EndpointResponse {
    return {
      id: endpoint.id,
      url: endpoint.url,
      event_types: endpoint.eventTypes,
      is_active: endpoint.isActive,
      created_at: endpoint.createdAt,
    }
  }
}
