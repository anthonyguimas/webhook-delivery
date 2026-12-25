import { once } from 'node:events'
import { createServer, type RequestListener, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { text } from 'node:stream/consumers'
import { stubConfig } from '../../../test/stub-config'
import { testEvent } from '../../../test/test-data'
import { DeliverySender } from './delivery.sender'

describe('DeliverySender', () => {
  const sender = new DeliverySender(stubConfig({ DELIVERY_TIMEOUT_MS: 200 }))
  const handleRequest = jest.fn<void, Parameters<RequestListener>>()
  let server: Server
  let url: string

  function send(path = '/hooks') {
    return sender.send({ id: 'delivery', attemptCount: 0, url: `${url}${path}`, event: testEvent })
  }

  beforeEach(async () => {
    server = createServer(handleRequest).listen(0, '127.0.0.1')
    await once(server, 'listening')
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterEach(async () => {
    handleRequest.mockReset()
    server.closeAllConnections()

    if (server.listening) {
      server.close()
      await once(server, 'close')
    }
  })

  it('posts the event as JSON', async () => {
    const received = new Promise((resolve) => {
      handleRequest.mockImplementation(async (request, response) => {
        const body = await text(request)

        response.writeHead(204).end()
        resolve({
          method: request.method,
          path: request.url,
          contentType: request.headers['content-type'],
          contentLength: Number(request.headers['content-length']) === Buffer.byteLength(body),
          body: JSON.parse(body),
        })
      })
    })

    expect(await send()).toEqual({ statusCode: 204, error: null, durationMs: expect.any(Number) })
    expect(await received).toEqual({
      method: 'POST',
      path: '/hooks',
      contentType: 'application/json',
      contentLength: true,
      body: {
        id: testEvent.id,
        type: testEvent.type,
        created_at: '2026-12-25T18:00:00.000Z',
        data: testEvent.payload,
      },
    })
  })

  it('does not follow redirects', async () => {
    handleRequest.mockImplementation((_request, response) => {
      response.writeHead(302, { location: `${url}/redirected` }).end()
    })

    expect(await send()).toMatchObject({ statusCode: 302, error: null })
    expect(handleRequest).toHaveBeenCalledTimes(1)
  })

  it('reports network errors', async () => {
    server.close()
    await once(server, 'close')

    expect(await send()).toMatchObject({ statusCode: null, error: 'ECONNREFUSED' })
  })

  it('gives up when the endpoint does not answer in time', async () => {
    handleRequest.mockImplementation(() => undefined)

    const result = await send()

    expect(result).toMatchObject({ statusCode: null, error: 'TIMEOUT' })
    expect(result.durationMs).toBeGreaterThanOrEqual(190)
  })
})
