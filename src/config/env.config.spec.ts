import { randomBytes } from 'node:crypto'
import { envSchema } from './env.config'

function buildEnv(overrides: Record<string, string | undefined> = {}) {
  return {
    DATABASE_URL: 'postgresql://user:password@localhost:5432/webhook_delivery',
    REDIS_URL: 'redis://localhost:6379',
    API_KEY_HASH: 'a'.repeat(64),
    SECRET_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    ...overrides,
  }
}

describe('envSchema', () => {
  it('applies defaults to optional variables', () => {
    expect(envSchema.parse(buildEnv())).toMatchObject({
      PORT: 3000,
      DATABASE_TIMEOUT_MS: 10000,
      PUBLISHER_INTERVAL_MS: 1000,
      QUEUE_CAPACITY: 100,
      WORKER_CONCURRENCY: 10,
      ENDPOINT_CONCURRENCY: 3,
      DELIVERY_LOCK_MS: 300000,
      DELIVERY_TIMEOUT_MS: 10000,
      RETRY_DELAYS_MS: [10000, 30000, 120000, 600000, 3600000],
      RETRY_JITTER_RATIO: 0.2,
      ALLOW_LOCAL_ENDPOINTS: false,
      HEALTH_TIMEOUT_MS: 2000,
      METRICS_WINDOW_MS: 300000,
    })
  })

  it('converts numeric variables', () => {
    expect(envSchema.parse(buildEnv({ PORT: '8080' })).PORT).toBe(8080)
  })

  it.each([
    ['DATABASE_URL', undefined],
    ['DATABASE_URL', 'mysql://localhost:3306/webhook_delivery'],
    ['REDIS_URL', undefined],
    ['REDIS_URL', 'http://localhost:6379'],
    ['API_KEY_HASH', undefined],
    ['API_KEY_HASH', 'plain-api-key'],
    ['SECRET_ENCRYPTION_KEY', undefined],
    ['SECRET_ENCRYPTION_KEY', randomBytes(31).toString('base64')],
    ['SECRET_ENCRYPTION_KEY', randomBytes(33).toString('base64')],
    ['SECRET_ENCRYPTION_KEY', randomBytes(32).toString('hex')],
    ['PORT', '0'],
    ['PORT', '65536'],
    ['PORT', 'abc'],
    ['PUBLISHER_INTERVAL_MS', '0'],
    ['DELIVERY_LOCK_MS', '-1'],
    ['RETRY_JITTER_RATIO', '1.5'],
  ])('rejects %s with value %s', (name, value) => {
    const result = envSchema.safeParse(buildEnv({ [name]: value }))

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([[name]])
  })
})
