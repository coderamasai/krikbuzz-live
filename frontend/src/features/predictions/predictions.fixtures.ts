import type { Leaderboard, LeaderboardEntry, OwnPredictions, Prediction } from '@krikbuzz/shared';

/** What the API sends about predictions, for tests. */
const uuid = (digit: number) => `00000000-0000-4000-9000-${String(digit).padStart(12, '0')}`;

export function apiPrediction(over: number, changes: Partial<Prediction> = {}): Prediction {
  return {
    id: uuid(100 + over),
    matchId: 'demo',
    round: 1,
    innings: 1,
    over,
    bucket: '6-10',
    status: 'submitted',
    actualRuns: null,
    actualBucket: null,
    points: null,
    scoredAt: null,
    createdAt: '2026-01-01T12:00:00.000Z',
    ...changes,
  };
}

/** The same prediction after its over has brought six runs. */
export const apiScored = (over: number, changes: Partial<Prediction> = {}): Prediction =>
  apiPrediction(over, {
    status: 'scored',
    actualRuns: 6,
    actualBucket: '6-10',
    points: 10,
    scoredAt: '2026-01-01T12:05:00.000Z',
    ...changes,
  });

export const apiOwn = (
  predictions: Prediction[] = [],
  changes: Partial<OwnPredictions> = {},
): OwnPredictions => ({
  matchId: 'demo',
  total: predictions.length,
  predictions,
  standing: null,
  ...changes,
});

/** The best of so many players. Each has ten points more than the next one. */
export const apiLeaderboard = (total: number, limit = 20): Leaderboard => ({
  matchId: 'demo',
  total,
  entries: Array.from({ length: Math.min(total, limit) }, (_, index): LeaderboardEntry => {
    const correct = total - index;
    return {
      rank: index + 1,
      user: { id: uuid(index + 1), name: `Player ${index + 1}` },
      totalPoints: correct * 10,
      correctPredictions: correct,
      totalPredictions: total,
    };
  }),
});
