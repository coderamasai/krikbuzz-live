import type { MatchSummary } from '@krikbuzz/shared';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { MatchSnapshot } from '../matches/snapshot';
import {
  pickOfflineScorecard,
  readSavedScorecards,
  saveOfflineScorecard,
  toOfflineScorecard,
  type OfflineScorecard,
} from './offlineScorecards';

/** Matches in play, and the demo match, which is played again and again, are worth keeping. */
const isFollowed = (match: MatchSummary) => match.status === 'live' || match.simulation !== null;

/**
 * The matches in what the API answered, or the live connection brought, for this query: the
 * match of a match page, and the followed matches of the list.
 */
function matchesIn(queryKey: readonly unknown[], data: unknown): MatchSummary[] {
  if (queryKey[0] !== 'matches' || data === null || data === undefined) return [];
  if (queryKey.length === 1 && Array.isArray(data)) {
    return (data as MatchSummary[]).filter(isFollowed);
  }
  if (queryKey.length === 2) {
    const { match } = data as Partial<MatchSnapshot>;
    return match ? [match] : [];
  }
  return [];
}

/**
 * Saves the score of every match that the API gives this browser, as it arrives: from a request
 * or from the live connection. Only scores, which anybody can see, are kept; nothing that the
 * fan sends or receives as a fan. Mount it once.
 */
export function useOfflineScorecardKeeper(): void {
  const queryClient = useQueryClient();
  useEffect(
    () =>
      queryClient.getQueryCache().subscribe((event) => {
        if (event.type !== 'updated' || event.action.type !== 'success') return;
        const queryKey = event.query.queryKey as QueryKey;
        const data: unknown = event.query.state.data;
        for (const match of matchesIn(queryKey, data)) {
          saveOfflineScorecard(toOfflineScorecard(match, new Date()));
        }
      }),
    [queryClient],
  );
}

/** Read again when the browser goes offline or comes back, or another tab saves a score. */
function subscribe(onChange: () => void): () => void {
  const events = ['online', 'offline', 'storage'] as const;
  for (const name of events) window.addEventListener(name, onChange);
  return () => {
    for (const name of events) window.removeEventListener(name, onChange);
  };
}

/** The saved score of a match, or of the match saved last. Null if this device has none. */
export function useOfflineScorecard(matchId?: string): OfflineScorecard | null {
  const raw = useSyncExternalStore(subscribe, readSavedScorecards, () => null);
  return useMemo(() => pickOfflineScorecard(raw, matchId), [raw, matchId]);
}
