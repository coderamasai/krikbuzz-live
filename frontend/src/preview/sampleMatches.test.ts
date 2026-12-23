import { describe, expect, it } from '@jest/globals';
import { totalRuns } from '../features/matches/format';
import { sampleDetail } from './sampleMatches';

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** Reviewers who know cricket will add the figures up, so they have to agree. */
describe('sample scorecard', () => {
  const { summary } = sampleDetail;
  const innings = sampleDetail.innings!;
  const { batting, bowling, extras, runsPerOver, recentOvers } = innings;
  const [first, chase] = summary.sides.map(({ innings }) => innings[0]!);

  it('agrees on runs', () => {
    expect(sum(batting.map(({ runs }) => runs)) + extras).toBe(chase!.runs);
    expect(sum(runsPerOver.map(({ runs }) => runs))).toBe(chase!.runs);
    for (const { number, balls } of recentOvers) {
      expect(totalRuns(balls)).toBe(runsPerOver[number - 1]!.runs);
    }
  });

  it('agrees on balls and wickets', () => {
    expect(sum(batting.map(({ balls }) => balls))).toBe(chase!.balls);
    expect(sum(bowling.map(({ balls }) => balls))).toBe(chase!.balls);
    expect(batting.filter(({ status }) => status !== 'not out')).toHaveLength(chase!.wickets);
    expect(sum(runsPerOver.map(({ wickets }) => wickets))).toBe(chase!.wickets);
  });

  it('agrees on the chase', () => {
    expect(innings.target).toBe(first!.runs + 1);
    expect(innings.ballsRemaining).toBe(120 - chase!.balls);
    expect(summary.note).toBe(
      `Copper Valley need ${innings.target! - chase!.runs} runs from ${innings.ballsRemaining} balls`,
    );
  });
});
