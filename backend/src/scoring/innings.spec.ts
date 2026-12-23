import { describe, expect, it } from '@jest/globals';
import type { WicketKind } from '@krikbuzz/shared';
import type { Delivery } from './delivery.js';
import {
  applyDelivery,
  mayBowl,
  nextPosition,
  scoreInnings,
  startInnings,
  yetToBat,
  type InningsSetup,
  type InningsState,
} from './innings.js';
import { formatOvers, runsPerOver, strikeRate } from './rates.js';
import { ScoringError } from './scoring-error.js';

const battingIds = Array.from({ length: 11 }, (_, index) => `bat${index + 1}`);
const fieldingIds = Array.from({ length: 11 }, (_, index) => `bowl${index + 1}`);

const T20: InningsSetup = {
  battingIds,
  fieldingIds,
  oversLimit: 20,
  oversPerBowler: 4,
  freeHits: true,
  target: null,
};

type Ball = Partial<Omit<Delivery, 'wicket'>> & {
  out?: WicketKind;
  dismissedId?: string;
  fielderId?: string;
};

const dot: Ball = {};
const single: Ball = { runsOffBat: 1 };
const four: Ball = { runsOffBat: 4, boundary: true };
const six: Ball = { runsOffBat: 6, boundary: true };
const wide: Ball = { wides: 1 };
const noBall: Ball = { noBalls: 1 };

/** Fills in who is batting and bowling, so that a test only says what happened. */
function deliver(state: InningsState, { out, dismissedId, fielderId, ...ball }: Ball): Delivery {
  const [first = '', second = ''] = yetToBat(state);
  const strikerId = ball.strikerId ?? state.strikerId ?? first;
  const nonStrikerId =
    ball.nonStrikerId ?? state.nonStrikerId ?? (state.strikerId === null ? second : first);
  return {
    strikerId,
    nonStrikerId,
    bowlerId: fieldingIds.find((id) => mayBowl(state, id)) ?? '',
    runsOffBat: 0,
    wides: 0,
    noBalls: 0,
    byes: 0,
    legByes: 0,
    boundary: false,
    ...ball,
    wicket: out
      ? { kind: out, dismissedId: dismissedId ?? strikerId, fielderId: fielderId ?? null }
      : null,
  };
}

function play(balls: Ball[], setup: Partial<InningsSetup> = {}): InningsState {
  return balls.reduce(
    (state, ball) => applyDelivery(state, deliver(state, ball)),
    startInnings({ ...T20, ...setup }),
  );
}

const times = (count: number, ball: Ball): Ball[] => Array.from({ length: count }, () => ball);
const batter = (state: InningsState, id: string) =>
  state.batters.find((each) => each.playerId === id);
const bowler = (state: InningsState, id = 'bowl1') =>
  state.bowlers.find((each) => each.playerId === id);

describe('runs off the bat', () => {
  it('scores a dot ball', () => {
    const state = play([dot]);

    expect(state).toMatchObject({ runs: 0, wickets: 0, legalBalls: 1, strikerId: 'bat1' });
    expect(batter(state, 'bat1')).toMatchObject({ runs: 0, balls: 1 });
    expect(bowler(state)).toMatchObject({ runs: 0, legalBalls: 1 });
  });

  it.each([
    [1, 'bat2'],
    [2, 'bat1'],
    [3, 'bat2'],
  ])('scores %i run and leaves %s on strike', (runs, onStrike) => {
    const state = play([{ runsOffBat: runs }]);

    expect(state).toMatchObject({ runs, legalBalls: 1, strikerId: onStrike });
    expect(batter(state, 'bat1')).toMatchObject({ runs, balls: 1, fours: 0, sixes: 0 });
    expect(bowler(state)).toMatchObject({ runs });
  });

  it('scores fours and sixes without a change of ends', () => {
    const state = play([four, six, four]);

    expect(state).toMatchObject({ runs: 14, legalBalls: 3, strikerId: 'bat1' });
    expect(batter(state, 'bat1')).toMatchObject({ runs: 14, balls: 3, fours: 2, sixes: 1 });
  });

  it('does not count four runs that were run as a boundary', () => {
    const state = play([{ runsOffBat: 4 }]);

    expect(state.runs).toBe(4);
    expect(batter(state, 'bat1')?.fours).toBe(0);
  });
});

describe('wides', () => {
  it('adds a run without a legal ball, or a ball faced', () => {
    const state = play([wide]);

    expect(state).toMatchObject({ runs: 1, legalBalls: 0, strikerId: 'bat1' });
    expect(state.extras).toEqual({ wides: 1, noBalls: 0, byes: 0, legByes: 0 });
    expect(batter(state, 'bat1')).toMatchObject({ runs: 0, balls: 0 });
    expect(bowler(state)).toMatchObject({ runs: 1, wides: 1, legalBalls: 0 });
  });

  it('changes ends for the runs that were run, not for the penalty run', () => {
    expect(play([{ wides: 2 }])).toMatchObject({ runs: 2, strikerId: 'bat2' });
    expect(play([{ wides: 3 }])).toMatchObject({ runs: 3, strikerId: 'bat1' });
  });

  it('adds five for a wide that reaches the boundary', () => {
    const state = play([{ wides: 5, boundary: true }]);

    expect(state).toMatchObject({ runs: 5, legalBalls: 0, strikerId: 'bat1' });
    expect(bowler(state)?.runs).toBe(5);
    expect(batter(state, 'bat1')?.fours).toBe(0);
  });
});

describe('no-balls', () => {
  it('adds a run without a legal ball, but counts as faced', () => {
    const state = play([noBall]);

    expect(state).toMatchObject({ runs: 1, legalBalls: 0, strikerId: 'bat1' });
    expect(batter(state, 'bat1')).toMatchObject({ runs: 0, balls: 1 });
    expect(bowler(state)).toMatchObject({ runs: 1, noBalls: 1, legalBalls: 0 });
  });

  it('gives runs off the bat to the batter and the penalty run to extras', () => {
    const state = play([{ noBalls: 1, ...six }]);

    expect(state.runs).toBe(7);
    expect(state.extras.noBalls).toBe(1);
    expect(batter(state, 'bat1')).toMatchObject({ runs: 6, sixes: 1 });
    expect(bowler(state)?.runs).toBe(7);
  });

  it('charges the bowler for the no-ball but not for byes run off it', () => {
    const state = play([{ noBalls: 1, byes: 1 }]);

    expect(state).toMatchObject({ runs: 2, strikerId: 'bat2' });
    expect(state.extras).toMatchObject({ noBalls: 1, byes: 1 });
    expect(bowler(state)?.runs).toBe(1);
  });

  it('makes the next ball a free hit, until a legal ball has been bowled', () => {
    expect(play([noBall]).freeHit).toBe(true);
    expect(play([noBall, wide]).freeHit).toBe(true);
    expect(play([noBall, noBall]).freeHit).toBe(true);
    expect(play([noBall, wide, dot]).freeHit).toBe(false);
    expect(play([wide]).freeHit).toBe(false);
    expect(play([noBall], { freeHits: false }).freeHit).toBe(false);
  });

  it('allows only a run-out off a free hit', () => {
    expect(() => play([noBall, { out: 'bowled' }])).toThrow(ScoringError);
    expect(play([noBall, { out: 'run_out' }]).wickets).toBe(1);
    expect(play([noBall, dot, { out: 'bowled' }]).wickets).toBe(1);
  });
});

describe('byes and leg-byes', () => {
  it.each(['byes', 'legByes'] as const)('adds %s to the team, not to a player', (kind) => {
    const state = play([{ [kind]: 1 }]);

    expect(state).toMatchObject({ runs: 1, legalBalls: 1, strikerId: 'bat2' });
    expect(state.extras).toEqual({ wides: 0, noBalls: 0, byes: 0, legByes: 0, [kind]: 1 });
    expect(batter(state, 'bat1')).toMatchObject({ runs: 0, balls: 1 });
    expect(bowler(state)).toMatchObject({ runs: 0, legalBalls: 1 });
  });

  it('allows four of them at the boundary', () => {
    const state = play([{ byes: 4, boundary: true }]);

    expect(state).toMatchObject({ runs: 4, strikerId: 'bat1' });
    expect(batter(state, 'bat1')?.fours).toBe(0);
  });
});

describe('overs', () => {
  it('counts legal deliveries only', () => {
    const state = play([dot, wide, single, noBall, wide, dot, dot, dot]);

    expect(state.legalBalls).toBe(5);
    expect(formatOvers(state.legalBalls)).toBe('0.5');
    expect(state.overs).toHaveLength(1);
    expect(nextPosition(state)).toEqual({ over: 0, ball: 6 });
  });

  it('ends after six legal balls and changes ends', () => {
    const state = play(times(6, dot));

    expect(formatOvers(state.legalBalls)).toBe('1.0');
    expect(state.strikerId).toBe('bat2');
    expect(nextPosition(state)).toEqual({ over: 1, ball: 1 });
  });

  it('keeps the batter on strike who takes a single off the last ball', () => {
    expect(play([...times(5, dot), single]).strikerId).toBe('bat1');
  });

  it('does not end with an illegal ball', () => {
    const state = play([...times(5, dot), wide, noBall]);

    expect(state).toMatchObject({ legalBalls: 5, strikerId: 'bat1' });
    expect(state.overs).toHaveLength(1);
  });

  it('sums up every over', () => {
    const state = play([single, four, wide, dot, dot, dot, { out: 'bowled' }, six, dot]);

    expect(state.overs).toMatchObject([
      { bowlerId: 'bowl1', runs: 6, wickets: 1, legalBalls: 6 },
      { bowlerId: 'bowl2', runs: 6, wickets: 0, legalBalls: 2 },
    ]);
  });

  it('keeps the same bowler for the over and then asks for another', () => {
    const during = play([dot]);
    expect(mayBowl(during, 'bowl1')).toBe(true);
    expect(mayBowl(during, 'bowl2')).toBe(false);
    expect(() => play([dot, { bowlerId: 'bowl2' }])).toThrow('may not bowl');

    const after = play(times(6, dot));
    expect(mayBowl(after, 'bowl1')).toBe(false);
    expect(mayBowl(after, 'bowl2')).toBe(true);
    expect(() => play([...times(6, dot), { bowlerId: 'bowl1' }])).toThrow('may not bowl');
  });

  it('stops a bowler after the allowed number of overs', () => {
    // bowl1 bowls the overs 1, 3, 5 and 7 and has none left for the ninth.
    const state = play(times(48, dot));

    expect(bowler(state)).toMatchObject({ legalBalls: 24 });
    expect(mayBowl(state, 'bowl1')).toBe(false);
    expect(mayBowl({ ...state, setup: { ...T20, oversPerBowler: null } }, 'bowl1')).toBe(true);
  });

  it('does not let a player of the batting side bowl', () => {
    expect(() => play([{ bowlerId: 'bat5' }])).toThrow('may not bowl');
  });
});

describe('maidens', () => {
  it('counts an over that cost the bowler nothing, even with byes', () => {
    expect(bowler(play([...times(5, dot), { legByes: 1 }]))?.maidens).toBe(1);
  });

  it('does not count an over with a run, a wide or a no-ball, or an unfinished one', () => {
    expect(bowler(play([...times(5, dot), single]))?.maidens).toBe(0);
    expect(bowler(play([wide, ...times(6, dot)]))?.maidens).toBe(0);
    expect(bowler(play([noBall, ...times(6, dot)]))?.maidens).toBe(0);
    expect(bowler(play(times(5, dot)))?.maidens).toBe(0);
  });
});

describe('wickets', () => {
  it.each(['bowled', 'caught', 'lbw', 'stumped', 'hit_wicket'] as const)(
    'credits %s to the bowler',
    (out) => {
      const state = play([out === 'caught' ? { out, fielderId: 'bowl4' } : { out }]);

      expect(state).toMatchObject({ runs: 0, wickets: 1, legalBalls: 1, strikerId: null });
      expect(bowler(state)?.wickets).toBe(1);
      expect(batter(state, 'bat1')).toMatchObject({
        balls: 1,
        dismissal: { kind: out, bowlerId: 'bowl1' },
      });
    },
  );

  it('does not credit a run-out to the bowler, and keeps the completed run', () => {
    const state = play([
      { out: 'run_out', dismissedId: 'bat2', runsOffBat: 1, fielderId: 'bowl7' },
    ]);

    expect(state).toMatchObject({ runs: 1, wickets: 1 });
    expect(bowler(state)).toMatchObject({ wickets: 0, runs: 1 });
    expect(batter(state, 'bat1')).toMatchObject({ runs: 1, dismissal: null });
    expect(batter(state, 'bat2')?.dismissal).toEqual({
      kind: 'run_out',
      fielderId: 'bowl7',
      bowlerId: 'bowl1',
    });
    // They crossed once, so the gap is at the striker's end and bat1 is at the other.
    expect(state).toMatchObject({ strikerId: null, nonStrikerId: 'bat1' });
  });

  it('brings in the next batter at the end of the dismissed one', () => {
    const state = play([{ out: 'bowled' }, single]);

    expect(batter(state, 'bat3')).toMatchObject({ runs: 1, balls: 1 });
    expect(state).toMatchObject({ strikerId: 'bat2', nonStrikerId: 'bat3' });
  });

  it('puts the new batter at the other end when the wicket ends the over', () => {
    const state = play([...times(5, dot), { out: 'bowled' }]);

    expect(state).toMatchObject({ strikerId: 'bat2', nonStrikerId: null });
  });

  it('allows a stumping off a wide', () => {
    const state = play([{ ...wide, out: 'stumped', fielderId: 'bowl5' }]);

    expect(state).toMatchObject({ runs: 1, wickets: 1, legalBalls: 0 });
    expect(batter(state, 'bat1')?.balls).toBe(0);
    expect(bowler(state)?.wickets).toBe(1);
  });

  it('starts a new partnership', () => {
    expect(play([single, four, { legByes: 1 }, wide]).partnership).toEqual({ runs: 7, balls: 3 });
    expect(play([four, { out: 'lbw' }]).partnership).toEqual({ runs: 0, balls: 0 });
    expect(play([four, { out: 'lbw' }, single]).partnership).toEqual({ runs: 1, balls: 1 });
  });
});

describe('the end of an innings', () => {
  it('comes after the last over', () => {
    const state = play(times(120, dot));

    expect(state).toMatchObject({ end: 'overs_complete', legalBalls: 120 });
    expect(formatOvers(state.legalBalls)).toBe('20.0');
  });

  it('waits for an illegal last ball to be bowled again', () => {
    expect(play([...times(119, dot), wide]).end).toBeNull();
    expect(play([...times(119, dot), wide, dot]).end).toBe('overs_complete');
  });

  it('comes with the tenth wicket', () => {
    expect(play(times(9, { out: 'bowled' })).end).toBeNull();

    const state = play(times(10, { out: 'bowled' }));
    expect(state).toMatchObject({ end: 'all_out', wickets: 10 });
    expect(state.batters).toHaveLength(11);
  });

  it('comes when the target is reached, also with an extra', () => {
    expect(play([four], { target: 5 }).end).toBeNull();
    expect(play([four, single], { target: 5 })).toMatchObject({ end: 'target_reached', runs: 5 });
    expect(play([four, wide], { target: 5 })).toMatchObject({ end: 'target_reached', runs: 5 });
    expect(play([four, six], { target: 5 })).toMatchObject({ end: 'target_reached', runs: 10 });
  });

  it('is not caused by levelling the scores', () => {
    expect(play([...times(119, dot), four], { target: 5 }).end).toBe('overs_complete');
  });

  it('allows no more balls', () => {
    expect(() => play([...times(120, dot), dot])).toThrow('The innings is over');
  });

  it('never comes from the overs when they are unlimited', () => {
    expect(play(times(600, dot), { oversLimit: null, oversPerBowler: null }).end).toBeNull();
  });
});

describe('impossible deliveries', () => {
  it.each<[string, Ball]>([
    ['negative runs', { runsOffBat: -1 }],
    ['half a run', { runsOffBat: 0.5 }],
    ['two penalty runs for a no-ball', { noBalls: 2 }],
    ['a wide that is also a no-ball', { wides: 1, noBalls: 1 }],
    ['a wide with runs off the bat', { wides: 1, runsOffBat: 1 }],
    ['a wide with byes', { wides: 1, byes: 1 }],
    ['byes and runs off the bat', { byes: 1, runsOffBat: 1 }],
    ['byes and leg-byes', { byes: 1, legByes: 1 }],
    ['a boundary worth three', { runsOffBat: 3, boundary: true }],
    ['six byes at the boundary', { byes: 6, boundary: true }],
    ['a catch off a wide', { wides: 1, out: 'caught' }],
    ['bowled off a no-ball', { noBalls: 1, out: 'bowled' }],
    ['a stumping off a no-ball', { noBalls: 1, out: 'stumped' }],
    ['runs with a catch', { runsOffBat: 1, out: 'caught' }],
    ['the non-striker bowled', { out: 'bowled', dismissedId: 'bat2' }],
    ['a run-out of somebody who is not batting', { out: 'run_out', dismissedId: 'bat9' }],
    ['a run-out after a boundary', { ...four, out: 'run_out' }],
    ['a fielder in a bowled', { out: 'bowled', fielderId: 'bowl3' }],
    ['a catch by the batting side', { out: 'caught', fielderId: 'bat8' }],
    ['one player at both ends', { strikerId: 'bat1', nonStrikerId: 'bat1' }],
    ['a batter from the fielding side', { strikerId: 'bowl1' }],
  ])('rejects %s', (_, ball) => {
    expect(() => play([ball])).toThrow(ScoringError);
  });

  it('rejects the wrong batter on strike', () => {
    expect(() => play([single, { strikerId: 'bat1', nonStrikerId: 'bat2' }])).toThrow(
      'wrong batter',
    );
  });

  it('rejects a batter who is out already', () => {
    expect(() => play([{ out: 'bowled' }, { strikerId: 'bat1' }])).toThrow('out already');
  });

  it('leaves the innings as it was', () => {
    const state = play([single, four, { out: 'caught' }]);
    const before = structuredClone(state);

    expect(() => applyDelivery(state, deliver(state, { runsOffBat: -1 }))).toThrow(ScoringError);
    applyDelivery(state, deliver(state, six));

    expect(state).toEqual(before);
  });
});

describe('two overs, checked against a scorecard worked out by hand', () => {
  const state = play([
    single, // bat1
    dot, // bat2
    four, // bat2
    wide,
    { runsOffBat: 2 }, // bat2
    { out: 'caught', fielderId: 'bowl9' }, // bat2 is out for 6 off 4, and bat3 comes in
    dot, // bat3. The over ends, 8 for 1, and bat1 is on strike.
    { legByes: 1 }, // faced by bat1
    { noBalls: 1, runsOffBat: 1 }, // bat3. The next ball is a free hit for bat1.
    six, // bat1
    dot, // bat1
    single, // bat1
    { byes: 1 }, // faced by bat3
    { runsOffBat: 2 }, // bat1. The over ends with 13 runs.
  ]);

  it('has the right total', () => {
    expect(state).toMatchObject({ runs: 21, wickets: 1, legalBalls: 12 });
    expect(state.extras).toEqual({ wides: 1, noBalls: 1, byes: 1, legByes: 1 });
    expect(runsPerOver(state.runs, state.legalBalls)).toBe(10.5);
    expect(state.partnership).toEqual({ runs: 13, balls: 8 });
    expect(state.overs.map((over) => over.runs)).toEqual([8, 13]);
  });

  it('has the right batters', () => {
    expect(state.batters.map(({ playerId, runs, balls }) => [playerId, runs, balls])).toEqual([
      ['bat1', 10, 6],
      ['bat2', 6, 4],
      ['bat3', 1, 3],
    ]);
    expect(strikeRate(10, 6)).toBe(166.67);
    expect(state).toMatchObject({ strikerId: 'bat3', nonStrikerId: 'bat1' });
  });

  it('has the right bowlers', () => {
    const none = { wickets: 0, maidens: 0, wides: 0, noBalls: 0 };
    expect(state.bowlers).toEqual([
      { ...none, playerId: 'bowl1', legalBalls: 6, runs: 8, wickets: 1, wides: 1 },
      { ...none, playerId: 'bowl2', legalBalls: 6, runs: 11, noBalls: 1 },
    ]);
  });
});

describe('scoreInnings', () => {
  it('gives the same state as scoring ball by ball', () => {
    const balls: Delivery[] = [];
    let state = startInnings(T20);
    for (const ball of [single, wide, four, { out: 'lbw' as const }, noBall, six, dot, dot]) {
      const delivery = deliver(state, ball);
      balls.push(delivery);
      state = applyDelivery(state, delivery);
    }

    expect(scoreInnings(T20, balls)).toEqual(state);
  });
});
