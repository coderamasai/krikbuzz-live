import { askQuestionSchema } from '@krikbuzz/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useAppSelector } from '../../app/hooks';
import { selectToken } from '../session/sessionSlice';
import { CURRENT_USER } from '../session/useSession';
import { askTheMatch } from './api';
import { askProblem, type AskProblem } from './askProblem';
import type { Exchange } from './types';

/** Kept for as long as the tab is open, and only in this browser. */
const STORAGE_KEY = 'krikbuzz:ask';
/** For each match. Older questions go first. */
const MOST_KEPT = 20;

type Conversations = Record<string, Exchange[]>;

function load(): Conversations {
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '{}');
    return stored && typeof stored === 'object' ? (stored as Conversations) : {};
  } catch {
    return {};
  }
}

function save(conversations: Conversations): void {
  try {
    // A question that was still on its way when the page was left has no answer to keep.
    const settled = Object.fromEntries(
      Object.entries(conversations).map(([matchId, exchanges]) => [
        matchId,
        exchanges.filter(({ state }) => state.status === 'answered').slice(-MOST_KEPT),
      ]),
    );
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(settled));
  } catch {
    // Storage may be full or turned off. The conversation then lasts as long as the page.
  }
}

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** The conversation about one match: questions, their answers, and why one failed. */
export function useAskTheMatch(matchId: string | null) {
  const queryClient = useQueryClient();
  const token = useAppSelector(selectToken);
  const [conversations, setConversations] = useState<Conversations>(load);
  const [problem, setProblem] = useState<AskProblem | null>(null);

  const update = (askedAbout: string, id: string, state: Exchange['state']) =>
    setConversations((current) => {
      const next = {
        ...current,
        [askedAbout]: (current[askedAbout] ?? []).map((exchange) =>
          exchange.id === id ? { ...exchange, state } : exchange,
        ),
      };
      save(next);
      return next;
    });

  const mutation = useMutation({
    mutationFn: ({ askedAbout, question }: { askedAbout: string; question: string; id: string }) =>
      askTheMatch(askedAbout, question, token ?? ''),
    onMutate: () => setProblem(null),
    onSuccess: (text, { askedAbout, id }) =>
      update(askedAbout, id, { status: 'answered', text, answeredAt: new Date().toISOString() }),
    onError: (error, { askedAbout, id }) => {
      const found = askProblem(error);
      update(askedAbout, id, { status: 'failed', message: found.message });
      if (found.kind !== 'failed') setProblem(found);
      if (found.kind === 'signedOut')
        void queryClient.invalidateQueries({ queryKey: CURRENT_USER });
    },
  });

  /** @param again the failed question that is asked again, which takes its answer in place */
  const ask = (question: string, again?: string) => {
    const text = askQuestionSchema.safeParse(question);
    if (!matchId || !text.success || mutation.isPending) return;
    const asking: Exchange['state'] = { status: 'asking' };
    const known = conversations[matchId] ?? [];
    if (again !== undefined && known.some(({ id }) => id === again)) {
      update(matchId, again, asking);
      mutation.mutate({ askedAbout: matchId, question: text.data, id: again });
      return;
    }
    const exchange: Exchange = { id: newId(), question: text.data, state: asking };
    setConversations((current) => ({
      ...current,
      [matchId]: [...(current[matchId] ?? []), exchange].slice(-MOST_KEPT),
    }));
    mutation.mutate({ askedAbout: matchId, question: text.data, id: exchange.id });
  };

  return {
    exchanges: matchId ? (conversations[matchId] ?? []) : [],
    ask,
    isAsking: mutation.isPending,
    problem,
    clear: () => {
      if (!matchId) return;
      setConversations((current) => {
        const next = { ...current, [matchId]: [] };
        save(next);
        return next;
      });
    },
  };
}
