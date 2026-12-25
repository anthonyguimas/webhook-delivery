import { once } from 'node:events'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { buffer } from 'node:stream/consumers'
import { setTimeout as sleep } from 'node:timers/promises'
import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { ApiModule } from '../src/api.module'
import { deliveries } from '../src/database/schema'
import { signWebhook } from '../src/modules/deliveries/webhook-signer'
import type { CreatedEndpointResponse } from '../src/modules/endpoints/endpoints.service'
import type { AcceptedEventResponse, EventResponse } from '../src/modules/events/events.service'
import { WorkerModule } from '../src/worker.module'
import { clearTables, createTestPool } from './test-database'

interface ReceivedRequest {
  path: string
  headers: IncomingHttpHeaders
  body: Buffer
}

describe('Webhook delivery', () => {
  const pool = createTestPool()
  const database = drizzle(pool)
  const respond = jest.fn<number | null, [ReceivedRequest]>()
  let api: INestApplication
  let worker: TestingModule
  let receiver: Server
  let apiUrl: string
  let receiverUrl: string

  function request(path: string, body?: unknown, headers: Record<string, string> = {}) {
    return fetch(`${apiUrl}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        authorization: 'Bearer integration-key',
        'content-type': 'application/json',
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    })
  }

  async function createEndpoint(path: string): Promise<CreatedEndpointResponse> {
    const response = await request('/endpoints', {
      url: `${receiverUrl}${path}`,
      event_types: ['order.created'],
    })

    return (await response.json()) as CreatedEndpointResponse
  }

  async function createEvent(): Promise<string> {
    const response = await request('/events', { type: 'order.created', payload: { order_id: 42 } })

    return ((await response.json()) as AcceptedEventResponse).id
  }

  async function waitForDeliveries(
    eventId: string,
    isReady: (event: EventResponse) => boolean,
  ): Promise<EventResponse> {
    const deadline = Date.now() + 4000

    while (Date.now() < deadline) {
      const event = (await (await request(`/events/${eventId}`)).json()) as EventResponse

      if (isReady(event)) {
        return event
      }

      await sleep(25)
    }

    throw new Error('Deliveries did not reach the expected state in time')
  }

  function areFinished({ deliveries }: EventResponse): boolean {
    return deliveries.every(({ status }) => status === 'succeeded' || status === 'failed')
  }

  beforeAll(async () => {
    receiver = createServer(async (incoming, response) => {
      const body = await buffer(incoming)
      const statusCode = respond({ path: incoming.url ?? '', headers: incoming.headers, body })

      if (statusCode !== null) {
        response.writeHead(statusCode).end()
      }
    }).listen(0, '127.0.0.1')
    await once(receiver, 'listening')
    receiverUrl = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}`

    const apiModule = await Test.createTestingModule({ imports: [ApiModule] }).compile()

    api = apiModule.createNestApplication({ rawBody: true, logger: false })
    await api.listen(0, '127.0.0.1')
    apiUrl = await api.getUrl()
    worker = await Test.createTestingModule({ imports: [WorkerModule] })
      .setLogger(false as never)
      .compile()
    await worker.init()
  })

  beforeEach(async () => {
    respond.mockReset().mockReturnValue(200)
    await clearTables(pool)
  })

  afterAll(async () => {
    receiver.closeAllConnections()
    receiver.close()
    await Promise.all([worker.close(), api.close(), pool.end()])
  })

  it('delivers an event signed with the secret returned at registration', async () => {
    const { secret } = await createEndpoint('/hooks')
    const eventId = await createEvent()
    const event = await waitForDeliveries(eventId, areFinished)
    const [received] = respond.mock.calls[0] ?? []

    if (!received) {
      throw new Error('No request was received')
    }

    const timestamp = Number(received.headers['webhook-timestamp'])

    expect(event.deliveries).toEqual([
      expect.objectContaining({ status: 'succeeded', attempt_count: 1 }),
    ])
    expect(JSON.parse(received.body.toString())).toEqual({
      id: eventId,
      type: 'order.created',
      created_at: event.created_at,
      data: { order_id: 42 },
    })
    expect(received.headers['webhook-signature']).toBe(
      signWebhook(secret, { id: eventId, timestamp, body: received.body }),
    )
  })

  it('delivers on the third attempt with the same Webhook-Id', async () => {
    respond.mockReturnValueOnce(503).mockReturnValueOnce(503)
    await createEndpoint('/hooks')

    const eventId = await createEvent()
    const event = await waitForDeliveries(eventId, areFinished)

    expect(event.deliveries).toEqual([
      expect.objectContaining({ status: 'succeeded', attempt_count: 3 }),
    ])
    expect(respond.mock.calls.map(([{ headers }]) => headers['webhook-id'])).toEqual([
      eventId,
      eventId,
      eventId,
    ])
  })

  it('does not retry a 404', async () => {
    respond.mockReturnValue(404)
    await createEndpoint('/hooks')

    const event = await waitForDeliveries(await createEvent(), areFinished)

    expect(event.deliveries).toEqual([
      expect.objectContaining({ status: 'failed', attempt_count: 1 }),
    ])
  })

  it('delivers to healthy endpoints while another one hangs', async () => {
    respond.mockImplementation(({ path }) => (path === '/hanging' ? null : 200))

    const hanging = await createEndpoint('/hanging')
    const healthy = await createEndpoint('/healthy')
    const event = await waitForDeliveries(await createEvent(), ({ deliveries }) =>
      deliveries.some(({ status }) => status === 'succeeded'),
    )
    const statusByEndpoint = new Map(
      event.deliveries.map(({ endpoint_id, status }) => [endpoint_id, status]),
    )

    expect(statusByEndpoint.get(healthy.id)).toBe('succeeded')
    expect(statusByEndpoint.get(hanging.id)).not.toBe('succeeded')
    await waitForDeliveries(event.id, areFinished)
  })

  it('resumes a delivery abandoned by a crashed worker', async () => {
    respond.mockReturnValueOnce(404)
    await createEndpoint('/hooks')

    const eventId = await createEvent()

    await waitForDeliveries(eventId, areFinished)
    await database
      .update(deliveries)
      .set({ status: 'processing', lockedUntil: new Date(0) })
      .where(eq(deliveries.eventId, eventId))

    const event = await waitForDeliveries(eventId, areFinished)

    expect(event.deliveries).toEqual([expect.objectContaining({ status: 'succeeded' })])
  })

  it('creates one event for simultaneous requests with the same Idempotency-Key', async () => {
    const event = { type: 'order.created', payload: { order_id: 42 } }
    const responses = await Promise.all(
      Array.from({ length: 10 }, () => request('/events', event, { 'idempotency-key': 'key-1' })),
    )
    const bodies = (await Promise.all(
      responses.map((response) => response.json()),
    )) as AcceptedEventResponse[]
    const conflict = await request(
      '/events',
      { ...event, payload: { order_id: 43 } },
      { 'idempotency-key': 'key-1' },
    )

    expect(new Set(responses.map(({ status }) => status))).toEqual(new Set([202]))
    expect(new Set(bodies.map(({ id }) => id)).size).toBe(1)
    expect(conflict.status).toBe(409)
  })

  it('requires the API key everywhere except health', async () => {
    const withoutKey = { authorization: '' }

    expect((await request('/endpoints', undefined, withoutKey)).status).toBe(401)
    expect((await request('/health', undefined, withoutKey)).status).toBe(200)
  })
})
