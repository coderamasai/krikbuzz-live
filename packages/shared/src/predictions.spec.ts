import { describe, expect, it } from '@jest/globals';
import {
  leaderboardEntrySchema,
  leaderboardQuerySchema,
  ownPredictionsQuerySchema,
  predictionRequestSchema,
} from './predictions.js';

describe('predictionRequestSchema', () => {
  const request = { innings: 1, over: 5, bucket: '0-5' };

  it('accepts the request exactly as it is specified', () => {
    expect(predictionRequestSchema.parse(request)).toEqual(request);
    for (const bucket of ['0-5', '6-10', '11+']) {
      expect(predictionRequestSchema.safeParse({ ...request, bucket }).success).toBe(true);
    }
  });

  it.each([
    { innings: 0 },
    { innings: 5 },
    { innings: '1' },
    { over: -1 },
    { over: 50 },
    { over: 2.5 },
    { over: null },
    { bucket: '0 - 5' },
    { bucket: '11' },
    { bucket: 5 },
    { points: 10 },
    { round: 2 },
  ])('rejects %j', (change) => {
    expect(predictionRequestSchema.safeParse({ ...request, ...change }).success).toBe(false);
  });
});

describe('leaderboardEntrySchema', () => {
  it('has no room for private data about the user', () => {
    const entry = { rank: 1, totalPoints: 10, correctPredictions: 1, totalPredictions: 1 };
    const user = { id: '00000000-0000-4000-8000-000000000001', name: 'Asha' };
    expect(leaderboardEntrySchema.safeParse({ ...entry, user }).success).toBe(true);
    expect(
      leaderboardEntrySchema.safeParse({ ...entry, user: { ...user, email: 'a@example.com' } })
        .success,
    ).toBe(false);
  });
});

describe('pages', () => {
  it('have a size without being asked, and a largest one', () => {
    expect(leaderboardQuerySchema.parse({})).toEqual({ limit: 20, offset: 0 });
    expect(ownPredictionsQuerySchema.parse({})).toEqual({ limit: 50, offset: 0 });
    expect(leaderboardQuerySchema.parse({ limit: '100', offset: '200' })).toEqual({
      limit: 100,
      offset: 200,
    });
    expect(leaderboardQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
  });
});
