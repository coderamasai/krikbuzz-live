import { z } from 'zod';

const envSchema = z.object({
  VITE_API_BASE_URL: z
    .string()
    .regex(/^(\/(?!\/)|https?:\/\/)/, 'must start with / or be an absolute http(s) URL')
    .default('/api'),
});

export type Env = z.infer<typeof envSchema>;

export function parseEnv(raw: unknown): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(
      `Invalid frontend environment (see frontend/.env.example):\n${z.prettifyError(result.error)}`,
    );
  }
  return result.data;
}
