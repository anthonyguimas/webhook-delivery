import { randomUUID } from 'node:crypto'
import { ConflictException, NotFoundException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres'
import { clearTables, createTestPool } from '../../../test/test-database'
import { deliveries, endpoints, events } from '../../database/schema'
import { DeliveriesRepository } from '../deliveries/deliveries.repository'
import { EventsRepository } from './events.repository'
import { EventsService } from './events.service'

describe('EventsService', () => {
  const pool = createTestPool()
  const database = drizzle(pool)
  const input = { type: 'order.created', payload: { order_id: 42 } }
  let service: EventsService
  let deliveriesRepository: DeliveriesRepository

  async function createEndpoint(eventTypes: string[], isActive = true): Promise<string> {
    const id = randomUUID()

    await database.insert(endpoints).values({
      id,
      url: 'https://example.com/hooks',
      eventTypes,
      secretCiphertext: 'ciphertext',
      isActive,
    })

    return id
  }

  beforeEach(async () => {
    await clearTables(pool)

    const module = await Test.createTestingModule({
      providers: [
        EventsService,
        EventsRepository,
        DeliveriesRepository,
        { provide: NodePgDatabase, useValue: database },
      ],
    }).compile()

    service = module.get(EventsService)
    deliveriesRepository = module.get(DeliveriesRepository)
  })

  afterEach(() => jest.restoreAllMocks())
  afterAll(() => pool.end())

  it('creates one pending delivery per active endpoint subscribed to the exact type', async () => {
    const subscribedIds = [
      await createEndpoint(['order.created']),
      await createEndpoint(['order.paid', 'order.created']),
    ]

    await createEndpoint(['order.created'], false)
    await createEndpoint(['order.paid'])
    await createEndpoint(['order'])
    await createEndpoint(['order.created.v2'])

    const { id } = await service.create(input)
    const event = await service.findById(id)

    expect(event).toMatchObject({ id, type: input.type, payload: input.payload })
    expect(event.deliveries.map((delivery) => delivery.endpoint_id).sort()).toEqual(
      subscribedIds.sort(),
    )
    expect(event.deliveries).toEqual(
      subscribedIds.map(() => expect.objectContaining({ status: 'pending', attempt_count: 0 })),
    )
  })

  it('stores the event when no endpoint is subscribed', async () => {
    const { id } = await service.create(input)

    expect(await service.findById(id)).toMatchObject({ id, deliveries: [] })
  })

  it('rolls back the event and its deliveries when the transaction fails', async () => {
    const createForSubscribers =
      deliveriesRepository.createForSubscribers.bind(deliveriesRepository)

    await createEndpoint([input.type])
    jest
      .spyOn(deliveriesRepository, 'createForSubscribers')
      .mockImplementation(async (event, executor) => {
        await createForSubscribers(event, executor)
        throw new Error('connection lost')
      })

    await expect(service.create(input)).rejects.toThrow('connection lost')
    expect(await database.$count(events)).toBe(0)
    expect(await database.$count(deliveries)).toBe(0)
  })

  it('rejects an unknown event', async () => {
    await expect(service.findById(randomUUID())).rejects.toThrow(NotFoundException)
  })

  it('returns the original event when the same request is repeated', async () => {
    const idempotency = { key: 'key-1', rawBody: Buffer.from('{"n":1}') }

    await createEndpoint([input.type])

    const original = await service.create(input, idempotency)

    expect(await service.create(input, idempotency)).toEqual(original)
    expect(await database.$count(events)).toBe(1)
    expect(await database.$count(deliveries)).toBe(1)
  })

  it('rejects a reused key with a different body', async () => {
    await service.create(input, { key: 'key-1', rawBody: Buffer.from('{"n":1}') })

    await expect(
      service.create(input, { key: 'key-1', rawBody: Buffer.from('{"n":2}') }),
    ).rejects.toThrow(ConflictException)
    expect(await database.$count(events)).toBe(1)
  })

  it('creates a single event for simultaneous requests with the same key', async () => {
    const idempotency = { key: 'key-1', rawBody: Buffer.from('{"n":1}') }

    await createEndpoint([input.type])

    const responses = await Promise.all(
      Array.from({ length: 10 }, () => service.create(input, idempotency)),
    )

    expect(new Set(responses.map(({ id }) => id)).size).toBe(1)
    expect(await database.$count(events)).toBe(1)
    expect(await database.$count(deliveries)).toBe(1)
  })

  it('creates separate events when no key is sent', async () => {
    await service.create(input)
    await service.create(input)

    expect(await database.$count(events)).toBe(2)
  })
})
