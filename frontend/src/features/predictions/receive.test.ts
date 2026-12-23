import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { Leaderboard, OwnPredictions, PredictionMessage } from '@krikbuzz/shared';
import { QueryClient } from '@tanstack/react-query';
import { apiLeaderboard, apiOwn, apiPrediction, apiScored } from './predictions.fixtures';
import { leaderboardKey, ownPredictionsKey, receive } from './receive';

const FAN = '3f0f7a52-6d1c-4a8e-9a55-0d8c2f2d7b11';
const ownKey = ownPredictionsKey('demo', FAN);
let queryClient: QueryClient;

const own = () => queryClient.getQueryData<OwnPredictions>(ownKey);
const summary = () => own()?.predictions.map(({ over, status, points }) => [over, status, points]);
const tell = (message: PredictionMessage, userId: string | null = FAN) =>
  receive(queryClient, userId, message);
const over = (number: number, round = 1) => ({ matchId: 'demo', round, innings: 1, over: number });

beforeEach(() => {
  queryClient = new QueryClient();
  queryClient.setQueryData(ownKey, apiOwn([apiPrediction(3), apiScored(2)]));
});
afterEach(() => queryClient.clear());

describe('receive', () => {
  it('adds a prediction from another tab, once', () => {
    const message = { type: 'prediction:submitted', matchId: 'demo', prediction: apiPrediction(4) };
    tell(message as PredictionMessage);
    tell(message as PredictionMessage);

    expect(summary()).toEqual([
      [4, 'submitted', null],
      [3, 'submitted', null],
      [2, 'scored', 10],
    ]);
    expect(own()?.total).toBe(3);
  });

  it('locks the prediction for the over that has started, and no other', () => {
    tell({ type: 'prediction:locked', ...over(3, 2) });
    tell({ type: 'prediction:locked', ...over(2) });
    expect(summary()).toEqual([
      [3, 'submitted', null],
      [2, 'scored', 10],
    ]);

    tell({ type: 'prediction:locked', ...over(3) });
    expect(summary()?.[0]).toEqual([3, 'locked', null]);
  });

  it('takes over the result of the user, and ignores the results of others', () => {
    const result = { type: 'prediction:scored', actualRuns: 6, actualBucket: '6-10' } as const;
    tell({ ...result, status: 'scored', ...over(9), prediction: null });
    expect(summary()).toHaveLength(2);

    tell({ ...result, status: 'scored', ...over(3), prediction: apiScored(3) });
    expect(summary()?.[0]).toEqual([3, 'scored', 10]);
  });

  it('takes over the leaderboard and the place of the user', () => {
    const standing = { rank: 2, totalPoints: 13, correctPredictions: 1, totalPredictions: 2 };
    queryClient.setQueryData(leaderboardKey('demo', 20), apiLeaderboard(1));
    queryClient.setQueryData(leaderboardKey('demo', 40), apiLeaderboard(1));
    tell({
      type: 'leaderboard:updated',
      matchId: 'demo',
      leaderboard: apiLeaderboard(30),
      standing,
    });

    const first = queryClient.getQueryData<Leaderboard>(leaderboardKey('demo', 20));
    expect(first?.total).toBe(30);
    expect(own()?.standing).toEqual(standing);
    // A longer page is not in the message, so it has to be read.
    expect(queryClient.getQueryState(leaderboardKey('demo', 40))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(leaderboardKey('demo', 20))?.isInvalidated).toBe(false);
  });

  it('asks again if an answer is on its way that may be older', () => {
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
    const message: PredictionMessage = { type: 'prediction:locked', ...over(3) };
    tell(message);
    expect(invalidate).not.toHaveBeenCalled();

    void queryClient.prefetchQuery({
      queryKey: ownKey,
      queryFn: () => new Promise(() => undefined),
    });
    tell(message);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ownKey, exact: true });
  });

  it('keeps nothing about predictions for visitors', () => {
    tell({ type: 'prediction:locked', ...over(3) }, null);
    expect(summary()?.[0]).toEqual([3, 'submitted', null]);
    expect(queryClient.getQueryData(ownPredictionsKey('demo', null))).toBeUndefined();
  });
});
