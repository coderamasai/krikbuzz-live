import type { Ball, InningsScore, MatchFormat } from './types';

export const FORMAT_LABEL: Record<MatchFormat, string> = { test: 'Test', odi: 'ODI', t20: 'T20' };

export const plural = (count: number, word: string): string =>
  `${count} ${word}${count === 1 ? '' : 's'}`;

export const formatOvers = (balls: number): string => `${Math.floor(balls / 6)}.${balls % 6}`;

/** "159/5", or "212" when a side is all out. */
export const formatScore = ({ runs, wickets }: Pick<InningsScore, 'runs' | 'wickets'>): string =>
  wickets === 10 ? String(runs) : `${runs}/${wickets}`;

/** The same score as a sentence, for screen readers. */
export const describeScore = ({ runs, wickets, balls }: InningsScore): string =>
  `${runs} ${wickets === 10 ? 'all out' : `for ${wickets}`} after ${formatOvers(balls)} overs`;

/** Runs for each `per` balls, to two decimals. A dash before the first ball. */
export const formatRate = (runs: number, balls: number, per = 6): string =>
  balls === 0 ? '–' : ((runs / balls) * per).toFixed(per === 100 ? 1 : 2);

export const totalRuns = (balls: Ball[]): number =>
  balls.reduce((total, ball) => total + ball.runs, 0);

const EXTRA = {
  wide: { short: 'wd', long: 'wide' },
  no_ball: { short: 'nb', long: 'no-ball' },
  bye: { short: 'b', long: 'bye' },
  leg_bye: { short: 'lb', long: 'leg bye' },
};

/** The scorer's mark for a ball: "•", "4", "W", "wd" or "2lb". */
export function ballMark(ball: Ball): string {
  if (ball.kind === 'wicket') return 'W';
  if (ball.kind === 'runs') return ball.runs === 0 ? '•' : String(ball.runs);
  return `${ball.runs > 1 ? ball.runs : ''}${EXTRA[ball.kind].short}`;
}

export function describeBall(ball: Ball): string {
  const runs = plural(ball.runs, 'run');
  if (ball.kind === 'wicket') return ball.runs === 0 ? 'Wicket' : `Wicket and ${runs}`;
  if (ball.kind === 'runs') return ball.runs === 0 ? 'No run' : runs;
  return `${runs}, ${EXTRA[ball.kind].long}`;
}

/** Date and time in the reader's own time zone. */
export function formatStart(
  startsAt: string,
  options: { locale?: string; timeZone?: string } = {},
): { day: string; time: string } {
  const date = new Date(startsAt);
  const { locale, timeZone } = options;
  return {
    day: date.toLocaleDateString(locale, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      timeZone,
    }),
    time: date.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', timeZone }),
  };
}
