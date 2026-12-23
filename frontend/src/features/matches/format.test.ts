import { describe, expect, it } from '@jest/globals';
import {
  ballMark,
  describeBall,
  describeScore,
  formatOvers,
  formatRate,
  formatScore,
  formatStart,
} from './format';

describe('cricket formatting', () => {
  it('counts overs in sixes', () => {
    expect([0, 5, 6, 100, 120].map(formatOvers)).toEqual(['0.0', '0.5', '1.0', '16.4', '20.0']);
  });

  it('drops the wickets once a side is all out', () => {
    expect(formatScore({ runs: 159, wickets: 5 })).toBe('159/5');
    expect(formatScore({ runs: 212, wickets: 10 })).toBe('212');
    expect(describeScore({ runs: 159, wickets: 5, balls: 100 })).toBe('159 for 5 after 16.4 overs');
    expect(describeScore({ runs: 212, wickets: 10, balls: 290 })).toBe(
      '212 all out after 48.2 overs',
    );
  });

  it('works out run rates and strike rates', () => {
    expect(formatRate(159, 100)).toBe('9.54');
    expect(formatRate(57, 34, 100)).toBe('167.6');
    expect(formatRate(0, 0)).toBe('–');
  });

  it.each([
    [{ kind: 'runs', runs: 0 }, '•', 'No run'],
    [{ kind: 'runs', runs: 1 }, '1', '1 run'],
    [{ kind: 'runs', runs: 6 }, '6', '6 runs'],
    [{ kind: 'wicket', runs: 0 }, 'W', 'Wicket'],
    [{ kind: 'wide', runs: 1 }, 'wd', '1 run, wide'],
    [{ kind: 'leg_bye', runs: 2 }, '2lb', '2 runs, leg bye'],
  ] as const)('marks %j as %s', (ball, mark, description) => {
    expect(ballMark(ball)).toBe(mark);
    expect(describeBall(ball)).toBe(description);
  });

  it("shows start times in the reader's time zone", () => {
    const options = { locale: 'en-GB', timeZone: 'Asia/Kolkata' };
    expect(formatStart('2027-01-02T14:00:00Z', options)).toEqual({
      day: 'Sat 2 Jan',
      time: '19:30',
    });
  });
});
