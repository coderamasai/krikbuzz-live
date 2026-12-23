import type { InningsAiSummary } from '@krikbuzz/shared';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { SummaryFeedOptions } from '../matches/liveFeed';
import type { Connection } from '../matches/useLiveFeeds';
import { fetchInningsSummary } from './api';
import { isSettled, newer, summariesKey, summaryKey, throughOf, withEvent } from './summaryCards';

/** How often the API is asked while a summary is being written and there is no live connection. */
const FALLBACK_INTERVAL = 5_000;

/**
 * Asks the live connection of a match for the AI summaries of its innings, and keeps what
 * arrives with what the API answered. For `useMatch`, which opens the connection.
 */
export function useInningsSummaryFeed(matchId: string): SummaryFeedOptions {
  const queryClient = useQueryClient();
  return {
    since: () =>
      throughOf(
        queryClient
          .getQueriesData<InningsAiSummary>({ queryKey: summariesKey(matchId) })
          .map(([, summary]) => summary),
      ),
    onEvent: (event) => {
      const queryKey = summaryKey(matchId, event.inningsId);
      const next = withEvent(queryClient.getQueryData<InningsAiSummary>(queryKey), event);
      if (next) queryClient.setQueryData(queryKey, next);
      // Not read yet, or still being read: the summary is stored by now, so the API has it.
      else void queryClient.invalidateQueries({ queryKey, exact: true });
    },
  };
}

/**
 * The AI summary of each of these innings, which have all ended.
 * @param connection the live connection that brings summaries as they are written
 */
export function useInningsSummaries(
  matchId: string,
  inningsIds: readonly string[],
  connection: Connection | null,
) {
  const queryClient = useQueryClient();
  const results = useQueries({
    queries: inningsIds.map((inningsId) => {
      const queryKey = summaryKey(matchId, inningsId);
      return {
        queryKey,
        queryFn: async ({ signal }: { signal: AbortSignal }) =>
          newer(
            queryClient.getQueryData<InningsAiSummary>(queryKey),
            await fetchInningsSummary(matchId, inningsId, signal),
          ),
        // A summary that is settled stays as it is.
        staleTime: ({ state }: { state: { data: InningsAiSummary | undefined } }) =>
          isSettled(state.data) ? Infinity : 0,
        refetchInterval: ({ state }: { state: { data: InningsAiSummary | undefined } }) =>
          connection !== 'connected' && state.data && !isSettled(state.data)
            ? FALLBACK_INTERVAL
            : false,
        retry: 1,
      };
    }),
  });

  // A summary that was finished before the connection opened is not sent over it: read again.
  useEffect(() => {
    if (connection !== 'connected') return;
    void queryClient.refetchQueries({
      queryKey: summariesKey(matchId),
      type: 'active',
      predicate: (query) => !isSettled(query.state.data as InningsAiSummary | undefined),
    });
  }, [connection, matchId, queryClient]);

  return results;
}
