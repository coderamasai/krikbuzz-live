import { describe, expect, it, jest } from '@jest/globals';
import type { InningsAiSummary, InningsHighlight } from '@krikbuzz/shared';
import { apiMatch, apiScorecard, AWAY, HOME, inningsId } from '../matches/matches.fixtures';
import {
  closedInnings,
  isSettled,
  newer,
  PENDING,
  throughOf,
  toNews,
  toSummaryCards,
  toSummaryState,
  withEvent,
} from './summaryCards';

const HIGHLIGHTS: InningsHighlight[] = [
  { title: 'Home Side make 120', description: 'Home Side made 120 in 20.0 overs.' },
  { title: 'Sam Striker top-scores', description: 'Sam Striker made 64 from 41 balls.' },
  { title: 'Bo Bowler takes 3/18', description: 'Bo Bowler took 3 wickets for 18 runs.' },
];

function summary(changes: Partial<InningsAiSummary> = {}): InningsAiSummary {
  return {
    matchId: 'demo',
    inningsId: inningsId(1),
    innings: 1,
    round: 1,
    battingTeam: HOME,
    score: { runs: 120, wickets: 6, legalBalls: 120, overs: '20.0' },
    status: 'pending',
    highlights: null,
    summarySeq: null,
    generatedAt: null,
    ...changes,
  };
}
const READY = summary({
  status: 'ready',
  highlights: HIGHLIGHTS,
  summarySeq: 4,
  generatedAt: '2026-12-22T20:00:00.000Z',
});
const UNAVAILABLE = summary({ status: 'unavailable', summarySeq: 5 });

describe('the summary of an innings', () => {
  it('is settled once it is ready or unavailable', () => {
    expect(
      [READY, UNAVAILABLE, summary(), summary({ status: 'in_progress' }), undefined].map(isSettled),
    ).toEqual([true, true, false, false, false]);
  });

  it('never goes back to pending because of an answer that was on its way', () => {
    expect(newer(READY, summary())).toBe(READY);
    expect(newer(UNAVAILABLE, summary())).toBe(UNAVAILABLE);
    const fetched = summary({ ...READY });
    expect(newer(summary(), fetched)).toBe(fetched);
    expect(newer(undefined, fetched)).toBe(fetched);
  });

  it('keeps of an answer from the API only what the match does not say', () => {
    expect(toNews(READY)).toEqual({ status: 'ready', highlights: HIGHLIGHTS, summarySeq: 4 });
    expect(toNews(summary())).toEqual(PENDING);
  });

  it('takes the highlights that arrive live, once', () => {
    const event = {
      type: 'innings:summary' as const,
      matchId: 'demo',
      inningsId: inningsId(1),
      highlights: HIGHLIGHTS,
      summarySeq: 4,
    };
    const pending = toNews(summary());

    const ready = withEvent(pending, event);

    expect(ready).toEqual({ status: 'ready', highlights: HIGHLIGHTS, summarySeq: 4 });
    expect(withEvent(ready, { ...event, highlights: [...HIGHLIGHTS].reverse() })).toBe(ready);
    expect(withEvent(toNews(UNAVAILABLE), event)).toEqual(toNews(UNAVAILABLE));
  });

  it('learns live that an innings has no summary, and makes none up', () => {
    const unavailable = withEvent(summary(), {
      type: 'innings:summary:unavailable',
      matchId: 'demo',
      inningsId: inningsId(1),
      summarySeq: 5,
    });

    expect(unavailable).toEqual({ status: 'unavailable', highlights: null, summarySeq: 5 });
  });

  it('needs nothing but the live news, also for an innings that the page has not read', () => {
    expect(
      withEvent(undefined, {
        type: 'innings:summary:unavailable',
        matchId: 'demo',
        inningsId: inningsId(1),
        summarySeq: 5,
      }),
    ).toEqual({ status: 'unavailable', highlights: null, summarySeq: 5 });
    expect(
      withEvent(undefined, {
        type: 'innings:summary',
        matchId: 'demo',
        inningsId: inningsId(1),
        highlights: HIGHLIGHTS,
        summarySeq: 4,
      }),
    ).toEqual({ status: 'ready', highlights: HIGHLIGHTS, summarySeq: 4 });
  });

  it('goes on from the newest settled summary that the page has', () => {
    expect(throughOf([READY, summary(), undefined])).toBe(4);
    expect(throughOf([READY, UNAVAILABLE])).toBe(5);
    expect(throughOf([summary(), undefined])).toBeUndefined();
    expect(throughOf([])).toBeUndefined();
  });
});

describe('the summary cards of a match', () => {
  const first = apiScorecard(120, { number: 1, wickets: 10, closed: true });
  const second = apiScorecard(30, { number: 2, battingTeamId: AWAY.id, target: 121 });

  it('are shown only for innings that are over, the latest first', () => {
    expect(
      closedInnings(apiMatch(150, { scorecards: [first, second] })).map(({ id }) => id),
    ).toEqual([inningsId(1)]);
    const over = apiScorecard(121, { number: 2, battingTeamId: AWAY.id, closed: true });
    expect(closedInnings(apiMatch(241, { scorecards: [first, over] })).map(({ id }) => id)).toEqual(
      [inningsId(2), inningsId(1)],
    );
  });

  it('carry the team, the innings and its final score from the scorecard', () => {
    const match = apiMatch(150, { scorecards: [first, second] });

    expect(toSummaryCards(match, [{ data: READY, isError: false, refetch: () => 0 }])).toEqual([
      {
        inningsId: inningsId(1),
        team: 'Home Side',
        innings: 'First innings',
        score: { runs: 120, wickets: 10, balls: 120 },
        summary: { status: 'ready', highlights: HIGHLIGHTS },
      },
    ]);
  });

  it('say what is known, and nothing that is not', () => {
    const refetch = jest.fn();
    expect(toSummaryState({ data: summary(), isError: false, refetch })).toEqual({
      status: 'pending',
    });
    // An innings that the page saw end over the live connection.
    expect(toSummaryState({ data: PENDING, isError: false, refetch })).toEqual({
      status: 'pending',
    });
    expect(
      toSummaryState({ data: summary({ status: 'in_progress' }), isError: false, refetch }),
    ).toEqual({
      status: 'pending',
    });
    expect(toSummaryState({ data: UNAVAILABLE, isError: false, refetch })).toEqual({
      status: 'unavailable',
    });
    expect(toSummaryState({ data: undefined, isError: false, refetch })).toEqual({
      status: 'loading',
    });
    const failed = toSummaryState({ data: undefined, isError: true, refetch });
    expect(failed.status).toBe('error');
    if (failed.status === 'error') failed.onRetry();
    expect(refetch).toHaveBeenCalledTimes(1);
    // What the page has stays on screen while a later read fails.
    expect(toSummaryState({ data: READY, isError: true, refetch }).status).toBe('ready');
  });
});
