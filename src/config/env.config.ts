import { z } from 'zod'

export const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  SECRET_ENCRYPTION_KEY: z
    .string()
    .regex(/^[A-Za-z0-9+/]{43}=$/, 'must be 32 bytes encoded as base64'),
  PUBLISHER_INTERVAL_MS: z.coerce.number().int().positive().default(1000),
  QUEUE_CAPACITY: z.coerce.number().int().positive().default(100),
  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(10),
  DELIVERY_LOCK_MS: z.coerce.number().int().positive().default(300000),
  HEALTH_TIMEOUT_MS: z.coerce.number().int().positive().default(2000),
})

export type EnvConfig = z.infer<typeof envSchema>
