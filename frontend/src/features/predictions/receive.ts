import type { Leaderboard, OwnPredictions, Prediction, PredictionMessage } from '@krikbuzz/shared';
import { LEADERBOARD_PAGE_SIZE } from '@krikbuzz/shared';
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { isSameOver } from './overs';

export const ownPredictionsKey = (matchId: string, userId: string | null) => [
  'predictions',
  matchId,
  userId,
];
const leaderboardsKey = (matchId: string) => ['leaderboard', matchId];
export const leaderboardKey = (matchId: string, limit: number) => [
  ...leaderboardsKey(matchId),
  limit,
];

const latestFirst = (a: Prediction, b: Prediction) =>
  b.round - a.round || b.innings - a.innings || b.over - a.over;

/** Adds a prediction, or replaces what was known about it. */
export function withPrediction(own: OwnPredictions, prediction: Prediction): OwnPredictions {
  const others = own.predictions.filter(({ id }) => id !== prediction.id);
  const isNew = others.length === own.predictions.length;
  return {
    ...own,
    total: own.total + (isNew ? 1 : 0),
    predictions: [...others, prediction].sort(latestFirst),
  };
}

/**
 * Changes what the page knows. An answer that the API is still working on may be older than
 * the change, so in that case it is asked again.
 */
export function change<T>(
  queryClient: QueryClient,
  queryKey: QueryKey,
  update: (current: T) => T,
): void {
  queryClient.setQueryData<T>(queryKey, (current) => current && update(current));
  if (queryClient.isFetching({ queryKey, exact: true }) > 0) {
    void queryClient.invalidateQueries({ queryKey, exact: true });
  }
}

/** Whatever happened while there was no connection was not reported, so everything is read again. */
export function readAgain(queryClient: QueryClient, matchId: string, userId: string | null): void {
  void queryClient.invalidateQueries({ queryKey: ownPredictionsKey(matchId, userId) });
  void queryClient.invalidateQueries({ queryKey: leaderboardsKey(matchId) });
}

/** Brings the predictions and the leaderboard up to date with what the server reports. */
export function receive(
  queryClient: QueryClient,
  userId: string | null,
  message: PredictionMessage,
): void {
  const { matchId } = message;
  const changeOwn = (update: (own: OwnPredictions) => OwnPredictions) => {
    if (userId !== null) change(queryClient, ownPredictionsKey(matchId, userId), update);
  };
  switch (message.type) {
    case 'prediction:submitted':
      changeOwn((own) => withPrediction(own, message.prediction));
      break;
    case 'prediction:locked':
      changeOwn((own) => {
        const known = own.predictions.find((each) => isSameOver(each, message));
        return known?.status === 'submitted'
          ? withPrediction(own, { ...known, status: 'locked' })
          : own;
      });
      break;
    case 'prediction:scored': {
      const { prediction } = message;
      if (prediction) changeOwn((own) => withPrediction(own, prediction));
      break;
    }
    case 'leaderboard:updated': {
      const { leaderboard, standing } = message;
      const firstPage = leaderboardKey(matchId, LEADERBOARD_PAGE_SIZE);
      change<Leaderboard>(queryClient, firstPage, () => leaderboard);
      // The message holds the first page only.
      void queryClient.invalidateQueries({
        queryKey: leaderboardsKey(matchId),
        predicate: ({ queryKey }) => queryKey[2] !== LEADERBOARD_PAGE_SIZE,
      });
      if (standing) changeOwn((own) => ({ ...own, standing }));
      break;
    }
  }
}
