import { describe, expect, it } from '@jest/globals';
import type { PlayerRole } from '@krikbuzz/shared';
import { isLegal, totalRuns, type Delivery } from '../scoring/delivery.js';
import {
  applyDelivery,
  startInnings,
  type InningsSetup,
  type InningsState,
} from '../scoring/innings.js';
import { writeCommentary } from './commentary.js';
import type { Random } from './random.js';
import { simulateDelivery } from './simulate-delivery.js';

/** Repeatable random numbers (mulberry32). */
function seeded(seed: number): Random {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** The same shape as the seeded teams: five batters, three all-rounders, three bowlers. */
const roleAt = (index: number): PlayerRole => {
  if (index === 4) return 'wicket_keeper';
  if (index < 5) return 'batter';
  return index < 8 ? 'all_rounder' : 'bowler';
};
const team = (prefix: string) => Array.from({ length: 11 }, (_, index) => `${prefix} P${index}`);
const roleOf = (id: string) => roleAt(Number(id.split(' P')[1]));

interface Played {
  state: InningsState;
  balls: Delivery[];
  commentary: string[];
}

function playInnings(random: Random, target: number | null): Played {
  const setup: InningsSetup = {
    battingIds: team(target === null ? 'A' : 'B'),
    fieldingIds: team(target === null ? 'B' : 'A'),
    oversLimit: 20,
    oversPerBowler: 4,
    freeHits: true,
    target,
  };
  const balls: Delivery[] = [];
  const commentary: string[] = [];
  let state = startInnings(setup);
  while (!state.end) {
    const ball = simulateDelivery(state, roleOf, random);
    commentary.push(writeCommentary(state, ball, (id) => id, random));
    // Throws if the simulator ever breaks a rule of the game.
    state = applyDelivery(state, ball);
    balls.push(ball);
  }
  return { state, balls, commentary };
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

describe('simulateDelivery', () => {
  const innings = Array.from({ length: 400 }, (_, seed) => {
    const random = seeded(seed);
    const first = playInnings(random, null);
    return [first, playInnings(random, first.state.runs + 1)] as const;
  }).flat();
  const balls = innings.flatMap((each) => each.balls);

  it('always plays an innings to the end by the rules', () => {
    const ends = new Set(innings.map(({ state }) => state.end));

    expect(ends).toEqual(new Set(['all_out', 'overs_complete', 'target_reached']));
  });

  it('agrees with totals that are added up separately', () => {
    for (const { state, balls: played } of innings) {
      expect(state.runs).toBe(sum(played.map(totalRuns)));
      expect(state.legalBalls).toBe(played.filter(isLegal).length);
      expect(state.wickets).toBe(played.filter((ball) => ball.wicket).length);

      const { wides, noBalls, byes, legByes } = state.extras;
      const batters = sum(state.batters.map((batter) => batter.runs));
      const bowlers = sum(state.bowlers.map((bowler) => bowler.runs));
      expect(batters + wides + noBalls + byes + legByes).toBe(state.runs);
      expect(bowlers + byes + legByes).toBe(state.runs);
      expect(sum(state.overs.map((over) => over.runs))).toBe(state.runs);
      expect(sum(state.bowlers.map((bowler) => bowler.legalBalls))).toBe(state.legalBalls);
      for (const bowler of state.bowlers) expect(bowler.legalBalls).toBeLessThanOrEqual(24);
    }
  });

  it('never runs past the winning run', () => {
    for (const { state, balls: played } of innings) {
      const last = played.at(-1);
      if (state.end !== 'target_reached' || !last || last.boundary) continue;
      expect(state.runs).toBe(state.setup.target);
    }
  });

  it('is varied: every kind of ball and wicket turns up', () => {
    const kindsOfBall: Record<string, (ball: Delivery) => boolean> = {
      dot: (ball) => totalRuns(ball) === 0 && !ball.wicket,
      one: (ball) => ball.runsOffBat === 1,
      two: (ball) => ball.runsOffBat === 2,
      three: (ball) => ball.runsOffBat === 3,
      four: (ball) => ball.runsOffBat === 4 && ball.boundary,
      six: (ball) => ball.runsOffBat === 6,
      wide: (ball) => ball.wides > 0,
      noBall: (ball) => ball.noBalls > 0,
      byes: (ball) => ball.byes > 0,
      legByes: (ball) => ball.legByes > 0,
    };
    const missing = Object.keys(kindsOfBall).filter((kind) => {
      const matches = kindsOfBall[kind];
      return !matches || !balls.some(matches);
    });
    expect(missing).toEqual([]);

    const kindsOfWicket = new Set(balls.flatMap((ball) => ball.wicket?.kind ?? []));
    expect([...kindsOfWicket].sort()).toEqual([
      'bowled',
      'caught',
      'hit_wicket',
      'lbw',
      'run_out',
      'stumped',
    ]);
  });

  it('is realistic: totals and wickets are those of a T20', () => {
    const firsts = innings.filter(({ state }) => state.setup.target === null);
    const average = sum(firsts.map(({ state }) => state.runs)) / firsts.length;
    const wickets = sum(firsts.map(({ state }) => state.wickets)) / firsts.length;
    const chasesWon = innings.filter(({ state }) => state.end === 'target_reached').length;

    expect(average).toBeGreaterThan(140);
    expect(average).toBeLessThan(185);
    expect(wickets).toBeGreaterThan(5);
    expect(wickets).toBeLessThan(8.5);
    expect(chasesWon / firsts.length).toBeGreaterThan(0.3);
    expect(chasesWon / firsts.length).toBeLessThan(0.7);
  });

  it('writes commentary that fits the ball', () => {
    const wrong = innings.flatMap(({ balls: played, commentary }) =>
      played.flatMap((ball, index) => {
        const line = commentary[index] ?? '';
        const fits =
          line.length <= 500 &&
          !/undefined|null|NaN|false|\s{2}/.test(line) &&
          line.includes('OUT!') === (ball.wicket !== null) &&
          line.includes('Wide') === ball.wides > 0 &&
          line.includes('No-ball') === ball.noBalls > 0;
        return fits ? [] : [{ ball, line }];
      }),
    );

    expect(wrong).toEqual([]);
  });
});
