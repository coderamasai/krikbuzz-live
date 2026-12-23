import { describe, expect, it } from '@jest/globals';
import { formatOvers, runsPerOver, strikeRate } from './rates.js';
import { decideResult, describeResult } from './result.js';

describe('formatOvers', () => {
  it.each([
    [0, '0.0'],
    [5, '0.5'],
    [6, '1.0'],
    [75, '12.3'],
    [120, '20.0'],
  ])('writes %i legal balls as %s', (balls, overs) => {
    expect(formatOvers(balls)).toBe(overs);
  });
});

describe('rates', () => {
  it('uses balls, not the decimal of the overs', () => {
    // 100 runs in 12.3 overs are 8.00 an over, not 100 / 12.3 = 8.13.
    expect(runsPerOver(100, 75)).toBe(8);
  });

  it('rounds to two decimals', () => {
    expect(runsPerOver(10, 7)).toBe(8.57);
    expect(strikeRate(2, 3)).toBe(66.67);
  });

  it('is null before the first ball', () => {
    expect(runsPerOver(5, 0)).toBeNull();
    expect(strikeRate(0, 0)).toBeNull();
  });
});

describe('decideResult', () => {
  const names = (id: string) => ({ a: 'Alphas', b: 'Betas' })[id] ?? '';
  const result = (first: [number, number], chase: [number, number]) =>
    describeResult(
      decideResult(
        { battingTeamId: 'a', runs: first[0], wickets: first[1] },
        { battingTeamId: 'b', runs: chase[0], wickets: chase[1] },
      ),
      names,
    );

  it('gives a successful chase by the wickets in hand', () => {
    expect(result([150, 6], [151, 4])).toBe('Betas won by 6 wickets');
    expect(result([150, 6], [152, 9])).toBe('Betas won by 1 wicket');
  });

  it('gives a defended total by runs', () => {
    expect(result([150, 6], [120, 10])).toBe('Alphas won by 30 runs');
    expect(result([150, 6], [149, 3])).toBe('Alphas won by 1 run');
  });

  it('knows a tie', () => {
    expect(result([150, 6], [150, 9])).toBe('Match tied');
  });
});
