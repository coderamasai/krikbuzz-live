import type { PlayerRole, WicketKind } from '@krikbuzz/shared';
import type { Delivery } from '../scoring/delivery.js';
import {
  currentOver,
  mayBowl,
  nextPosition,
  yetToBat,
  type InningsState,
} from '../scoring/innings.js';
import { pick, pickWeighted, type Random } from './random.js';

export type FindRole = (playerId: string) => PlayerRole;

/** How often each thing happens in 1,000 balls of a T20, roughly. */
const OUTCOMES = {
  dot: 325,
  one: 365,
  two: 65,
  three: 5,
  four: 110,
  six: 48,
  wicket: 44,
  wide: 30,
  noBall: 6,
  bye: 5,
  legBye: 12,
};
type Outcome = keyof typeof OUTCOMES;

const WICKETS: Record<WicketKind, number> = {
  caught: 58,
  bowled: 18,
  lbw: 10,
  run_out: 8,
  stumped: 5,
  hit_wicket: 1,
};

/** Fours in the powerplay, risks at the end, and bowlers who bat less well. */
function weightsFor(state: InningsState, striker: PlayerRole): Record<Outcome, number> {
  const weights = { ...OUTCOMES };
  const scale = (factors: Partial<Record<Outcome, number>>) => {
    for (const [key, factor] of Object.entries(factors) as [Outcome, number][]) {
      weights[key] *= factor;
    }
  };
  const { oversLimit } = state.setup;
  const progress = oversLimit === null ? 0.5 : nextPosition(state).over / oversLimit;
  if (progress < 0.3) scale({ four: 1.3, dot: 1.1, one: 0.85 });
  if (progress >= 0.8) scale({ six: 1.8, four: 1.2, wicket: 1.6, dot: 0.75, two: 1.3 });
  if (striker === 'bowler') scale({ wicket: 1.9, four: 0.55, six: 0.5, dot: 1.35 });
  return weights;
}

/** The bowlers take turns, so that nobody runs out of overs before the innings ends. */
function chooseBowler(state: InningsState, roleOf: FindRole, random: Random): string {
  const over = currentOver(state);
  if (over) return over.bowlerId;
  const allowed = state.setup.fieldingIds.filter((id) => mayBowl(state, id));
  const regular = allowed.filter((id) => ['bowler', 'all_rounder'].includes(roleOf(id)));
  const candidates = regular.length > 0 ? regular : allowed;
  const oversOf = (id: string) => state.overs.filter((each) => each.bowlerId === id).length;
  const fewest = Math.min(...candidates.map(oversOf));
  return pick(
    random,
    candidates.filter((id) => oversOf(id) === fewest),
  );
}

function chooseFielder(
  kind: WicketKind,
  bowlerId: string,
  fieldingIds: readonly string[],
  roleOf: FindRole,
  random: Random,
): string | null {
  switch (kind) {
    case 'caught':
      return pick(random, fieldingIds);
    case 'stumped':
      return fieldingIds.find((id) => roleOf(id) === 'wicket_keeper') ?? null;
    case 'run_out':
      return pick(
        random,
        fieldingIds.filter((id) => id !== bowlerId),
      );
    case 'bowled':
    case 'lbw':
    case 'hit_wicket':
      return null;
  }
}

/** Invents the next ball. It always follows the rules, whatever the state of the innings. */
export function simulateDelivery(state: InningsState, roleOf: FindRole, random: Random): Delivery {
  const { target, fieldingIds } = state.setup;
  const waiting = yetToBat(state);
  const nextIn = () => {
    const id = waiting.shift();
    if (id === undefined) throw new Error('There is nobody left to bat');
    return id;
  };
  const strikerId = state.strikerId ?? nextIn();
  const nonStrikerId = state.nonStrikerId ?? nextIn();
  const bowlerId = chooseBowler(state, roleOf, random);

  // The match ends with the winning run, so the batters never run more than they need.
  const needed = target === null ? Infinity : target - state.runs;
  const run = (runs: number) => Math.min(runs, needed);

  const ball: Delivery = {
    strikerId,
    nonStrikerId,
    bowlerId,
    runsOffBat: 0,
    wides: 0,
    noBalls: 0,
    byes: 0,
    legByes: 0,
    boundary: false,
    wicket: null,
  };

  switch (pickWeighted(random, weightsFor(state, roleOf(strikerId)))) {
    case 'dot':
      return ball;
    case 'one':
      return { ...ball, runsOffBat: 1 };
    case 'two':
      return { ...ball, runsOffBat: run(2) };
    case 'three':
      return { ...ball, runsOffBat: run(3) };
    case 'four':
      return { ...ball, runsOffBat: 4, boundary: true };
    case 'six':
      return { ...ball, runsOffBat: 6, boundary: true };
    case 'bye':
      return { ...ball, byes: run(pick(random, [1, 1, 2])) };
    case 'legBye':
      return random() < 0.1
        ? { ...ball, legByes: 4, boundary: true }
        : { ...ball, legByes: run(pick(random, [1, 1, 1, 2])) };
    case 'wide':
      return random() < 0.06
        ? { ...ball, wides: 5, boundary: true }
        : { ...ball, wides: run(pick(random, [1, 1, 1, 1, 1, 1, 1, 2])) };
    case 'noBall': {
      // The penalty run alone can win the match, and then nothing more counts.
      const runs = needed <= 1 ? 0 : pick(random, [0, 0, 1, 1, 4, 6]);
      return { ...ball, noBalls: 1, runsOffBat: runs, boundary: runs >= 4 };
    }
    case 'wicket': {
      // A free hit protects the batter, so the chance is only a miss.
      if (state.freeHit) return ball;
      const kind = pickWeighted(random, WICKETS);
      const fielderId = chooseFielder(kind, bowlerId, fieldingIds, roleOf, random);
      if (kind === 'run_out') {
        const runsOffBat = needed > 1 && random() < 0.5 ? 1 : 0;
        const dismissedId = pick(random, [strikerId, nonStrikerId]);
        return { ...ball, runsOffBat, wicket: { kind, dismissedId, fielderId } };
      }
      const wides = kind === 'stumped' && needed > 1 && random() < 0.3 ? 1 : 0;
      return { ...ball, wides, wicket: { kind, dismissedId: strikerId, fielderId } };
    }
  }
}
