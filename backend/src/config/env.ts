import { P256_PUBLIC_KEY_PATTERN } from '@krikbuzz/shared';
import { z } from 'zod';

const originList = z
  .string()
  .transform((value) =>
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin !== ''),
  )
  .pipe(
    z
      .array(
        z.string().refine((origin) => URL.canParse(origin) && new URL(origin).origin === origin, {
          error:
            'must be bare origins such as https://example.com, without a path or trailing slash',
        }),
      )
      .min(1, 'must list at least one origin'),
  );

const groqModel = (fallback: string) =>
  z
    .string()
    .regex(/^[\w./:-]{1,100}$/, `must be a Groq model ID such as ${fallback}`)
    .default(fallback);

/** An optional setting: unset and empty are the same. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.union([z.literal('').transform(() => undefined), schema]).optional();

const VAPID_SETTINGS = ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'] as const;

const databaseEnvSchema = z.object({
  DATABASE_URL: z.url({
    protocol: /^postgres(ql)?$/,
    error: 'must be a PostgreSQL connection string (postgresql://user:password@host:port/database)',
  }),
  DATABASE_SSL: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});

const envSchema = z
  .object({
    ...databaseEnvSchema.shape,
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    CORS_ORIGINS: originList.prefault('http://localhost:5173'),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
    // No default: a guessable signing key would let anyone forge an admin token.
    JWT_SECRET: z.string({ error: 'is required' }).min(32, 'must be at least 32 characters'),
    JWT_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(60)
      .max(7 * 24 * 60 * 60)
      .default(8 * 60 * 60),
    // The demo match promises a ball at least every 3 seconds, so there has to be some room left.
    SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(20).max(2_800).default(2_500),
    /** Without it, server processes learn about each other's balls from the database. */
    REDIS_URL: z
      .union([
        z.literal('').transform(() => undefined),
        z.url({
          protocol: /^rediss?$/,
          error: 'must be a Redis connection string (redis://user:password@host:port)',
        }),
      ])
      .optional(),
    /**
     * Chat messages are checked by a Groq model before anybody sees them. Without a key the
     * server still runs, and refuses every chat message, because it cannot check it.
     */
    GROQ_API_KEY: z
      .union([z.literal('').transform(() => undefined), z.string().regex(/^\S{20,200}$/)])
      .optional(),
    GROQ_MODERATION_MODEL: z
      .string()
      .regex(/^[\w./:-]{1,100}$/, 'must be a Groq model ID such as openai/gpt-oss-safeguard-20b')
      .default('openai/gpt-oss-safeguard-20b'),
    /** For each attempt. A message is given up on after two attempts and at most twice this. */
    GROQ_MODERATION_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(4_000),
    /** Writes one line of commentary for each ball, after the ball has been published. */
    GROQ_COMMENTARY_MODEL: groqModel('openai/gpt-oss-20b'),
    GROQ_COMMENTARY_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(10_000),
    /** Explains verified match data in Ask the Match, when no exact answer is computed. */
    GROQ_ASK_MODEL: groqModel('openai/gpt-oss-120b'),
    GROQ_ASK_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(8_000),
    /**
     * Writes the three highlights of each innings once it has ended. The default is a production
     * model, the one that Ask the Match uses, which has a quota of its own apart from commentary.
     */
    GROQ_SUMMARY_MODEL: groqModel('openai/gpt-oss-120b'),
    /** Nobody waits for a summary as they do for an answer, so it may take longer. */
    GROQ_SUMMARY_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(20_000),
    /**
     * `off` writes no AI innings summaries, and marks the summary of every innings unavailable.
     * Innings end and are published the same either way.
     */
    AI_SUMMARIES: z.enum(['on', 'off']).default('on'),
    /**
     * Requests of the summary model's quota that summaries leave alone, as Groq reports what is
     * left after each request. The summary model is Ask the Match's by default, and fans who ask
     * a question must not find its quota used up by summaries. 0 when the model is not shared.
     */
    AI_SUMMARY_RESERVED_REQUESTS: z.coerce.number().int().min(0).max(10_000).default(20),
    /**
     * `off` writes no AI commentary, and marks the commentary of every ball unavailable. Balls
     * are bowled and published the same either way.
     */
    AI_COMMENTARY: z.enum(['on', 'off']).default('on'),
    /**
     * The shortest time between two commentary requests of one server process. Balls bowled in
     * between are written together in one request, which saves requests on a plan that has few.
     */
    AI_COMMENTARY_MIN_INTERVAL_MS: z.coerce.number().int().min(0).max(600_000).default(0),
    /**
     * Web Push for wickets, with VAPID keys from `npx web-push generate-vapid-keys`. Without all
     * three, the server sends no notifications and answers subscriptions with 503; everything
     * else works the same. The private key signs every notification, so it stays on the server.
     */
    VAPID_PUBLIC_KEY: optional(
      z
        .string()
        .regex(P256_PUBLIC_KEY_PATTERN, 'must be the public key of a VAPID key pair, in base64url'),
    ),
    VAPID_PRIVATE_KEY: optional(
      z
        .string()
        .regex(/^[A-Za-z0-9_-]{43}$/, 'must be the private key of a VAPID key pair, in base64url'),
    ),
    /** Who runs the server, for the push services: a mailto: address or an https URL. */
    VAPID_SUBJECT: optional(
      z
        .string()
        .regex(
          /^(mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s]+)$/,
          'must be a mailto: address or an https URL',
        ),
    ),
  })
  .superRefine((env, context) => {
    // Half a configuration is a mistake, not a choice to go without notifications.
    if (VAPID_SETTINGS.every((name) => env[name] === undefined)) return;
    for (const name of VAPID_SETTINGS) {
      if (env[name] === undefined) {
        context.addIssue({
          code: 'custom',
          path: [name],
          message: 'is required when the other VAPID settings are set',
        });
      }
    }
  });

export type DatabaseEnv = z.infer<typeof databaseEnvSchema>;
export type Env = z.infer<typeof envSchema>;

/**
 * Validates raw environment variables. Reports every problem at once, by
 * variable name only, so that secrets never reach the logs.
 */
function validate<T>(schema: z.ZodType<T>, raw: Record<string, unknown>): T {
  const result = schema.safeParse(raw);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `  - ${String(issue.path[0])}: ${issue.message}`,
    );
    throw new Error(
      `Invalid environment configuration (see backend/.env.example):\n${problems.join('\n')}`,
    );
  }
  return result.data;
}

export const validateEnv = (raw: Record<string, unknown>): Env => validate(envSchema, raw);

/** For command-line tools that only touch the database, so they need no other secrets. */
export const validateDatabaseEnv = (raw: Record<string, unknown>): DatabaseEnv =>
  validate(databaseEnvSchema, raw);
