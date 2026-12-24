import type {
  ChatMessage,
  CommentaryEvent,
  InningsSummaryEvent,
  PredictionMessage,
} from '@krikbuzz/shared';
import { useEffect, useEffectEvent, useState } from 'react';
import { useAppSelector } from '../../app/hooks';
import { selectToken } from '../session/sessionSlice';
import {
  liveFeed,
  type ChatFeedOptions,
  type CommentaryFeedOptions,
  type SummaryFeedOptions,
} from './liveFeed';
import type { MatchSnapshot } from './snapshot';

/** `lost` also means that the first attempt has failed. The page then asks the API again and again. */
export type Connection = 'connecting' | 'connected' | 'lost';
export type Connections = Readonly<Partial<Record<string, Connection>>>;

const NONE: Connections = {};

/** @returns the connection that is worst off, or null if no match is followed */
export function overallConnection(
  connections: Connections,
  matchIds: readonly string[],
): Connection | null {
  if (matchIds.length === 0) return null;
  const states = matchIds.map((matchId) => connections[matchId] ?? 'connecting');
  if (states.includes('lost')) return 'lost';
  return states.includes('connecting') ? 'connecting' : 'connected';
}

/** The state of the connections that {@link useLiveFeeds} opens. */
export const useConnections = () => useState(NONE);

interface LiveFeeds {
  matchIds: readonly string[];
  setConnections: ReturnType<typeof useConnections>[1];
  /** @returns the newest ball of a match that is known already */
  getSince: (matchId: string) => number;
  onUpdate: (update: MatchSnapshot) => void;
  /** Left out by pages that show no predictions. */
  onPrediction?: (message: PredictionMessage) => void;
  /** Left out by pages that show no chat. */
  chat?: ChatFeedOptions;
  /** Left out by pages that show no AI commentary. */
  commentary?: CommentaryFeedOptions;
  /** Left out by pages that show no AI innings summaries. */
  summaries?: SummaryFeedOptions;
}

/** Follows matches for as long as the component is shown. */
export function useLiveFeeds(feeds: LiveFeeds): void {
  const {
    matchIds,
    setConnections,
    getSince,
    onUpdate,
    onPrediction,
    chat,
    commentary,
    summaries,
  } = feeds;
  const token = useAppSelector(selectToken);
  const since = useEffectEvent(getSince);
  const receive = useEffectEvent(onUpdate);
  const receivePrediction = useEffectEvent((message: PredictionMessage) => onPrediction?.(message));
  const wantsPredictions = onPrediction !== undefined;
  const chatSince = useEffectEvent(() => chat?.since());
  const receiveChat = useEffectEvent((message: ChatMessage) => chat?.onMessage(message));
  const wantsChat = chat !== undefined;
  const commentarySince = useEffectEvent(() => commentary?.since());
  const receiveCommentary = useEffectEvent((event: CommentaryEvent) => commentary?.onEvent(event));
  const wantsCommentary = commentary !== undefined;
  const summarySince = useEffectEvent(() => summaries?.since());
  const receiveSummary = useEffectEvent((event: InningsSummaryEvent) => summaries?.onEvent(event));
  const endInnings = useEffectEvent((inningsIds: string[]) => summaries?.onInningsEnd(inningsIds));
  const wantsSummaries = summaries !== undefined;
  // The IDs consist of letters, digits and dashes.
  const list = matchIds.join();

  useEffect(() => {
    if (list === '') return;
    const closeAll = list.split(',').map((matchId) =>
      liveFeed.open({
        matchId,
        since: since(matchId),
        token,
        onUpdate: (update) => receive(update),
        onPrediction: wantsPredictions ? (message) => receivePrediction(message) : undefined,
        chat: wantsChat
          ? { since: () => chatSince(), onMessage: (message) => receiveChat(message) }
          : undefined,
        commentary: wantsCommentary
          ? { since: () => commentarySince(), onEvent: (event) => receiveCommentary(event) }
          : undefined,
        summaries: wantsSummaries
          ? {
              since: () => summarySince(),
              onEvent: (event) => receiveSummary(event),
              onInningsEnd: (inningsIds) => endInnings(inningsIds),
            }
          : undefined,
        onConnection: (connection) =>
          setConnections((current) => ({ ...current, [matchId]: connection })),
      }),
    );
    return () => {
      for (const close of closeAll) close();
      setConnections(NONE);
    };
  }, [list, token, setConnections, wantsPredictions, wantsChat, wantsCommentary, wantsSummaries]);
}
