import type { MatchBall, MatchDetail, PlayerRef, Scorecard } from '@krikbuzz/shared';

/** What the API sends, for tests. */
const id = (digit: number) => `00000000-0000-4000-8000-${String(digit).padStart(12, '0')}`;
export const HOME = { id: id(1), name: 'Home Side', code: 'HOM' };
export const AWAY = { id: id(2), name: 'Away Side', code: 'AWY' };
const player = (digit: number, name: string): PlayerRef => ({ id: id(digit), name });
const STRIKER = player(11, 'Sam Striker');
const PARTNER = player(12, 'Pat Partner');
const BOWLER = player(21, 'Bo Bowler');
/** The ID of the innings with this number. */
export const inningsId = (number: number) => id(90 + number);

export function apiBall(sequence: number, changes: Partial<MatchBall> = {}): MatchBall {
  return {
    sequence,
    round: 1,
    innings: 1,
    over: Math.floor((sequence - 1) / 6),
    ball: ((sequence - 1) % 6) + 1,
    striker: STRIKER,
    nonStriker: PARTNER,
    bowler: BOWLER,
    runs: 1,
    runsOffBat: 1,
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
    legal: true,
    boundary: false,
    wicket: null,
    commentary: `Ball number ${sequence}.`,
    bowledAt: '2026-01-01T12:00:00.000Z',
    ...changes,
  };
}

/** An innings in which every ball so far was a single. */
export function apiScorecard(balls: number, changes: Partial<Scorecard> = {}): Scorecard {
  const overs = `${Math.floor(balls / 6)}.${balls % 6}`;
  const rate = balls === 0 ? null : 6;
  return {
    id: inningsId(changes.number ?? 1),
    number: 1,
    battingTeamId: HOME.id,
    runs: balls,
    wickets: 0,
    legalBalls: balls,
    overs,
    runRate: rate,
    target: null,
    closed: false,
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 },
    batting: [
      {
        player: STRIKER,
        runs: balls,
        balls,
        fours: 0,
        sixes: 0,
        strikeRate: 100,
        status: 'not out',
        out: false,
        onStrike: true,
      },
    ],
    bowling: [
      {
        player: BOWLER,
        legalBalls: balls,
        overs,
        maidens: 0,
        runs: balls,
        wickets: 0,
        wides: 0,
        noBalls: 0,
        economy: rate,
        bowling: true,
      },
    ],
    partnership: { runs: balls, balls },
    overSummaries: Array.from({ length: Math.ceil(balls / 6) }, (_, index) => {
      const inOver = Math.min(6, balls - index * 6);
      return { runs: inOver, wickets: 0, legalBalls: inOver };
    }),
    freeHit: false,
    chase: null,
    ...changes,
  };
}

/** The demo match after this many balls. */
export function apiMatch(balls: number, changes: Partial<MatchDetail> = {}): MatchDetail {
  const scorecards = changes.scorecards ?? (balls === 0 ? [] : [apiScorecard(balls)]);
  return {
    id: 'demo',
    format: 't20',
    oversPerInnings: 20,
    competition: 'Simulated match',
    venue: 'Test Ground',
    status: balls === 0 ? 'scheduled' : 'live',
    startsAt: balls === 0 ? null : '2026-01-01T12:00:00.000Z',
    teams: [HOME, AWAY],
    innings: scorecards.map(
      ({
        id,
        number,
        battingTeamId,
        runs,
        wickets,
        legalBalls,
        overs,
        runRate,
        target,
        closed,
      }) => ({
        id,
        number,
        battingTeamId,
        runs,
        wickets,
        legalBalls,
        overs,
        runRate,
        target,
        closed,
      }),
    ),
    result: null,
    simulation: { running: balls > 0, round: 1, previousResult: null },
    lastSequence: balls,
    firstSequence: balls === 0 ? null : 1,
    ...changes,
    scorecards,
  };
}
