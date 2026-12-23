import type { EntityManager } from 'typeorm';
import { Innings } from './innings.entity.js';
import type { Match } from './match.entity.js';

export const INNINGS_PER_MATCH = 2;

/** The innings that the next ball of a match belongs to. */
export interface InningsUpNext {
  round: number;
  number: number;
  /** The innings so far. Null if the next ball starts it. */
  current: Innings | null;
  /** When the next ball starts the second innings, the first one. */
  previous: Innings | null;
}

/**
 * Where the next ball goes. After the last ball of an innings that is the start of the
 * next innings, and after the last ball of the match the start of a new round. The
 * scorer bowls there, and predictions are only taken for overs that can follow it.
 * @param round the round the match is in
 * @param latest the innings of that round with the highest number, if there is one
 */
export function inningsUpNext(round: number, latest: Innings | null): InningsUpNext {
  if (latest && !latest.closedAt) {
    return { round: latest.round, number: latest.number, current: latest, previous: null };
  }
  if (latest && latest.number < INNINGS_PER_MATCH) {
    return { round: latest.round, number: latest.number + 1, current: null, previous: latest };
  }
  return { round: latest ? latest.round + 1 : round, number: 1, current: null, previous: null };
}

/** @param match locked in the same transaction, so that no ball can change the answer */
export async function findInningsUpNext(
  manager: EntityManager,
  match: Pick<Match, 'id' | 'round'>,
): Promise<InningsUpNext> {
  const latest = await manager.findOne(Innings, {
    where: { matchId: match.id, round: match.round },
    order: { number: 'DESC' },
  });
  return inningsUpNext(match.round, latest);
}
