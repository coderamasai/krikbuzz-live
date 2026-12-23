import { COMMENTARY_LARGEST_PAGE, type CommentaryEntry } from '@krikbuzz/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { CommentaryFeedOptions } from '../matches/liveFeed';
import type { Connection } from '../matches/useLiveFeeds';
import { fetchAiCommentary } from './api';
import { hasPending, NO_LINES, withEvent, withPage, type AiLines } from './aiLines';

/** How often the API is asked while lines are pending and there is no live connection. */
const FALLBACK_INTERVAL = 5_000;
/** Reading again once is enough to close a gap: the second answer comes after the connection. */
const READS = 2;

export const aiCommentaryKey = (matchId: string) => ['ai-commentary', matchId];

/**
 * Asks the live connection of a match for its AI commentary, and keeps what arrives with what
 * the API answered. For `useMatch`, which opens the connection.
 */
export function useAiCommentaryFeed(matchId: string): CommentaryFeedOptions {
  const queryClient = useQueryClient();
  const queryKey = aiCommentaryKey(matchId);
  return {
    since: () => {
      const lines = queryClient.getQueryData<AiLines>(queryKey);
      return lines && (lines.isRead || lines.through > 0) ? lines.through : undefined;
    },
    onEvent: (event) => {
      const { lines, hasGap } = withEvent(
        queryClient.getQueryData<AiLines>(queryKey) ?? NO_LINES,
        event,
      );
      queryClient.setQueryData(queryKey, lines);
      if (hasGap) {
        void queryClient.refetchQueries({ queryKey, exact: true }, { cancelRefetch: false });
      }
    },
  };
}

/**
 * The AI commentary of the balls of the current round of a match.
 * @param firstBall the first ball of the round, null before it begins
 * @param connection the live connection that brings new lines
 */
export function useAiCommentary(
  matchId: string,
  firstBall: number | null,
  connection: Connection | null,
  isEnabled: boolean,
) {
  const queryClient = useQueryClient();
  const queryKey = aiCommentaryKey(matchId);
  const since = Math.max(0, (firstBall ?? 1) - 1);

  const read = async (signal: AbortSignal): Promise<AiLines> => {
    for (let attempt = 1; ; attempt += 1) {
      const entries: CommentaryEntry[] = [];
      let page = await fetchAiCommentary(matchId, since, signal);
      entries.push(...page.entries);
      while (page.hasMore && page.entries.length === COMMENTARY_LARGEST_PAGE) {
        page = await fetchAiCommentary(matchId, page.entries.at(-1)!.ballSeq, signal);
        entries.push(...page.entries);
      }
      // Lines may have come live while the API was read.
      const known = queryClient.getQueryData<AiLines>(queryKey) ?? NO_LINES;
      const { lines, hasGap } = withPage(known, since, { ...page, entries });
      if (!hasGap || attempt === READS) return lines;
      queryClient.setQueryData(queryKey, lines);
    }
  };

  return useQuery({
    queryKey,
    queryFn: ({ signal }) => read(signal),
    enabled: isEnabled,
    refetchInterval: ({ state }) =>
      connection !== 'connected' && hasPending(state.data) ? FALLBACK_INTERVAL : false,
    retry: 1,
  });
}
