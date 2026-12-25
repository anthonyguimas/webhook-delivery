import { z } from 'zod'

export const eventTypeSchema = z
  .string()
  .max(255)
  .regex(/^[\w.:-]+$/, 'must contain only letters, digits, ".", "_", ":" or "-"')
