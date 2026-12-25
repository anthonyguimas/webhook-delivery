import { z } from 'zod'

export const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  DATABASE_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  API_KEY_HASH: z.string().regex(/^[a-f0-9]{64}$/, 'must be a SHA-256 hash in lowercase hex'),
  SECRET_ENCRYPTION_KEY: z
    .string()
    .regex(/^[A-Za-z0-9+/]{43}=$/, 'must be 32 bytes encoded as base64'),
  PUBLISHER_INTERVAL_MS: z.coerce.number().int().positive().default(1000),
  QUEUE_CAPACITY: z.coerce.number().int().positive().default(100),
  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(10),
  ENDPOINT_CONCURRENCY: z.coerce.number().int().positive().default(3),
  DELIVERY_LOCK_MS: z.coerce.number().int().positive().default(300000),
  DELIVERY_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),
  RETRY_DELAYS_MS: z
    .string()
    .default('10000,30000,120000,600000,3600000')
    .transform((delays) => delays.split(','))
    .pipe(z.array(z.coerce.number<string>().int().positive())),
  RETRY_JITTER_RATIO: z.coerce.number().min(0).max(1).default(0.2),
  ALLOW_LOCAL_ENDPOINTS: z.stringbool().default(false),
  HEALTH_TIMEOUT_MS: z.coerce.number().int().positive().default(2000),
  METRICS_WINDOW_MS: z.coerce.number().int().positive().default(300000),
})

export type EnvConfig = z.infer<typeof envSchema>
