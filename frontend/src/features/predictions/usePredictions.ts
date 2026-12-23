import type { OverRef, OwnPredictions, PublicUser, RunsBucket } from '@krikbuzz/shared';
import { LARGEST_PAGE, LEADERBOARD_PAGE_SIZE } from '@krikbuzz/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { useEffect, useState } from 'react';
import { useAppSelector } from '../../app/hooks';
import { useMatch } from '../matches/useMatches';
import { CURRENT_USER } from '../session/useSession';
import { selectToken } from '../session/sessionSlice';
import { fetchLeaderboard, fetchOwnPredictions, submitPrediction } from './api';
import { overKey } from './overs';
import { predictionErrorMessage } from './predictionErrorMessage';
import {
  change,
  leaderboardKey,
  ownPredictionsKey,
  readAgain,
  receive,
  withPrediction,
} from './receive';

/** How often the API is asked while there is no live connection. */
const FALLBACK_INTERVAL = 4_000;

export type Submission =
  { status: 'sending'; bucket: RunsBucket } | { status: 'failed'; message: string };

/** What has become of the user's calls since the page was opened, by over. */
export type Submissions = Readonly<Record<string, Submission | undefined>>;

interface Call extends OverRef {
  bucket: RunsBucket;
}

/**
 * A match, its leaderboard and the predictions of a fan, all kept up to date over one
 * live connection.
 * @param fan null for everybody who cannot predict
 */
export function usePredictions(matchId: string, fan: PublicUser | null) {
  const queryClient = useQueryClient();
  const token = useAppSelector(selectToken) ?? '';
  const userId = fan?.id ?? null;
  const [limit, setLimit] = useState(LEADERBOARD_PAGE_SIZE);
  const [submissions, setSubmissions] = useState<Submissions>({});

  const match = useMatch(matchId, (message) => receive(queryClient, userId, message));
  const { connection } = match;
  const refetchInterval =
    connection === null || connection === 'connected' ? false : FALLBACK_INTERVAL;
  const isConnected = connection === 'connected';
  useEffect(() => {
    if (isConnected) readAgain(queryClient, matchId, userId);
  }, [isConnected, queryClient, matchId, userId]);

  const own = useQuery({
    queryKey: ownPredictionsKey(matchId, userId),
    queryFn: ({ signal }) => fetchOwnPredictions(matchId, token, signal),
    enabled: userId !== null,
    refetchInterval,
    retry: 1,
  });
  const leaderboard = useQuery({
    queryKey: leaderboardKey(matchId, limit),
    queryFn: ({ signal }) => fetchLeaderboard(matchId, limit, signal),
    placeholderData: keepPreviousData,
    refetchInterval,
    retry: 1,
  });

  const setSubmission = (over: OverRef, submission: Submission | undefined) =>
    setSubmissions((current) => ({ ...current, [overKey(over)]: submission }));
  const { mutate: submit } = useMutation({
    mutationFn: ({ innings, over, bucket }: Call) =>
      submitPrediction(matchId, { innings, over, bucket }, token),
    onMutate: (call) => setSubmission(call, { status: 'sending', bucket: call.bucket }),
    onSuccess: (prediction, call) => {
      change<OwnPredictions>(queryClient, ownPredictionsKey(matchId, userId), (current) =>
        withPrediction(current, prediction),
      );
      setSubmission(call, undefined);
    },
    onError: (error, call) => {
      setSubmission(call, { status: 'failed', message: predictionErrorMessage(error) });
      // It may have been stored after all, or there may be an older one.
      readAgain(queryClient, matchId, userId);
      if (isAxiosError(error) && error.response?.status === 401) {
        void queryClient.invalidateQueries({ queryKey: CURRENT_USER });
      }
    },
  });

  const total = leaderboard.data?.total ?? 0;
  return {
    match,
    own,
    leaderboard,
    submissions,
    submit,
    /** Undefined if the whole leaderboard is shown, or as much of it as there is on a page. */
    showMore:
      total > limit && limit < LARGEST_PAGE
        ? () => setLimit(Math.min(limit + LEADERBOARD_PAGE_SIZE, LARGEST_PAGE))
        : undefined,
  };
}
