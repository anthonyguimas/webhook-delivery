import { createHash, randomBytes } from 'node:crypto'

Object.assign(process.env, {
  DATABASE_URL: process.env.TEST_DATABASE_URL,
  REDIS_URL: process.env.TEST_REDIS_URL,
  API_KEY_HASH: createHash('sha256').update('integration-key').digest('hex'),
  SECRET_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  ALLOW_LOCAL_ENDPOINTS: 'true',
  PUBLISHER_INTERVAL_MS: '50',
  RETRY_DELAYS_MS: '50,50',
  DELIVERY_TIMEOUT_MS: '500',
  DATABASE_TIMEOUT_MS: '1000',
})
