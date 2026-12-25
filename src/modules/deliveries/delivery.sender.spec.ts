import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import {
  createServer,
  type IncomingHttpHeaders,
  type RequestListener,
  type Server,
} from 'node:http'
import type { AddressInfo } from 'node:net'
import { buffer, text } from 'node:stream/consumers'
import { stubConfig } from '../../../test/stub-config'
import { testEvent } from '../../../test/test-data'
import { AddressGuardService } from '../endpoints/address-guard.service'
import { SecretCipherService } from '../endpoints/secret-cipher.service'
import { DeliverySender } from './delivery.sender'
import { signWebhook } from './webhook-signer'

describe('DeliverySender', () => {
  const config = stubConfig({
    DELIVERY_TIMEOUT_MS: 200,
    ALLOW_LOCAL_ENDPOINTS: true,
    SECRET_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  })
  const secretCipher = new SecretCipherService(config)
  const sender = new DeliverySender(config, secretCipher, new AddressGuardService(config))
  const handleRequest = jest.fn<void, Parameters<RequestListener>>()
  let server: Server
  let url: string

  function send(path = '/hooks', secretCiphertext = secretCipher.encrypt('whsec_test')) {
    return sender.send({
      id: 'delivery',
      attemptCount: 1,
      attemptNumber: 1,
      url: `${url}${path}`,
      secretCiphertext,
      event: testEvent,
    })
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

  it('does not hang when the endpoint switches protocols', async () => {
    handleRequest.mockImplementation(({ socket }) => {
      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n',
      )
    })

    expect(await send()).toMatchObject({ statusCode: 101, error: null })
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

  it('signs exactly the bytes it sends', async () => {
    const received = new Promise<{ headers: IncomingHttpHeaders; body: Buffer }>((resolve) => {
      handleRequest.mockImplementation(async (request, response) => {
        const body = await buffer(request)

        response.end()
        resolve({ headers: request.headers, body })
      })
    })

    await send()

    const { headers, body } = await received
    const timestamp = Number(headers['webhook-timestamp'])

    expect(headers['webhook-id']).toBe(testEvent.id)
    expect(Math.abs(Date.now() / 1000 - timestamp)).toBeLessThan(5)
    expect(headers['webhook-signature']).toBe(
      signWebhook('whsec_test', { id: testEvent.id, timestamp, body }),
    )
  })

  it('reports a secret that cannot be decrypted without contacting the endpoint', async () => {
    const result = await send('/hooks', randomBytes(64).toString('base64'))

    expect(result).toMatchObject({ statusCode: null, error: expect.any(String) })
    expect(handleRequest).not.toHaveBeenCalled()
  })

  it.each(['127.0.0.1', 'localhost'])('never connects to %s by default', async (host) => {
    const strictConfig = stubConfig({ DELIVERY_TIMEOUT_MS: 200, ALLOW_LOCAL_ENDPOINTS: false })
    const strictSender = new DeliverySender(
      strictConfig,
      secretCipher,
      new AddressGuardService(strictConfig),
    )
    const result = await strictSender.send({
      id: 'delivery',
      attemptCount: 1,
      attemptNumber: 1,
      url: url.replace('127.0.0.1', host),
      secretCiphertext: secretCipher.encrypt('whsec_test'),
      event: testEvent,
    })

    expect(result).toMatchObject({ statusCode: null, error: 'BLOCKED_ADDRESS' })
    expect(handleRequest).not.toHaveBeenCalled()
  })
})
