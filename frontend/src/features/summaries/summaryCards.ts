import type {
  InningsAiSummary,
  InningsHighlight,
  InningsSummaryEvent,
  MatchDetail as ApiMatch,
} from '@krikbuzz/shared';
import type { InningsScore } from '../matches/types';

export const summariesKey = (matchId: string) => ['innings-summary', matchId];
export const summaryKey = (matchId: string, inningsId: string) => [
  ...summariesKey(matchId),
  inningsId,
];

/** Ready, or unavailable: the server has decided, and that never changes again. */
export const isSettled = (summary: InningsAiSummary | undefined): boolean =>
  summary?.status === 'ready' || summary?.status === 'unavailable';

/**
 * Of what the page knows and what the API has just answered. An answer that was on its way
 * when the summary arrived live is older than that summary, and never takes its place.
 */
export const newer = (
  known: InningsAiSummary | undefined,
  fetched: InningsAiSummary,
): InningsAiSummary => (isSettled(known) && !isSettled(fetched) ? known! : fetched);

/**
 * The summary with news from the live connection.
 * @returns undefined when the page has not read the innings yet: the API has it by now
 */
export function withEvent(
  known: InningsAiSummary | undefined,
  event: InningsSummaryEvent,
): InningsAiSummary | undefined {
  if (!known) return undefined;
  // Settled already: the news is not new.
  if (isSettled(known)) return known;
  return event.type === 'innings:summary'
    ? { ...known, status: 'ready', highlights: event.highlights, summarySeq: event.summarySeq }
    : { ...known, status: 'unavailable', highlights: null, summarySeq: event.summarySeq };
}

/**
 * The newest summary that the page has, from which the live connection is to go on. Summaries
 * are numbered as they are settled, so every one that the page is still waiting for comes
 * after it.
 */
export function throughOf(
  summaries: readonly (InningsAiSummary | undefined)[],
): number | undefined {
  const numbers = summaries
    .filter(isSettled)
    .map((summary) => summary!.summarySeq)
    .filter((sequence) => sequence !== null);
  return numbers.length === 0 ? undefined : Math.max(...numbers);
}

/** What the card of an innings shows below its score. */
export type SummaryState =
  | { status: 'loading' }
  | { status: 'pending' }
  | { status: 'ready'; highlights: InningsHighlight[] }
  | { status: 'unavailable' }
  | { status: 'error'; onRetry: () => void };

export interface SummaryCard {
  inningsId: string;
  team: string;
  /** "First innings". */
  innings: string;
  /** The final score of the innings, from the scorecard. */
  score: InningsScore;
  summary: SummaryState;
}

/** The state of a summary query, as TanStack Query reports it. */
export interface SummaryQuery {
  data: InningsAiSummary | undefined;
  isError: boolean;
  refetch: () => unknown;
}

const ORDINAL = ['First', 'Second', 'Third', 'Fourth'];

export function toSummaryState({ data, isError, refetch }: SummaryQuery): SummaryState {
  if (data?.status === 'ready' && data.highlights) {
    return { status: 'ready', highlights: data.highlights };
  }
  if (data?.status === 'unavailable') return { status: 'unavailable' };
  if (data) return { status: 'pending' };
  if (isError) return { status: 'error', onRetry: () => void refetch() };
  return { status: 'loading' };
}

/** The innings of the current round that are over, the latest first. */
export const closedInnings = (match: ApiMatch) =>
  match.innings.filter(({ closed }) => closed).reverse();

/**
 * A card for each innings that is over, the latest first, with its summary.
 * @param queries the summary of each innings of {@link closedInnings}, in the same order
 */
export function toSummaryCards(match: ApiMatch, queries: readonly SummaryQuery[]): SummaryCard[] {
  return closedInnings(match).map((innings, index) => ({
    inningsId: innings.id,
    team: match.teams.find(({ id }) => id === innings.battingTeamId)?.name ?? 'Batting side',
    // The API numbers innings from 1 to 4.
    innings: `${ORDINAL[innings.number - 1] ?? 'Last'} innings`,
    score: { runs: innings.runs, wickets: innings.wickets, balls: innings.legalBalls },
    summary: toSummaryState(
      queries[index] ?? { data: undefined, isError: false, refetch: () => 0 },
    ),
  }));
}
