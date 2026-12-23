import { describe, expect, it } from '@jest/globals';
import { ballHistoryQuerySchema, matchIdSchema, simulateRequestSchema } from './matches.js';
import { matchBallsPath, matchSimulatePath } from './routes.js';

describe('matchIdSchema', () => {
  it.each(['demo', 'cup-final-2026', '7'])('accepts %s', (id) => {
    expect(matchIdSchema.parse(id)).toBe(id);
  });

  it.each(['', 'Demo', 'a b', '-demo', 'demo-', 'a--b', '../users', 'a'.repeat(65)])(
    'rejects "%s"',
    (id) => {
      expect(matchIdSchema.safeParse(id).success).toBe(false);
    },
  );
});

describe('ballHistoryQuerySchema', () => {
  it('reads the number from the query string, and starts at 0 without one', () => {
    expect(ballHistoryQuerySchema.parse({ since: '42' })).toEqual({ since: 42 });
    expect(ballHistoryQuerySchema.parse({})).toEqual({ since: 0 });
  });

  it.each([
    { since: '-1' },
    { since: '1.5' },
    { since: 'x' },
    { since: ['1', '2'] },
    { from: '1' },
  ])('rejects %j', (query) => {
    expect(ballHistoryQuerySchema.safeParse(query).success).toBe(false);
  });
});

describe('simulateRequestSchema', () => {
  it('starts the simulator unless told otherwise', () => {
    expect(simulateRequestSchema.parse(undefined)).toEqual({ action: 'start' });
    expect(simulateRequestSchema.parse({})).toEqual({ action: 'start' });
    expect(simulateRequestSchema.parse({ action: 'stop' })).toEqual({ action: 'stop' });
  });
});

describe('match paths', () => {
  it('cannot be led to another endpoint by a strange ID', () => {
    expect(matchBallsPath('demo')).toBe('matches/demo/balls');
    expect(matchSimulatePath('../auth/me?x=')).toBe('matches/..%2Fauth%2Fme%3Fx%3D/simulate');
  });
});
