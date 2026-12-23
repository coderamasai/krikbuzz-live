import { z } from 'zod';

/** Body of `GET /api/health`. Strict: any additional key is a contract violation. */
export const healthResponseSchema = z.strictObject({
  status: z.literal('ok'),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;
