import { describe, expect, it } from '@jest/globals';
import type { MatchDetail, Scorecard } from '@krikbuzz/shared';
import { apiMatch, apiScorecard, AWAY, HOME } from '../matches/matches.fixtures';
import { findOvers } from './overs';

const overs = (match: MatchDetail) => {
  const { inPlay, open } = findOvers(match, 2);
  return {
    inPlay: inPlay && [inPlay.innings, inPlay.over, inPlay.runs, inPlay.legalBalls],
    open: open.map(({ innings, over, ballsLeft }) => [innings, over, ballsLeft]),
  };
};
const withCard = (balls: number, changes: Partial<Scorecard>) =>
  apiMatch(balls, { scorecards: [apiScorecard(balls, changes)] });

describe('findOvers', () => {
  it.each([
    [
      'before the first ball',
      apiMatch(0),
      null,
      [
        [1, 0, 0],
        [1, 1, null],
      ],
    ],
    [
      'after one ball',
      apiMatch(1),
      [1, 0, 1, 1],
      [
        [1, 1, 5],
        [1, 2, null],
      ],
    ],
    [
      'in the middle of an over',
      apiMatch(9),
      [1, 1, 3, 3],
      [
        [1, 2, 3],
        [1, 3, null],
      ],
    ],
    [
      'between two overs',
      apiMatch(12),
      null,
      [
        [1, 2, 0],
        [1, 3, null],
      ],
    ],
    [
      'in the second last over',
      apiMatch(110),
      [1, 18, 2, 2],
      [
        [1, 19, 4],
        [2, 0, null],
      ],
    ],
    [
      'in the last over',
      apiMatch(118),
      [1, 19, 4, 4],
      [
        [2, 0, 2],
        [2, 1, null],
      ],
    ],
  ])('looks two overs ahead %s', (_, match, inPlay, open) => {
    expect(overs(match)).toEqual({ inPlay, open });
  });

  it('counts an over as started by a wide', () => {
    const overSummaries = [{ runs: 1, wickets: 0, legalBalls: 0 }];
    expect(overs(withCard(0, { overSummaries }))).toEqual({
      inPlay: [1, 0, 1, 0],
      open: [
        [1, 1, 6],
        [1, 2, null],
      ],
    });
  });

  it('goes on with the other innings when one is over early', () => {
    const match = withCard(40, { closed: true });
    expect(overs(match)).toEqual({
      inPlay: null,
      open: [
        [2, 0, 0],
        [2, 1, null],
      ],
    });
    expect(findOvers(match, 1).open[0]?.battingTeamId).toBe(AWAY.id);
  });

  it('knows who bats, except before the toss', () => {
    expect(findOvers(apiMatch(9), 1).open[0]?.battingTeamId).toBe(HOME.id);
    expect(findOvers(apiMatch(0), 1).open[0]?.battingTeamId).toBeNull();
  });

  const second = (balls: number, changes: Partial<MatchDetail> = {}) =>
    apiMatch(balls, {
      scorecards: [
        apiScorecard(120, { closed: true }),
        apiScorecard(balls, { number: 2, closed: changes.status === 'completed' }),
      ],
      ...changes,
    });

  it('offers nothing after the last over of the match', () => {
    expect(overs(second(110)).open).toEqual([[2, 19, 4]]);
    expect(overs(second(115))).toEqual({ inPlay: [2, 19, 1, 1], open: [] });
  });

  it('offers the first overs of the next game once a simulated match is over', () => {
    const match = second(120, {
      status: 'completed',
      simulation: { running: true, round: 3, previousResult: null },
    });
    expect(findOvers(match, 2)).toEqual({
      inPlay: null,
      open: [
        { round: 4, innings: 1, over: 0, battingTeamId: null, ballsLeft: 0 },
        { round: 4, innings: 1, over: 1, battingTeamId: null, ballsLeft: null },
      ],
    });
  });

  it('offers nothing once a match is over that is not played again', () => {
    const match = second(120, { status: 'completed', simulation: null });
    expect(overs(match)).toEqual({ inPlay: null, open: [] });
  });

  it('keeps to the first innings until the first ball, as nobody knows who bats second', () => {
    const before = findOvers(apiMatch(0), 25).open;
    expect(before.map(({ innings }) => innings)).toEqual(Array.from({ length: 20 }, () => 1));
    const after = findOvers(apiMatch(1), 25).open;
    expect(after.map(({ innings, over }) => [innings, over]).slice(18, 21)).toEqual([
      [1, 19],
      [2, 0],
      [2, 1],
    ]);
  });

  it('offers nothing if the number of overs is unlimited', () => {
    expect(overs(apiMatch(9, { format: 'test', oversPerInnings: null }))).toEqual({
      inPlay: null,
      open: [],
    });
  });

  it('keeps the round of a simulated match', () => {
    const match = apiMatch(9, {
      simulation: { running: true, round: 4, previousResult: null },
    });
    const { inPlay, open } = findOvers(match, 2);
    expect([inPlay, ...open].map((over) => over?.round)).toEqual([4, 4, 4]);
  });
});
