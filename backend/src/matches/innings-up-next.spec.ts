import { describe, expect, it } from '@jest/globals';
import type { Innings } from './innings.entity.js';
import { inningsUpNext } from './innings-up-next.js';

const innings = (round: number, number: number, closed: boolean): Innings =>
  ({ id: `${round}-${number}`, round, number, closedAt: closed ? new Date() : null }) as Innings;

const place = (round: number, latest: Innings | null) => {
  const { round: nextRound, number, current, previous } = inningsUpNext(round, latest);
  return [nextRound, number, current?.id ?? null, previous?.id ?? null];
};

describe('inningsUpNext', () => {
  it('starts the first innings of the round before its first ball', () => {
    expect(place(3, null)).toEqual([3, 1, null, null]);
  });

  it('goes on with an innings that is in play', () => {
    expect(place(3, innings(3, 1, false))).toEqual([3, 1, '3-1', null]);
    expect(place(3, innings(3, 2, false))).toEqual([3, 2, '3-2', null]);
  });

  it('starts the second innings once the first is over', () => {
    expect(place(3, innings(3, 1, true))).toEqual([3, 2, null, '3-1']);
  });

  it('starts a new round once the second innings is over', () => {
    expect(place(3, innings(3, 2, true))).toEqual([4, 1, null, null]);
  });
});
