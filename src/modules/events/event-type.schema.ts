import { z } from 'zod'

export const eventTypeSchema = z
  .string()
  .regex(/^[\w.:-]+$/, 'must contain only letters, digits, ".", "_", ":" or "-"')
