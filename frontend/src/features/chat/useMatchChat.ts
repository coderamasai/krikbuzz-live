import {
  CHAT_LARGEST_PAGE,
  CHAT_PAGE_SIZE,
  chatTextSchema,
  type ChatMessage,
} from '@krikbuzz/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { useRef, useState } from 'react';
import { useAppSelector } from '../../app/hooks';
import { useMatch, type AiFeeds } from '../matches/useMatches';
import { selectToken } from '../session/sessionSlice';
import { CURRENT_USER, useSession } from '../session/useSession';
import { fetchChat, newIdempotencyKey, postChatMessage } from './api';
import { chatProblem, type ChatProblem } from './chatErrorMessage';
import {
  combine,
  fromLatestPage,
  hasGap,
  MOST_KEPT,
  withEarlier,
  withMessages,
  type ChatLog,
} from './chatLog';

/** How often the API is asked for new messages while there is no live connection. */
const FALLBACK_INTERVAL = 3_000;

export const chatKey = (matchId: string) => ['chat', matchId];

/** Who is reading, which decides what the composer offers. */
export type ChatAudience = 'fan' | 'admin' | 'guest' | 'checking';

/**
 * Reads the messages after `log.through`, page by page.
 * @returns the log to put in place of the old one entirely, if too much was missed
 */
async function catchUp(
  matchId: string,
  log: ChatLog,
  signal: AbortSignal,
): Promise<{ log: ChatLog; isFresh: boolean }> {
  let current = log;
  for (;;) {
    const page = await fetchChat(
      matchId,
      { after: current.through, limit: CHAT_LARGEST_PAGE },
      signal,
    );
    // So much was missed that the newest messages are worth more than the rest. A chat that
    // starts again from 0 belongs to a database that was emptied.
    if (page.lastSequence - current.through > MOST_KEPT || page.lastSequence < current.through) {
      return { log: fromLatestPage(await fetchChat(matchId, {}, signal)), isFresh: true };
    }
    const added = withMessages(current, page.messages);
    // The answer holds every message up to its last one, or up to lastSequence if none come
    // later. A number that is missing in between belonged to a message that was deleted with
    // its sender's account, and is not worth asking for again.
    const complete = page.hasLater ? (page.messages.at(-1)?.sequence ?? 0) : page.lastSequence;
    const next = { ...added, through: Math.max(added.through, complete) };
    if (!page.hasLater || next.through === current.through) return { log: next, isFresh: false };
    current = next;
  }
}

/**
 * A match together with its fan chat, both kept up to date over one live connection. Messages
 * that the connection missed are read from the API, and so are new ones while it is down.
 * @param isOpen whether the chat is shown. A match that is over is followed only then.
 * @param ai asks for the AI commentary and innings summaries over the same connection
 */
export function useMatchChat(matchId: string, isOpen: boolean, ai: AiFeeds = {}) {
  const queryClient = useQueryClient();
  const token = useAppSelector(selectToken);
  const session = useSession();
  const queryKey = chatKey(matchId);
  const getLog = () => queryClient.getQueryData<ChatLog>(queryKey);
  /** Messages that arrived live before the first page did. */
  const early = useRef<ChatMessage[]>([]);

  const add = (messages: readonly ChatMessage[]): ChatLog | undefined => {
    const log = getLog();
    if (!log) {
      early.current.push(...messages);
      return undefined;
    }
    const next = withMessages(log, messages);
    if (next !== log) queryClient.setQueryData(queryKey, next);
    return next;
  };

  const match = useMatch(
    matchId,
    undefined,
    {
      isOpen,
      since: () => getLog()?.through,
      onMessage: (message) => {
        const log = add([message]);
        // Shared with a request that is on its way, which looks for gaps again when it is done.
        if (log && hasGap(log)) {
          void queryClient.refetchQueries({ queryKey, exact: true }, { cancelRefetch: false });
        }
      },
    },
    ai,
  );
  const { connection } = match;

  const read = async (signal: AbortSignal): Promise<ChatLog> => {
    const known = getLog();
    let log: ChatLog;
    if (known) {
      const { log: loaded, isFresh } = await catchUp(matchId, known, signal);
      log = isFresh ? loaded : combine(getLog() ?? known, loaded);
    } else {
      log = withMessages(fromLatestPage(await fetchChat(matchId, {}, signal)), early.current);
      early.current = [];
    }
    while (hasGap(log)) {
      const { log: loaded, isFresh } = await catchUp(matchId, log, signal);
      if (isFresh) return loaded;
      const next = combine(getLog() ?? log, loaded);
      if (next.through === log.through) break;
      log = next;
    }
    return log;
  };

  const chat = useQuery({
    queryKey,
    queryFn: ({ signal }) => read(signal),
    // Null means that there is no such match.
    enabled: match.data !== null,
    refetchInterval: connection === null || connection === 'connected' ? false : FALLBACK_INTERVAL,
    retry: 1,
  });

  const earlier = useMutation({
    mutationFn: async () => {
      const first = getLog()?.messages[0];
      return first && fetchChat(matchId, { before: first.sequence, limit: CHAT_PAGE_SIZE });
    },
    onSuccess: (page) => {
      if (!page) return;
      queryClient.setQueryData<ChatLog>(queryKey, (log) => log && withEarlier(log, page));
    },
  });

  const [draft, setDraft] = useState('');
  const [problem, setProblem] = useState<ChatProblem | null>(null);
  /** The same text sent again keeps its key, so the server stores it once whatever happens. */
  const attempt = useRef<{ text: string; key: string } | null>(null);
  const send = useMutation({
    mutationFn: ({ text }: { text: string; draft: string }) => {
      if (attempt.current?.text !== text) attempt.current = { text, key: newIdempotencyKey() };
      return postChatMessage(matchId, text, attempt.current.key, token ?? '');
    },
    onMutate: () => setProblem(null),
    onSuccess: (message, { draft: sent }) => {
      attempt.current = null;
      // Typing on while the message was on its way starts the next one.
      setDraft((current) => (current === sent ? '' : current));
      // The live connection brings it too, and the log keeps it once.
      add([message]);
    },
    onError: (error) => {
      setProblem(chatProblem(error));
      if (isAxiosError(error) && error.response?.status === 401) {
        void queryClient.invalidateQueries({ queryKey: CURRENT_USER });
      }
    },
  });

  let audience: ChatAudience = 'checking';
  if (session.status === 'signedOut') audience = 'guest';
  if (session.status === 'signedIn') audience = session.user.role === 'fan' ? 'fan' : 'admin';

  return {
    match,
    chat,
    audience,
    userId: session.status === 'signedIn' ? session.user.id : null,
    draft,
    changeDraft: (text: string) => {
      setDraft(text);
      // A message that was turned down may be fine once it is changed.
      if (problem && problem.kind !== 'rateLimited') setProblem(null);
    },
    /** Posts the draft, as the server will store it, unless it cannot be posted as it is. */
    send: () => {
      const text = chatTextSchema.safeParse(draft);
      if (text.success && !send.isPending) send.mutate({ text: text.data, draft });
    },
    isSending: send.isPending,
    problem,
    loadEarlier: () => earlier.mutate(),
    isLoadingEarlier: earlier.isPending,
    hasEarlierFailed: earlier.isError,
  };
}
