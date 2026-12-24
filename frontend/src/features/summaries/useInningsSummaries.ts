import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { SummaryFeedOptions } from '../matches/liveFeed';
import type { Connection } from '../matches/useLiveFeeds';
import { fetchInningsSummary } from './api';
import {
  isSettled,
  newer,
  PENDING,
  summariesKey,
  summaryKey,
  throughOf,
  toNews,
  withEvent,
  type SummaryNews,
} from './summaryCards';

/** How often the API is asked while a summary is being written and there is no live connection. */
const FALLBACK_INTERVAL = 5_000;

/**
 * Asks the live connection of a match for the AI summaries of its innings, and keeps what
 * arrives with what the API answered. For `useMatch`, which opens the connection.
 *
 * While the connection is open, it alone tells the page about the summary of an innings that
 * ends: the card says at once that the summary is being written, and shows it when it arrives.
 * The API is not asked, so the end of an innings sends no burst of requests from every page that
 * follows the match.
 */
export function useInningsSummaryFeed(matchId: string): SummaryFeedOptions {
  const queryClient = useQueryClient();
  return {
    since: () =>
      throughOf(
        queryClient
          .getQueriesData<SummaryNews>({ queryKey: summariesKey(matchId) })
          .map(([, summary]) => summary),
      ),
    onInningsEnd: (inningsIds) => {
      for (const inningsId of inningsIds) {
        const queryKey = summaryKey(matchId, inningsId);
        if (queryClient.getQueryData(queryKey) === undefined) {
          queryClient.setQueryData<SummaryNews>(queryKey, PENDING);
        }
      }
    },
    onEvent: (event) => {
      const queryKey = summaryKey(matchId, event.inningsId);
      queryClient.setQueryData<SummaryNews>(
        queryKey,
        withEvent(queryClient.getQueryData<SummaryNews>(queryKey), event),
      );
    },
  };
}

/**
 * The AI summary of each of these innings, which have all ended. The API is read for an
 * innings that had ended when the page was opened or the connection was made, and while there
 * is no connection; the connection brings the rest.
 * @param connection the live connection that brings summaries as they are written
 */
export function useInningsSummaries(
  matchId: string,
  inningsIds: readonly string[],
  connection: Connection | null,
) {
  const queryClient = useQueryClient();
  const isConnected = connection === 'connected';
  const results = useQueries({
    queries: inningsIds.map((inningsId) => {
      const queryKey = summaryKey(matchId, inningsId);
      return {
        queryKey,
        queryFn: async ({ signal }: { signal: AbortSignal }) => {
          const fetched = toNews(await fetchInningsSummary(matchId, inningsId, signal));
          // What is known once the answer is here: news may have come live in the meantime.
          return newer(queryClient.getQueryData<SummaryNews>(queryKey), fetched);
        },
        // A settled summary stays as it is. While connected, the connection brings the news.
        staleTime: ({ state }: { state: { data: SummaryNews | undefined } }) =>
          isConnected || isSettled(state.data) ? Infinity : 0,
        refetchInterval: ({ state }: { state: { data: SummaryNews | undefined } }) =>
          !isConnected && state.data && !isSettled(state.data) ? FALLBACK_INTERVAL : false,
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
      predicate: (query) => !isSettled(query.state.data as SummaryNews | undefined),
    });
  }, [connection, matchId, queryClient]);

  return results;
}
