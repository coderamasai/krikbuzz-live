export const BALLS_PER_OVER = 6;

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** 75 legal balls are `12.3`: twelve overs and three balls. */
export function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;
}

/** Runs per over, for a team or a bowler. Null before the first legal ball. */
export function runsPerOver(runs: number, legalBalls: number): number | null {
  return legalBalls === 0 ? null : round2((runs * BALLS_PER_OVER) / legalBalls);
}

/** Runs per 100 balls faced. Null before the first one. */
export function strikeRate(runs: number, ballsFaced: number): number | null {
  return ballsFaced === 0 ? null : round2((runs * 100) / ballsFaced);
}
