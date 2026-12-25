import { createHash } from 'node:crypto'
import { Controller, Get, type INestApplication } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { APP_GUARD } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import { stubConfig } from '../../test/stub-config'
import { ApiKeyGuard } from './api-key.guard'
import { Public } from './public.decorator'

@Controller()
class TestController {
  @Get('private')
  readPrivate(): string {
    return 'private'
  }

  @Public()
  @Get('public')
  readPublic(): string {
    return 'public'
  }
}

describe('ApiKeyGuard', () => {
  const apiKey = 'test-api-key'
  const API_KEY_HASH = createHash('sha256').update(apiKey).digest('hex')
  let app: INestApplication

  async function getStatus(path: string, authorization?: string): Promise<number> {
    const headers = authorization ? { authorization } : undefined

    return (await fetch(`${await app.getUrl()}/${path}`, { headers })).status
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [TestController],
      providers: [
        { provide: ConfigService, useValue: stubConfig({ API_KEY_HASH }) },
        { provide: APP_GUARD, useClass: ApiKeyGuard },
      ],
    }).compile()

    app = module.createNestApplication()
    await app.listen(0, '127.0.0.1')
  })

  afterAll(() => app.close())

  it('accepts the valid key', async () => {
    expect(await getStatus('private', `Bearer ${apiKey}`)).toBe(200)
  })

  it.each([
    ['no key', undefined],
    ['a wrong key', 'Bearer wrong-key'],
    ['the stored hash', `Bearer ${API_KEY_HASH}`],
    ['another scheme', `Basic ${apiKey}`],
    ['an empty key', 'Bearer '],
  ])('rejects %s', async (_description, authorization) => {
    expect(await getStatus('private', authorization)).toBe(401)
  })

  it('allows public routes without a key', async () => {
    expect(await getStatus('public')).toBe(200)
  })
})
