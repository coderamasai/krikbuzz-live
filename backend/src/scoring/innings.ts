import {
  assertPossible,
  endsChanged,
  isCreditedToBowler,
  isFaced,
  isLegal,
  runsConceded,
  totalRuns,
  type Delivery,
  type Wicket,
} from './delivery.js';
import { BALLS_PER_OVER } from './rates.js';
import { ScoringError } from './scoring-error.js';

/** Fixed before the first ball. */
export interface InningsSetup {
  /** The players who may bat. The side is all out when only one is left. */
  battingIds: readonly string[];
  /** The other team. Any of them may bowl. */
  fieldingIds: readonly string[];
  /** Null means unlimited overs. */
  oversLimit: number | null;
  /** Null means a bowler has no limit. */
  oversPerBowler: number | null;
  /** The ball after a no-ball is a free hit. */
  freeHits: boolean;
  /** Runs that win the match. Null for the side that bats first. */
  target: number | null;
}

export interface Batter {
  playerId: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  dismissal: (Pick<Wicket, 'kind' | 'fielderId'> & { bowlerId: string }) | null;
}

export interface Bowler {
  playerId: string;
  legalBalls: number;
  runs: number;
  wickets: number;
  maidens: number;
  wides: number;
  noBalls: number;
}

export interface Over {
  bowlerId: string;
  runs: number;
  /** The part of `runs` that is charged to the bowler. None in a full over makes a maiden. */
  conceded: number;
  wickets: number;
  legalBalls: number;
}

export type InningsEnd = 'all_out' | 'overs_complete' | 'target_reached';

/** Everything that can be known about an innings, worked out from its balls. Never changed in place. */
export interface InningsState {
  setup: InningsSetup;
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: { wides: number; noBalls: number; byes: number; legByes: number };
  /** In the order they came in. */
  batters: readonly Batter[];
  /** In the order they first bowled. */
  bowlers: readonly Bowler[];
  /** One for each over that has started. */
  overs: readonly Over[];
  /** Null before the first ball, and after a wicket until the next batter faces up. */
  strikerId: string | null;
  nonStrikerId: string | null;
  partnership: { runs: number; balls: number };
  freeHit: boolean;
  /** Why the innings is over, or null while it goes on. */
  end: InningsEnd | null;
}

export function startInnings(setup: InningsSetup): InningsState {
  return {
    setup,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
    batters: [],
    bowlers: [],
    overs: [],
    strikerId: null,
    nonStrikerId: null,
    partnership: { runs: 0, balls: 0 },
    freeHit: false,
    end: null,
  };
}

/** The over that is being bowled, or null between overs. */
export function currentOver(state: InningsState): Over | null {
  const over = state.overs.at(-1);
  return over && over.legalBalls < BALLS_PER_OVER ? over : null;
}

/** Where the next delivery belongs: overs count from 0 and balls from 1. */
export function nextPosition(state: InningsState): { over: number; ball: number } {
  return {
    over: Math.floor(state.legalBalls / BALLS_PER_OVER),
    ball: (state.legalBalls % BALLS_PER_OVER) + 1,
  };
}

/** Whether this player may bowl the next ball. */
export function mayBowl(state: InningsState, playerId: string): boolean {
  const { fieldingIds, oversPerBowler } = state.setup;
  if (!fieldingIds.includes(playerId)) return false;
  const over = currentOver(state);
  if (over) return over.bowlerId === playerId;
  if (state.overs.at(-1)?.bowlerId === playerId) return false;
  const bowled = state.overs.filter((each) => each.bowlerId === playerId).length;
  return oversPerBowler === null || bowled < oversPerBowler;
}

/** Players who have not come in yet, in the order of the team list. */
export function yetToBat(state: InningsState): string[] {
  const batted = new Set(state.batters.map((batter) => batter.playerId));
  return state.setup.battingIds.filter((id) => !batted.has(id));
}

function assertBatters(state: InningsState, ball: Delivery): void {
  const waiting = yetToBat(state);
  const checks = [
    ['striker', state.strikerId, ball.strikerId],
    ['non-striker', state.nonStrikerId, ball.nonStrikerId],
  ] as const;
  for (const [position, expected, actual] of checks) {
    if (expected !== null && expected !== actual) {
      throw new ScoringError(`The wrong batter is recorded as ${position}`);
    }
    if (expected === null && !waiting.includes(actual)) {
      throw new ScoringError(`The new ${position} is out already, batting, or not in the team`);
    }
  }
}

/** Replaces the entry of one player, or adds it at the end. */
function upsert<T extends { playerId: string }>(
  list: readonly T[],
  empty: T,
  change: (current: T) => T,
): T[] {
  return list.some((each) => each.playerId === empty.playerId)
    ? list.map((each) => (each.playerId === empty.playerId ? change(each) : each))
    : [...list, change(empty)];
}

const newBatter = (playerId: string): Batter => ({
  playerId,
  runs: 0,
  balls: 0,
  fours: 0,
  sixes: 0,
  dismissal: null,
});

const newBowler = (playerId: string): Bowler => ({
  playerId,
  legalBalls: 0,
  runs: 0,
  wickets: 0,
  maidens: 0,
  wides: 0,
  noBalls: 0,
});

function scoreBatters(state: InningsState, ball: Delivery): Batter[] {
  const { wicket } = ball;
  const faced = upsert(state.batters, newBatter(ball.strikerId), (batter) => ({
    ...batter,
    runs: batter.runs + ball.runsOffBat,
    balls: batter.balls + (isFaced(ball) ? 1 : 0),
    fours: batter.fours + (ball.boundary && ball.runsOffBat === 4 ? 1 : 0),
    sixes: batter.sixes + (ball.boundary && ball.runsOffBat === 6 ? 1 : 0),
  }));
  const both = upsert(faced, newBatter(ball.nonStrikerId), (batter) => batter);
  if (!wicket) return both;
  const dismissal = { kind: wicket.kind, fielderId: wicket.fielderId, bowlerId: ball.bowlerId };
  return both.map((batter) =>
    batter.playerId === wicket.dismissedId ? { ...batter, dismissal } : batter,
  );
}

function scoreOvers(state: InningsState, ball: Delivery): Over[] {
  const over = currentOver(state);
  const base: Over = over ?? {
    bowlerId: ball.bowlerId,
    runs: 0,
    conceded: 0,
    wickets: 0,
    legalBalls: 0,
  };
  const next: Over = {
    ...base,
    runs: base.runs + totalRuns(ball),
    conceded: base.conceded + runsConceded(ball),
    wickets: base.wickets + (ball.wicket ? 1 : 0),
    legalBalls: base.legalBalls + (isLegal(ball) ? 1 : 0),
  };
  return [...(over ? state.overs.slice(0, -1) : state.overs), next];
}

function scoreBowlers(state: InningsState, ball: Delivery, overs: readonly Over[]): Bowler[] {
  const over = overs.at(-1);
  const maiden = isLegal(ball) && over?.legalBalls === BALLS_PER_OVER && over.conceded === 0;
  return upsert(state.bowlers, newBowler(ball.bowlerId), (bowler) => ({
    ...bowler,
    legalBalls: bowler.legalBalls + (isLegal(ball) ? 1 : 0),
    runs: bowler.runs + runsConceded(ball),
    wickets: bowler.wickets + (ball.wicket && isCreditedToBowler(ball.wicket) ? 1 : 0),
    maidens: bowler.maidens + (maiden ? 1 : 0),
    wides: bowler.wides + ball.wides,
    noBalls: bowler.noBalls + ball.noBalls,
  }));
}

/**
 * Who stands where for the next ball. The batters change ends for every run they
 * complete and again when the over ends. A dismissed batter leaves a gap at the end
 * they would have stood at, which is where the next batter comes in.
 */
function placeBatters(ball: Delivery, overEnds: boolean): [string | null, string | null] {
  const swap = (endsChanged(ball) % 2 === 1) !== overEnds;
  const ends = swap ? [ball.nonStrikerId, ball.strikerId] : [ball.strikerId, ball.nonStrikerId];
  const [striker = null, nonStriker = null] = ends.map((id) =>
    id === ball.wicket?.dismissedId ? null : id,
  );
  return [striker, nonStriker];
}

function findEnd(setup: InningsSetup, runs: number, wickets: number, legalBalls: number) {
  if (setup.target !== null && runs >= setup.target) return 'target_reached';
  if (wickets >= setup.battingIds.length - 1) return 'all_out';
  if (setup.oversLimit !== null && legalBalls >= setup.oversLimit * BALLS_PER_OVER) {
    return 'overs_complete';
  }
  return null;
}

/**
 * Scores one ball and returns the new state. The old state is left as it was, so a
 * rejected ball has no effect at all.
 * @throws {ScoringError} if the ball could not have happened at this point
 */
export function applyDelivery(state: InningsState, ball: Delivery): InningsState {
  if (state.end) throw new ScoringError('The innings is over');
  assertPossible(ball, state.freeHit);
  assertBatters(state, ball);
  if (!mayBowl(state, ball.bowlerId)) {
    throw new ScoringError('This player may not bowl the next ball');
  }
  const { fielderId = null } = ball.wicket ?? {};
  if (fielderId !== null && !state.setup.fieldingIds.includes(fielderId)) {
    throw new ScoringError('The fielder is not in the fielding team');
  }

  const legal = isLegal(ball);
  const runs = state.runs + totalRuns(ball);
  const wickets = state.wickets + (ball.wicket ? 1 : 0);
  const legalBalls = state.legalBalls + (legal ? 1 : 0);
  const overs = scoreOvers(state, ball);
  const [strikerId, nonStrikerId] = placeBatters(ball, legal && legalBalls % BALLS_PER_OVER === 0);

  return {
    setup: state.setup,
    runs,
    wickets,
    legalBalls,
    extras: {
      wides: state.extras.wides + ball.wides,
      noBalls: state.extras.noBalls + ball.noBalls,
      byes: state.extras.byes + ball.byes,
      legByes: state.extras.legByes + ball.legByes,
    },
    batters: scoreBatters(state, ball),
    bowlers: scoreBowlers(state, ball, overs),
    overs,
    strikerId,
    nonStrikerId,
    partnership: ball.wicket
      ? { runs: 0, balls: 0 }
      : {
          runs: state.partnership.runs + totalRuns(ball),
          balls: state.partnership.balls + (isFaced(ball) ? 1 : 0),
        },
    // Stays in force until a legal ball has been bowled.
    freeHit: state.setup.freeHits && (ball.noBalls > 0 || (state.freeHit && !legal)),
    end: findEnd(state.setup, runs, wickets, legalBalls),
  };
}

/** Rebuilds an innings from its recorded balls. */
export function scoreInnings(setup: InningsSetup, balls: Iterable<Delivery>): InningsState {
  let state = startInnings(setup);
  for (const ball of balls) state = applyDelivery(state, ball);
  return state;
}
