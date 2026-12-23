import { describe, expect, it } from '@jest/globals';
import { parseEnv } from './env.schema';

describe('parseEnv', () => {
  it('defaults to the same-origin API path', () => {
    expect(parseEnv({ MODE: 'test' })).toEqual({ VITE_API_BASE_URL: '/api' });
  });

  it.each(['/api', 'https://api.example.com/api'])('accepts %s', (url) => {
    expect(parseEnv({ VITE_API_BASE_URL: url }).VITE_API_BASE_URL).toBe(url);
  });

  it.each(['', 'api', '//evil.example', 'ftp://example.com'])('rejects "%s"', (url) => {
    expect(() => parseEnv({ VITE_API_BASE_URL: url })).toThrow('VITE_API_BASE_URL');
  });
});
