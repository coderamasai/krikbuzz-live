import { describe, expect, it } from '@jest/globals';
import { healthResponseSchema } from './health.js';

describe('healthResponseSchema', () => {
  it('accepts the documented body', () => {
    expect(healthResponseSchema.parse({ status: 'ok' })).toEqual({ status: 'ok' });
  });

  it.each([
    ['another status', { status: 'degraded' }],
    ['an additional key', { status: 'ok', uptime: 12 }],
    ['an HTML page served in place of the API', '<!doctype html>'],
  ])('rejects %s', (_case, body) => {
    expect(healthResponseSchema.safeParse(body).success).toBe(false);
  });
});
