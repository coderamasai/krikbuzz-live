import { WICKET_KINDS, type WicketKind } from '@krikbuzz/shared';
import { ScoringError } from './scoring-error.js';

export interface Wicket {
  kind: WicketKind;
  dismissedId: string;
  /** Who took the catch, made the stumping or threw the ball. */
  fielderId: string | null;
}

/** What happened on one ball. Everything else in this folder is worked out from these. */
export interface Delivery {
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
  runsOffBat: number;
  /** All runs of a wide, including the penalty run: 1 for a plain wide, 5 if it reaches the rope. */
  wides: number;
  /** The penalty run only, so 0 or 1. Runs made off the no-ball are counted as what they are. */
  noBalls: number;
  byes: number;
  legByes: number;
  /** The ball reached the boundary, so the runs were not run. */
  boundary: boolean;
  wicket: Wicket | null;
}

/** Wides and no-balls are illegal: they are bowled again and do not count towards the over. */
export const isLegal = (ball: Delivery): boolean => ball.wides === 0 && ball.noBalls === 0;

/** Everything the ball adds to the team total. */
export const totalRuns = (ball: Delivery): number =>
  ball.runsOffBat + ball.wides + ball.noBalls + ball.byes + ball.legByes;

/** Byes and leg-byes are not the bowler's fault. */
export const runsConceded = (ball: Delivery): number => ball.runsOffBat + ball.wides + ball.noBalls;

/** A batter cannot face a wide, but does face a no-ball. */
export const isFaced = (ball: Delivery): boolean => ball.wides === 0;

/** A run-out belongs to the fielding side, every other wicket also to the bowler. */
export const isCreditedToBowler = (wicket: Wicket): boolean => wicket.kind !== 'run_out';

/**
 * How many times the batters changed ends. The penalty run of a wide or no-ball is
 * not run. Boundaries need no special case, because 4 and 6 are even.
 */
export const endsChanged = (ball: Delivery): number =>
  ball.runsOffBat + ball.byes + ball.legByes + Math.max(0, ball.wides - 1);

const WICKETS_OFF_A_WIDE: readonly WicketKind[] = ['run_out', 'stumped', 'hit_wicket'];
const WICKETS_WITH_A_FIELDER: readonly WicketKind[] = ['caught', 'stumped', 'run_out'];

function reject(when: boolean, message: string): void {
  if (when) throw new ScoringError(message);
}

/**
 * Rejects combinations that cannot happen on one ball, whatever the state of the match.
 * @param onlyRunOut true for a free hit, which protects the batter like a no-ball does
 */
export function assertPossible(ball: Delivery, onlyRunOut: boolean): void {
  const { runsOffBat, wides, noBalls, byes, legByes, boundary, wicket } = ball;
  const counts = [runsOffBat, wides, noBalls, byes, legByes];
  reject(
    counts.some((value) => !Number.isInteger(value) || value < 0),
    'Runs must be whole numbers of 0 or more',
  );
  reject(noBalls > 1, 'A no-ball has one penalty run; runs made off it are recorded separately');
  reject(
    wides > 0 && runsOffBat + noBalls + byes + legByes > 0,
    'Every run off a wide is recorded as a wide',
  );
  reject(
    [runsOffBat, byes, legByes].filter((value) => value > 0).length > 1,
    'Runs come off the bat, as byes or as leg-byes, never as two of them',
  );
  reject(
    boundary && ![4, 6].includes(endsChanged(ball)),
    'A boundary is worth 4 or 6 runs, plus any penalty run',
  );
  reject(
    boundary && endsChanged(ball) === 6 && runsOffBat !== 6,
    'Only a hit off the bat can be worth six',
  );
  reject(ball.strikerId === ball.nonStrikerId, 'The two batters must be different players');

  if (!wicket) return;
  const { kind, dismissedId, fielderId } = wicket;
  reject(!WICKET_KINDS.includes(kind), 'Unknown kind of wicket');
  reject(
    fielderId !== null && !WICKETS_WITH_A_FIELDER.includes(kind),
    `No fielder is involved in ${kind}`,
  );
  if (kind === 'run_out') {
    reject(
      dismissedId !== ball.strikerId && dismissedId !== ball.nonStrikerId,
      'Only a batter at the crease can be run out',
    );
    reject(boundary, 'Nobody can be run out once the ball has reached the boundary');
    return;
  }
  reject(dismissedId !== ball.strikerId, `Only the striker can be out ${kind}`);
  reject(noBalls > 0 || onlyRunOut, 'Off a no-ball or a free hit, a batter can only be run out');
  reject(wides > 0 && !WICKETS_OFF_A_WIDE.includes(kind), `Nobody can be out ${kind} off a wide`);
  reject(endsChanged(ball) > 0, `No runs are made when a batter is out ${kind}`);
}
