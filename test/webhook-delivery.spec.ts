import { once } from 'node:events'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { buffer } from 'node:stream/consumers'
import { setTimeout as sleep } from 'node:timers/promises'
import type { INestApplication } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { createApi } from '../src/create-api'
import { deliveries } from '../src/database/schema'
import type { DeliveryPageResponse } from '../src/modules/deliveries/deliveries.service'
import { signWebhook } from '../src/modules/deliveries/webhook-signer'
import type { CreatedEndpointResponse } from '../src/modules/endpoints/endpoints.service'
import type { AcceptedEventResponse, EventResponse } from '../src/modules/events/events.service'
import { WorkerModule } from '../src/worker.module'
import { clearTables, createTestPool } from './test-database'

interface ReceivedRequest {
  path: string
  isOpen: () => boolean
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

  function request(
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
    method = body ? 'POST' : 'GET',
  ) {
    return fetch(`${apiUrl}${path}`, {
      method,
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

  async function waitUntil(isReady: () => boolean): Promise<void> {
    const deadline = Date.now() + 4000

    while (!isReady()) {
      if (Date.now() > deadline) {
        throw new Error('The expected state was not reached in time')
      }

      await sleep(5)
    }
  }

  function areFinished({ deliveries }: EventResponse): boolean {
    return deliveries.every(({ status }) => status === 'succeeded' || status === 'failed')
  }

  beforeAll(async () => {
    receiver = createServer(async (incoming, response) => {
      const body = await buffer(incoming)
      const statusCode = respond({
        path: incoming.url ?? '',
        isOpen: () => !incoming.socket.destroyed,
        headers: incoming.headers,
        body,
      })

      if (statusCode !== null) {
        response.writeHead(statusCode).end()
      }
    }).listen(0, '127.0.0.1')
    await once(receiver, 'listening')
    receiverUrl = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}`

    api = await createApi({ logger: false })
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

  it('delivers the payload without dropping any key', async () => {
    const payload = JSON.parse(
      '{"constructor":"Ferrari","prototype":"SF-26","nested":{"constructor":1,"__proto__":{"a":1}}}',
    )

    await createEndpoint('/hooks')

    const response = await request('/events', { type: 'order.created', payload })
    const { id } = (await response.json()) as AcceptedEventResponse

    await waitForDeliveries(id, areFinished)

    const received = respond.mock.calls[0]?.[0].body.toString() ?? '{}'

    expect(Object.entries(JSON.parse(received).data).sort()).toEqual(Object.entries(payload).sort())
    expect(received).toContain('"__proto__":{"a":1}')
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
    const hangingRequests: ReceivedRequest[] = []
    const wasHanging: (boolean | undefined)[] = []

    respond.mockImplementation((received) => {
      if (received.path === '/hanging') {
        hangingRequests.push(received)
        return null
      }

      wasHanging.push(hangingRequests[0]?.isOpen())
      return 200
    })
    await createEndpoint('/hanging')

    const hangingEventId = await createEvent()

    await waitUntil(() => hangingRequests.length > 0)
    await createEndpoint('/healthy')

    const eventId = await createEvent()

    await waitForDeliveries(eventId, ({ deliveries }) =>
      deliveries.some(({ status }) => status === 'succeeded'),
    )

    expect(wasHanging).toEqual([true])
    await waitForDeliveries(hangingEventId, areFinished)
    await waitForDeliveries(eventId, areFinished)
  })

  it('keeps delivering to others while one endpoint has more slow deliveries than slots', async () => {
    const hangingRequests: ReceivedRequest[] = []
    let openAtHealthyDelivery = 0

    respond.mockImplementation((received) => {
      if (received.path === '/hanging') {
        hangingRequests.push(received)
        return null
      }

      openAtHealthyDelivery = hangingRequests.filter(({ isOpen }) => isOpen()).length
      return 200
    })
    await createEndpoint('/hanging')
    await Promise.all(Array.from({ length: 12 }, createEvent))
    await waitUntil(() => hangingRequests.length >= 3)

    const healthy = await createEndpoint('/healthy')
    const event = await waitForDeliveries(await createEvent(), ({ deliveries }) =>
      deliveries.some(({ status }) => status === 'succeeded'),
    )

    expect(event.deliveries).toContainEqual(
      expect.objectContaining({ endpoint_id: healthy.id, status: 'succeeded' }),
    )
    expect(openAtHealthyDelivery).toBe(3)
  })

  it('resumes a delivery whose lock expired while it was being sent', async () => {
    respond.mockReturnValueOnce(null)
    await createEndpoint('/hooks')

    const eventId = await createEvent()

    await waitUntil(() => respond.mock.calls.length === 1)
    await database
      .update(deliveries)
      .set({ lockedUntil: new Date(0) })
      .where(eq(deliveries.eventId, eventId))

    const event = await waitForDeliveries(eventId, areFinished)

    expect(event.deliveries).toEqual([
      expect.objectContaining({ status: 'succeeded', attempt_count: 2 }),
    ])
    expect(respond).toHaveBeenCalledTimes(2)
  })

  it('stops delivering to a deactivated endpoint', async () => {
    const { id } = await createEndpoint('/hooks')
    const response = await request(`/endpoints/${id}`, { is_active: false }, {}, 'PATCH')
    const event = await waitForDeliveries(await createEvent(), areFinished)

    expect(await response.json()).toMatchObject({ id, is_active: false })
    expect(event.deliveries).toEqual([])
  })

  it('lists a failed delivery and sends it again on request', async () => {
    respond.mockReturnValueOnce(404)
    await createEndpoint('/hooks')

    const eventId = await createEvent()

    await waitForDeliveries(eventId, areFinished)

    const { data } = (await (
      await request('/deliveries?status=failed')
    ).json()) as DeliveryPageResponse

    expect(data).toEqual([expect.objectContaining({ event_id: eventId, status: 'failed' })])

    const retry = await request(`/deliveries/${data[0]?.id}/retry`, undefined, {}, 'POST')
    const event = await waitForDeliveries(eventId, areFinished)

    expect(retry.status).toBe(202)
    expect(event.deliveries).toEqual([
      expect.objectContaining({ status: 'succeeded', attempt_count: 1 }),
    ])
  })

  it.each([
    ['/deliveries?status=unknown', 'GET', 400],
    ['/deliveries', 'GET', 400],
    ['/deliveries/not-an-id/retry', 'POST', 400],
    ['/deliveries/6f1f0c1e-0d1c-4f5e-9d53-0a4c9f0f7a11/retry', 'POST', 404],
    ['/events/6f1f0c1e-0d1c-4f5e-9d53-0a4c9f0f7a11', 'GET', 404],
  ])('answers %s %s with %i', async (path, method, status) => {
    expect((await request(path, undefined, {}, method)).status).toBe(status)
  })

  it('accepts only JSON bodies', async () => {
    const response = await fetch(`${apiUrl}/events`, {
      method: 'POST',
      headers: { authorization: 'Bearer integration-key' },
      body: new URLSearchParams({ type: 'order.created', 'payload[order_id]': '42' }),
    })

    expect(response.status).toBe(400)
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

  it('exposes metrics as plain text to authenticated clients', async () => {
    await createEndpoint('/hooks')
    await waitForDeliveries(await createEvent(), areFinished)

    const response = await request('/metrics')

    expect(response.headers.get('content-type')).toBe('text/plain; version=0.0.4; charset=utf-8')
    expect(await response.text()).toContain('webhook_recent_attempts{result="succeeded"} 1\n')
  })

  it('requires the API key everywhere except health', async () => {
    const withoutKey = { authorization: '' }

    expect((await request('/endpoints', undefined, withoutKey)).status).toBe(401)
    expect((await request('/metrics', undefined, withoutKey)).status).toBe(401)
    expect((await request('/health', undefined, withoutKey)).status).toBe(200)
  })
})
