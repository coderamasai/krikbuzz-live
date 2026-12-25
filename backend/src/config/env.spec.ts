import { describe, expect, it } from '@jest/globals';
import webpush from 'web-push';
import { validateDatabaseEnv, validateEnv } from './env.js';

const DATABASE_URL = 'postgresql://user:s3cret@localhost:5432/krikbuzz_live';
const JWT_SECRET = 'unit-test-signing-key-0123456789abcdef';
const required = { DATABASE_URL, JWT_SECRET };

describe('validateEnv', () => {
  it('applies defaults when only the required variables are set', () => {
    expect(validateEnv(required)).toEqual({
      NODE_ENV: 'development',
      PORT: 4000,
      CORS_ORIGINS: ['http://localhost:5173'],
      DATABASE_URL,
      DATABASE_SSL: false,
      TRUST_PROXY_HOPS: 0,
      JWT_SECRET,
      JWT_TTL_SECONDS: 28_800,
      SIMULATOR_INTERVAL_MS: 2_500,
      GROQ_MODERATION_MODEL: 'openai/gpt-oss-safeguard-20b',
      GROQ_MODERATION_TIMEOUT_MS: 4_000,
      GROQ_COMMENTARY_MODEL: 'openai/gpt-oss-20b',
      GROQ_COMMENTARY_TIMEOUT_MS: 10_000,
      GROQ_ASK_MODEL: 'openai/gpt-oss-120b',
      GROQ_ASK_TIMEOUT_MS: 8_000,
      GROQ_SUMMARY_MODEL: 'openai/gpt-oss-120b',
      GROQ_SUMMARY_TIMEOUT_MS: 20_000,
      AI_SUMMARIES: 'on',
      AI_SUMMARY_RESERVED_REQUESTS: 20,
      AI_COMMENTARY: 'on',
      AI_COMMENTARY_MIN_INTERVAL_MS: 0,
    });
  });

  it('can start without a moderation key, which then refuses every chat message', () => {
    expect(validateEnv({ ...required, GROQ_API_KEY: '' }).GROQ_API_KEY).toBeUndefined();
    expect(
      validateEnv({ ...required, GROQ_API_KEY: 'gsk_0123456789abcdefghij' }).GROQ_API_KEY,
    ).toBe('gsk_0123456789abcdefghij');
  });

  it('converts strings to their typed values', () => {
    const env = validateEnv({
      ...required,
      PORT: '8080',
      DATABASE_SSL: 'true',
      CORS_ORIGINS: 'https://a.example, https://b.example',
    });

    expect(env.PORT).toBe(8080);
    expect(env.DATABASE_SSL).toBe(true);
    expect(env.CORS_ORIGINS).toEqual(['https://a.example', 'https://b.example']);
  });

  it.each([
    [undefined, undefined],
    ['', undefined],
    ['redis://localhost:6379', 'redis://localhost:6379'],
    ['rediss://user:s3cret@cache.example:6380', 'rediss://user:s3cret@cache.example:6380'],
  ])('can do without Redis: REDIS_URL=%s', (value, expected) => {
    expect(validateEnv({ ...required, REDIS_URL: value }).REDIS_URL).toBe(expected);
  });

  it.each([
    ['DATABASE_URL', undefined],
    ['DATABASE_URL', ''],
    ['DATABASE_URL', 'mysql://user:s3cret@localhost/db'],
    ['PORT', 'abc'],
    ['PORT', '70000'],
    ['DATABASE_SSL', 'yes'],
    ['CORS_ORIGINS', ''],
    ['CORS_ORIGINS', '*'],
    ['CORS_ORIGINS', 'https://a.example/'],
    ['NODE_ENV', 'staging'],
    ['TRUST_PROXY_HOPS', '-1'],
    ['JWT_SECRET', undefined],
    ['JWT_SECRET', ''],
    ['JWT_SECRET', 'too-short'],
    ['JWT_TTL_SECONDS', '0'],
    ['SIMULATOR_INTERVAL_MS', '0'],
    ['SIMULATOR_INTERVAL_MS', '3000'],
    ['JWT_TTL_SECONDS', '8h'],
    ['REDIS_URL', 'localhost:6379'],
    ['REDIS_URL', 'https://cache.example'],
    ['GROQ_API_KEY', 'short'],
    ['GROQ_API_KEY', 'gsk_with a space in the middle'],
    ['GROQ_MODERATION_MODEL', ''],
    ['GROQ_MODERATION_MODEL', 'model name'],
    ['GROQ_MODERATION_TIMEOUT_MS', '100'],
    ['GROQ_MODERATION_TIMEOUT_MS', '60000'],
    ['GROQ_COMMENTARY_MODEL', 'openai/gpt oss'],
    ['GROQ_COMMENTARY_TIMEOUT_MS', '100'],
    ['GROQ_ASK_MODEL', ''],
    ['GROQ_ASK_TIMEOUT_MS', '60000'],
    ['AI_COMMENTARY', 'yes'],
    ['AI_COMMENTARY_MIN_INTERVAL_MS', '-1'],
    ['GROQ_SUMMARY_MODEL', 'qwen 3'],
    ['GROQ_SUMMARY_TIMEOUT_MS', '100'],
    ['AI_SUMMARIES', 'maybe'],
    ['AI_SUMMARY_RESERVED_REQUESTS', '-1'],
  ])('rejects %s=%s', (name, value) => {
    expect(() => validateEnv({ ...required, [name]: value })).toThrow(name);
  });

  it('reports every problem at once without leaking values', () => {
    const validate = () =>
      validateEnv({ DATABASE_URL: 'mysql://user:s3cret@host/db', PORT: '0', JWT_SECRET: 's3cret' });

    expect(validate).toThrow(/DATABASE_URL[\s\S]*PORT|PORT[\s\S]*DATABASE_URL/);
    expect(validate).not.toThrow(/s3cret/);
  });

  it('never repeats a moderation key that it rejects', () => {
    const validate = () => validateEnv({ ...required, GROQ_API_KEY: 'gsk_s3cret with space' });

    expect(validate).toThrow('GROQ_API_KEY');
    expect(validate).not.toThrow(/s3cret/);
  });

  it('never repeats a Redis connection string that it rejects', () => {
    const validate = () =>
      validateEnv({ ...required, REDIS_URL: 'https://default:s3cret@cache.internal.example:6380' });

    expect(validate).toThrow('REDIS_URL');
    expect(validate).not.toThrow(/s3cret|cache\.internal|6380/);
  });

  describe('VAPID settings for wicket alerts', () => {
    // A new key pair for each run: no key is ever written down.
    const keys = webpush.generateVAPIDKeys();
    const vapid = {
      VAPID_PUBLIC_KEY: keys.publicKey,
      VAPID_PRIVATE_KEY: keys.privateKey,
      VAPID_SUBJECT: 'mailto:alerts@example.com',
    };

    it('may be left out, and then push notifications are off', () => {
      const env = validateEnv(required);

      expect(env.VAPID_PUBLIC_KEY).toBeUndefined();
      expect(env.VAPID_PRIVATE_KEY).toBeUndefined();
      expect(env.VAPID_SUBJECT).toBeUndefined();
    });

    it('treats empty values as unset', () => {
      const env = validateEnv({
        ...required,
        VAPID_PUBLIC_KEY: '',
        VAPID_PRIVATE_KEY: '',
        VAPID_SUBJECT: '',
      });

      expect(env.VAPID_PUBLIC_KEY).toBeUndefined();
    });

    it('accepts a key pair with a mailto: or https subject', () => {
      expect(validateEnv({ ...required, ...vapid })).toMatchObject(vapid);
      const https = { ...vapid, VAPID_SUBJECT: 'https://krikbuzz.example' };
      expect(validateEnv({ ...required, ...https })).toMatchObject(https);
    });

    it.each(['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'] as const)(
      'refuses to start with %s missing when the others are set',
      (name) => {
        const settings: Record<string, string> = { ...required, ...vapid };
        delete settings[name];

        expect(() => validateEnv(settings)).toThrow(name);
      },
    );

    it.each([
      ['VAPID_PUBLIC_KEY', 'not-a-public-key'],
      ['VAPID_PRIVATE_KEY', 's3cret-but-not-a-key'],
      ['VAPID_SUBJECT', 'alerts@example.com'],
      ['VAPID_SUBJECT', 'http://krikbuzz.example'],
    ])('rejects %s=%s, without repeating the value', (name, value) => {
      const validate = () => validateEnv({ ...required, ...vapid, [name]: value });

      expect(validate).toThrow(name);
      expect(validate).not.toThrow(/s3cret/);
    });
  });

  it('lets database tools run without the application secrets', () => {
    expect(validateDatabaseEnv({ DATABASE_URL })).toEqual({ DATABASE_URL, DATABASE_SSL: false });
  });
});
