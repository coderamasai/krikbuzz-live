import {
  matchSummarySchema,
  type MatchDetail,
  type MatchSummary,
  type PredictionMessage,
  type SimulateRequest,
} from '@krikbuzz/shared';
import {
  focusManager,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query';
import { useEffect } from 'react';
import { useAppSelector } from '../../app/hooks';
import { selectToken } from '../session/sessionSlice';
import { fetchMatch, fetchMatches, simulateMatch } from './api';
import type { ChatFeedOptions, CommentaryFeedOptions, SummaryFeedOptions } from './liveFeed';
import { toMatchDetail, toMatchSummaries } from './fromApi';
import { applyUpdate, type MatchSnapshot } from './snapshot';
import { overallConnection, useConnections, useLiveFeeds } from './useLiveFeeds';

const MATCHES = ['matches'];
const matchKey = (matchId: string) => [...MATCHES, matchId];

/** How often the API is asked while there is no live connection. */
const FALLBACK_INTERVAL = 2_000;
/** Matches that begin are not announced, so the list is read again from time to time. */
const GLANCE_INTERVAL = 15_000;

/** What the server sends by itself is newer than any answer that is still on its way. */
function overwrite<T>(queryClient: QueryClient, queryKey: QueryKey, data: T): void {
  void queryClient.cancelQueries({ queryKey, exact: true });
  queryClient.setQueryData<T>(queryKey, data);
}

function updateList(queryClient: QueryClient, match: MatchDetail): void {
  const matches = queryClient.getQueryData<MatchSummary[]>(MATCHES);
  const known = matches?.find(({ id }) => id === match.id);
  if (!matches || !known || known.lastSequence > match.lastSequence) return;
  const summary = matchSummarySchema.parse(match);
  overwrite(
    queryClient,
    MATCHES,
    matches.map((each) => (each === known ? summary : each)),
  );
}

const fetchList = ({ signal }: { signal: AbortSignal }) => fetchMatches(signal);

/** Every match, read from time to time. For the header, which is there on every page. */
export function useMatchesGlance() {
  const { data, refetch } = useQuery({
    queryKey: MATCHES,
    queryFn: fetchList,
    select: toMatchSummaries,
    retry: 1,
  });
  // The timer of the query itself would start again with every ball that arrives.
  useEffect(() => {
    const timer = setInterval(() => {
      if (focusManager.isFocused()) void refetch({ cancelRefetch: false });
    }, GLANCE_INTERVAL);
    return () => clearInterval(timer);
  }, [refetch]);
  return data;
}

/** The match to show where there is room for one: the first one in play, or else the next one. */
const toFeatured = (matches: MatchSummary[]): string | null =>
  matches.find(({ status, simulation }) => status !== 'completed' || simulation !== null)?.id ??
  null;

/** The ID of that match. The data is null if there is none. */
export function useFeaturedMatch() {
  return useQuery({ queryKey: MATCHES, queryFn: fetchList, select: toFeatured, retry: 1 });
}

/** The demo match starts over when it ends, so it is worth following all the time. */
const followedInList = (matches: MatchSummary[]) =>
  matches
    .filter(({ status, simulation }) => status === 'live' || simulation !== null)
    .map(({ id }) => id);

const toList = (matches: MatchSummary[]) => ({
  matches: toMatchSummaries(matches),
  followed: followedInList(matches),
});

/** Every match. The ones in play are followed ball by ball. */
export function useMatches() {
  const queryClient = useQueryClient();
  const [connections, setConnections] = useConnections();
  const { data, isRefetchError, errorUpdateCount, refetch } = useQuery({
    queryKey: MATCHES,
    queryFn: fetchList,
    select: toList,
    refetchInterval: ({ state }) => {
      if (state.data === undefined) return FALLBACK_INTERVAL;
      const connection = overallConnection(connections, followedInList(state.data));
      return connection === null || connection === 'connected' ? false : FALLBACK_INTERVAL;
    },
    retry: 1,
  });
  const matchIds = data?.followed ?? [];
  useLiveFeeds({
    matchIds,
    setConnections,
    getSince: (matchId) =>
      queryClient.getQueryData<MatchSummary[]>(MATCHES)?.find(({ id }) => id === matchId)
        ?.lastSequence ?? 0,
    onUpdate: ({ match }) => updateList(queryClient, match),
  });
  const connection = overallConnection(connections, matchIds);
  return {
    data: data?.matches,
    isRefetchError: isRefetchError && connection !== 'connected',
    errorUpdateCount,
    refetch,
    connection,
  };
}

/** What the AI writes about a match, which a page may ask its live connection for. */
export interface AiFeeds {
  commentary?: CommentaryFeedOptions;
  summaries?: SummaryFeedOptions;
}

/** A real match that is over stays as it is. */
const isFollowed = ({ status, simulation }: MatchSummary) =>
  status !== 'completed' || simulation !== null;

const toDetail = (snapshot: MatchSnapshot | null) =>
  snapshot && {
    match: snapshot.match,
    detail: toMatchDetail(snapshot),
    simulation: snapshot.match.simulation,
    isFollowed: isFollowed(snapshot.match),
  };

/**
 * One match with its scorecard and commentary, ball by ball. The data is null if there is no
 * such match.
 * @param onPrediction asks for news about predictions over the same connection
 * @param chat asks for the chat over the same connection. A match that is over is followed only
 *   while its chat is open.
 * @param ai asks for the AI commentary and the AI innings summaries over the same connection
 */
export function useMatch(
  matchId: string,
  onPrediction?: (message: PredictionMessage) => void,
  chat?: ChatFeedOptions & { isOpen: boolean },
  ai: AiFeeds = {},
) {
  const queryClient = useQueryClient();
  const queryKey = matchKey(matchId);
  const getSnapshot = () => queryClient.getQueryData<MatchSnapshot | null>(queryKey);
  const [connections, setConnections] = useConnections();
  const { data, isRefetchError, errorUpdateCount, refetch } = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchMatch(matchId, getSnapshot(), signal),
    select: toDetail,
    refetchInterval: ({ state }) => {
      const isSettled = state.data === null || (state.data && !isFollowed(state.data.match));
      return isSettled || connections[matchId] === 'connected' ? false : FALLBACK_INTERVAL;
    },
    retry: 1,
  });
  const matchIds = data && (data.isFollowed || chat?.isOpen) ? [matchId] : [];
  useLiveFeeds({
    matchIds,
    setConnections,
    getSince: () => getSnapshot()?.match.lastSequence ?? 0,
    onUpdate: (update) => {
      updateList(queryClient, update.match);
      const snapshot = getSnapshot();
      if (!snapshot) return;
      const next = applyUpdate(snapshot, update);
      if (next) overwrite(queryClient, queryKey, next);
      else void queryClient.invalidateQueries({ queryKey, exact: true });
    },
    onPrediction,
    chat,
    commentary: ai.commentary,
    summaries: ai.summaries,
  });
  const connection = overallConnection(connections, matchIds);
  return {
    data,
    isRefetchError: isRefetchError && connection !== 'connected',
    errorUpdateCount,
    refetch,
    connection,
  };
}

/** Starts or stops the simulator. The API decides whether the user may do that. */
export function useSimulator(matchId: string) {
  const token = useAppSelector(selectToken);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (action: SimulateRequest['action']) => simulateMatch(matchId, action, token ?? ''),
    onSettled: () => queryClient.invalidateQueries({ queryKey: MATCHES }),
  });
}
