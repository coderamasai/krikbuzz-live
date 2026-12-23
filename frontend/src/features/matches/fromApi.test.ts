import { describe, expect, it } from '@jest/globals';
import type { Scorecard } from '@krikbuzz/shared';
import { toBall, toMatchDetail, toMatchSummary } from './fromApi';
import { apiBall, apiMatch, apiScorecard, AWAY } from './matches.fixtures';

const chase = (changes: Partial<Scorecard> = {}) =>
  apiMatch(0, {
    status: 'live',
    startsAt: '2026-01-01T12:00:00.000Z',
    simulation: { running: true, round: 1, previousResult: null },
    scorecards: [
      apiScorecard(120, { closed: true }),
      apiScorecard(75, {
        number: 2,
        battingTeamId: AWAY.id,
        target: 121,
        chase: { runsNeeded: 46, ballsRemaining: 45, requiredRunRate: 6.13 },
        ...changes,
      }),
    ],
  });

describe('toMatchSummary', () => {
  it('describes a match that has not started', () => {
    const summary = toMatchSummary(apiMatch(0));

    expect(summary).toMatchObject({ status: 'upcoming', startsAt: null, isPaused: false });
    expect(summary.note).toBeUndefined();
    expect(summary.battingSide).toBeUndefined();
  });

  it('describes the first innings', () => {
    expect(toMatchSummary(apiMatch(9))).toMatchObject({
      status: 'live',
      battingSide: 0,
      sides: [{ innings: [{ runs: 9, wickets: 0, balls: 9 }] }, { innings: [] }],
      note: 'First innings',
      noteDetail: 'Run rate 6.00',
    });
  });

  it('describes the break between the innings', () => {
    const match = apiMatch(120, { scorecards: [apiScorecard(120, { closed: true })] });

    expect(toMatchSummary(match)).toMatchObject({
      note: 'Innings break',
      noteDetail: 'Away Side need 121 to win',
    });
  });

  it('describes the chase, down to the last run and ball', () => {
    expect(toMatchSummary(chase())).toMatchObject({
      battingSide: 1,
      note: 'Away Side need 46 runs from 45 balls',
      noteDetail: 'Second innings, run rate 6.00',
    });
    expect(toMatchSummary(chase({ runs: 120, legalBalls: 119 })).note).toBe(
      'Away Side need 1 run from 1 ball',
    );
  });

  it('gives the result of a completed match', () => {
    const match = { ...chase(), status: 'completed' as const, result: 'Home Side won by 3 runs' };

    const summary = toMatchSummary(match);
    expect(summary).toMatchObject({ status: 'completed', note: 'Home Side won by 3 runs' });
    expect(summary.battingSide).toBeUndefined();
  });

  it('marks a match as paused only while it is in progress', () => {
    const stopped = { running: false, round: 1, previousResult: null };

    expect(toMatchSummary(apiMatch(9, { simulation: stopped })).isPaused).toBe(true);
    expect(toMatchSummary(apiMatch(0, { simulation: stopped })).isPaused).toBe(false);
    expect(toMatchSummary(apiMatch(9, { simulation: null })).isPaused).toBe(false);
  });
});

describe('toBall', () => {
  const none = { wides: 0, noBalls: 0, byes: 0, legByes: 0 };
  const player = apiBall(1).striker;

  it.each([
    ['runs', apiBall(1, { runs: 4 })],
    ['wide', apiBall(1, { runs: 1, extras: { ...none, wides: 1 } })],
    ['no_ball', apiBall(1, { runs: 5, extras: { ...none, noBalls: 1 } })],
    ['bye', apiBall(1, { runs: 2, extras: { ...none, byes: 2 } })],
    ['leg_bye', apiBall(1, { runs: 1, extras: { ...none, legByes: 1 } })],
    [
      'wicket',
      apiBall(1, {
        runs: 1,
        extras: { ...none, wides: 1 },
        wicket: { kind: 'stumped', player, fielder: null },
      }),
    ],
  ] as const)('recognises %s', (kind, ball) => {
    expect(toBall(ball)).toEqual({ kind, runs: ball.runs });
  });
});

describe('toMatchDetail', () => {
  it('has no innings before the first ball', () => {
    expect(toMatchDetail({ match: apiMatch(0), balls: [] }).innings).toBeNull();
  });

  it('lists the newest balls and overs first', () => {
    const balls = Array.from({ length: 32 }, (_, index) => apiBall(index + 1));
    const { innings } = toMatchDetail({ match: apiMatch(32), balls });

    expect(
      innings!.recentOvers.map(({ number, balls: inOver }) => [number, inOver.length]),
    ).toEqual([
      [6, 2],
      [5, 6],
      [4, 6],
      [3, 6],
    ]);
    expect(innings!.commentary).toHaveLength(32);
    expect(innings!.commentary[0]).toMatchObject({ over: '5.2', text: 'Ball number 32.' });
  });

  it('shows only the innings that is being played', () => {
    const balls = [apiBall(1), apiBall(2), apiBall(3, { innings: 2, over: 0, ball: 1 })];
    const { innings } = toMatchDetail({ match: chase(), balls });

    expect(innings).toMatchObject({ battingSide: 1, target: 121, ballsRemaining: 45 });
    expect(innings!.commentary.map((entry) => entry.over)).toEqual(['0.1']);
  });
});
