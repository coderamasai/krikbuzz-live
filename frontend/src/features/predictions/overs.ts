import type { MatchDetail, OverRef } from '@krikbuzz/shared';

const BALLS_PER_OVER = 6;
const INNINGS_PER_MATCH = 2;

/** An over that has not started, so that it can still be predicted. */
export interface OpenOver extends OverRef {
  /** Null before the first ball of a match, when nobody has won the toss yet. */
  battingTeamId: string | null;
  /** Legal balls until this over starts. Null for an over that is further away than the next one. */
  ballsLeft: number | null;
}

export interface OverInPlay extends OverRef {
  runs: number;
  legalBalls: number;
}

export interface Overs {
  inPlay: OverInPlay | null;
  /**
   * In the order they will be bowled. Once a simulated match is over, the first overs of
   * the next game. Empty once any other match is over.
   */
  open: OpenOver[];
}

/**
 * Works out from the score which overs can be predicted, by the rules of the API. Only
 * decides what the page offers: whether an over has started is for the API to say.
 */
export function findOvers(match: MatchDetail, count: number): Overs {
  const round = match.simulation?.round ?? 1;
  const card = match.scorecards.at(-1);
  // Without a limit nobody knows which overs there will be, so the API takes no calls.
  if (match.oversPerInnings === null) return { inPlay: null, open: [] };
  if (match.status === 'completed') {
    // The simulator starts the next game with its next ball. Nobody knows who bats yet.
    const overs = match.simulation ? Math.min(count, match.oversPerInnings) : 0;
    const open = Array.from({ length: overs }, (_, over) => ({
      round: round + 1,
      innings: 1,
      over,
      battingTeamId: null,
      ballsLeft: over === 0 ? 0 : null,
    }));
    return { inPlay: null, open };
  }

  const latest = card && !card.closed ? card.overSummaries.at(-1) : undefined;
  const isInPlay = latest !== undefined && latest.legalBalls < BALLS_PER_OVER;
  const inPlay =
    card && latest && isInPlay
      ? { round, innings: card.number, over: card.overSummaries.length - 1, ...latest }
      : null;

  const open: OpenOver[] = [];
  let innings = card ? card.number + (card.closed ? 1 : 0) : 1;
  let over = card && !card.closed ? card.overSummaries.length : 0;
  while (open.length < count) {
    if (over >= match.oversPerInnings) {
      innings += 1;
      over = 0;
    }
    // Before the first ball nobody knows who bats second, so that innings is not open yet.
    if (innings > (card ? INNINGS_PER_MATCH : 1)) break;
    const battingTeamId = !card
      ? null
      : innings === card.number
        ? card.battingTeamId
        : (match.teams.find(({ id }) => id !== card.battingTeamId)?.id ?? null);
    const ballsLeft = open.length > 0 ? null : inPlay ? BALLS_PER_OVER - inPlay.legalBalls : 0;
    open.push({ round, innings, over, battingTeamId, ballsLeft });
    over += 1;
  }
  return {
    inPlay: inPlay && {
      round,
      innings: inPlay.innings,
      over: inPlay.over,
      runs: inPlay.runs,
      legalBalls: inPlay.legalBalls,
    },
    open,
  };
}

export const isSameOver = (a: OverRef, b: OverRef): boolean =>
  a.round === b.round && a.innings === b.innings && a.over === b.over;

export const overKey = ({ round, innings, over }: OverRef): string => `${round}/${innings}/${over}`;
