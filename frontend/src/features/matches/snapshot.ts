import type { MatchBall, MatchDetail } from '@krikbuzz/shared';

/** A match as the API describes it, and the balls of its current round up to `lastSequence`. */
export interface MatchSnapshot {
  match: MatchDetail;
  balls: MatchBall[];
}

/**
 * Leaves out earlier rounds, and balls that are not in the score yet, so that the
 * commentary is never ahead of the score.
 */
export function countedBalls(
  { firstSequence, lastSequence }: MatchDetail,
  balls: MatchBall[],
): MatchBall[] {
  if (firstSequence === null) return [];
  return balls.filter(({ sequence }) => sequence >= firstSequence && sequence <= lastSequence);
}

/**
 * Brings a snapshot up to date with a newer state of the match and the balls that led to it.
 * @returns null if balls are missing in between, and have to be read from the API
 */
export function applyUpdate(snapshot: MatchSnapshot, update: MatchSnapshot): MatchSnapshot | null {
  const { match } = update;
  // The API was asked in the meantime, and already knew more.
  if (match.lastSequence < snapshot.match.lastSequence) return snapshot;

  const last = snapshot.balls.at(-1)?.sequence ?? 0;
  const added = update.balls.filter(({ sequence }) => sequence > last);
  const balls = countedBalls(match, [...snapshot.balls, ...added]);
  const { firstSequence, lastSequence } = match;
  const expected = firstSequence === null ? 0 : lastSequence - firstSequence + 1;
  return balls.length === expected ? { match, balls } : null;
}
