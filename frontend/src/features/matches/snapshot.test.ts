import { describe, expect, it } from '@jest/globals';
import { apiBall, apiMatch } from './matches.fixtures';
import { applyUpdate, countedBalls, type MatchSnapshot } from './snapshot';

const balls = (first: number, last: number) =>
  Array.from({ length: last - first + 1 }, (_, index) => apiBall(first + index));
const snapshot = (last: number): MatchSnapshot => ({
  match: apiMatch(last),
  balls: balls(1, last),
});
const numbers = (result: MatchSnapshot | null) => result?.balls.map(({ sequence }) => sequence);

describe('applyUpdate', () => {
  it('adds the new balls to the ones that are known', () => {
    const match = apiMatch(5);
    const next = applyUpdate(snapshot(3), { match, balls: balls(4, 5) });
    expect(next?.match).toBe(match);
    expect(numbers(next)).toEqual([1, 2, 3, 4, 5]);
  });

  it('takes a ball once, also if it arrives twice', () => {
    expect(numbers(applyUpdate(snapshot(3), { match: apiMatch(5), balls: balls(2, 5) }))).toEqual([
      1, 2, 3, 4, 5,
    ]);
  });

  it('accepts a change without a ball, such as a pause', () => {
    const paused = apiMatch(3, { simulation: { running: false, round: 1, previousResult: null } });
    const next = applyUpdate(snapshot(3), { match: paused, balls: [] });
    expect(next?.match.simulation?.running).toBe(false);
    expect(numbers(next)).toEqual([1, 2, 3]);
  });

  it('never goes back to an older state', () => {
    const current = snapshot(5);
    expect(applyUpdate(current, { match: apiMatch(4), balls: [] })).toBe(current);
  });

  it('notices that balls are missing', () => {
    expect(applyUpdate(snapshot(3), { match: apiMatch(6), balls: balls(5, 6) })).toBeNull();
    expect(applyUpdate(snapshot(3), { match: apiMatch(4), balls: [] })).toBeNull();
  });

  it('drops the balls of the round before when a new one begins', () => {
    const match = apiMatch(6, { firstSequence: 5 });
    expect(numbers(applyUpdate(snapshot(3), { match, balls: balls(4, 6) }))).toEqual([5, 6]);
    // Balls of the old round may be missing, because nobody sees them any more.
    expect(numbers(applyUpdate(snapshot(3), { match, balls: balls(5, 6) }))).toEqual([5, 6]);
  });

  it('starts with the first ball of a match', () => {
    const next = applyUpdate(snapshot(0), { match: apiMatch(1), balls: balls(1, 1) });
    expect(numbers(next)).toEqual([1]);
  });
});

describe('countedBalls', () => {
  it('leaves out a ball that is not in the score yet', () => {
    expect(countedBalls(apiMatch(2), balls(1, 3))).toHaveLength(2);
    expect(countedBalls(apiMatch(0), balls(1, 1))).toEqual([]);
  });
});
