import { BadRequestException, NotFoundException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { AddressGuardService } from './address-guard.service'
import { type Endpoint, EndpointsRepository, type NewEndpoint } from './endpoints.repository'
import { EndpointsService } from './endpoints.service'
import { SecretCipherService } from './secret-cipher.service'

describe('EndpointsService', () => {
  const storedEndpoint: Endpoint = {
    id: '6f1f0c1e-0d1c-4f5e-9d53-0a4c9f0f7a11',
    url: 'https://example.com/hooks',
    eventTypes: ['order.created'],
    secretCiphertext: 'stored-ciphertext',
    isActive: true,
    createdAt: new Date('2026-12-25T18:00:00.000Z'),
  }
  const publicEndpoint = {
    id: storedEndpoint.id,
    url: storedEndpoint.url,
    event_types: storedEndpoint.eventTypes,
    is_active: true,
    created_at: storedEndpoint.createdAt,
  }
  const repository = {
    create: jest.fn(async (_values: NewEndpoint) => storedEndpoint),
    findAll: jest.fn(async () => [storedEndpoint]),
    update: jest.fn(async (): Promise<Endpoint | undefined> => storedEndpoint),
  }
  const secretCipher = { encrypt: jest.fn((secret: string) => `encrypted(${secret})`) }
  const addressGuard = { pointsToBlockedAddress: jest.fn(async () => false) }
  let service: EndpointsService

  beforeEach(async () => {
    jest.clearAllMocks()

    const module = await Test.createTestingModule({
      providers: [
        EndpointsService,
        { provide: EndpointsRepository, useValue: repository },
        { provide: SecretCipherService, useValue: secretCipher },
        { provide: AddressGuardService, useValue: addressGuard },
      ],
    }).compile()

    service = module.get(EndpointsService)
  })

  it('returns the generated secret and stores only its ciphertext', async () => {
    const { secret, ...endpoint } = await service.create({
      url: storedEndpoint.url,
      event_types: storedEndpoint.eventTypes,
    })

    expect(secret).toMatch(/^whsec_[\w-]{43}$/)
    expect(endpoint).toEqual(publicEndpoint)
    expect(repository.create).toHaveBeenCalledWith({
      url: storedEndpoint.url,
      eventTypes: storedEndpoint.eventTypes,
      secretCiphertext: `encrypted(${secret})`,
    })
  })

  it('lists endpoints without the secret or its ciphertext', async () => {
    expect(await service.list()).toEqual([publicEndpoint])
  })

  it('updates only the given fields and hides the secret', async () => {
    expect(await service.update(storedEndpoint.id, { is_active: false })).toEqual(publicEndpoint)
    expect(repository.update).toHaveBeenCalledWith(storedEndpoint.id, { isActive: false })
  })

  it('rejects an unknown endpoint', async () => {
    repository.update.mockResolvedValueOnce(undefined)

    await expect(service.update(storedEndpoint.id, { is_active: false })).rejects.toThrow(
      NotFoundException,
    )
  })

  it('refuses URLs that point to a blocked address', async () => {
    const url = 'http://169.254.169.254/latest/meta-data'

    addressGuard.pointsToBlockedAddress.mockResolvedValue(true)

    await expect(service.create({ url, event_types: ['order.created'] })).rejects.toThrow(
      BadRequestException,
    )
    await expect(service.update(storedEndpoint.id, { url })).rejects.toThrow(BadRequestException)
    expect(repository.create).not.toHaveBeenCalled()
    expect(repository.update).not.toHaveBeenCalled()
  })
})
