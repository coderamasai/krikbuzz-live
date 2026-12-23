import type {
  MatchBall,
  MatchSummary as ApiMatch,
  MatchStatus as ApiMatchStatus,
} from '@krikbuzz/shared';
import { plural } from './format';
import type { MatchSnapshot } from './snapshot';
import type { Ball, MatchDetail, MatchSide, MatchStatus, MatchSummary, Over } from './types';

const RECENT_OVERS = 4;
const BALLS_PER_OVER = 6;

const STATUS: Record<ApiMatchStatus, MatchStatus> = {
  scheduled: 'upcoming',
  live: 'live',
  completed: 'completed',
};

const sideOf = (match: ApiMatch, teamId: string): 0 | 1 => (match.teams[0].id === teamId ? 0 : 1);

/** Says in words where a match in progress stands. */
function describePlay(match: ApiMatch): Pick<MatchSummary, 'note' | 'noteDetail'> {
  const innings = match.innings.at(-1);
  if (!innings) return {};
  const side = sideOf(match, innings.battingTeamId);
  const rate = innings.runRate?.toFixed(2);

  if (innings.target === null) {
    if (innings.closed) {
      const chasing = match.teams[side === 0 ? 1 : 0].name;
      return { note: 'Innings break', noteDetail: `${chasing} need ${innings.runs + 1} to win` };
    }
    return { note: 'First innings', noteDetail: rate && `Run rate ${rate}` };
  }
  const runs = plural(innings.target - innings.runs, 'run');
  const balls =
    match.oversPerInnings === null
      ? ''
      : ` from ${plural(match.oversPerInnings * BALLS_PER_OVER - innings.legalBalls, 'ball')}`;
  return {
    note: `${match.teams[side].name} need ${runs}${balls}`,
    noteDetail: rate ? `Second innings, run rate ${rate}` : 'Second innings',
  };
}

export function toMatchSummary(match: ApiMatch): MatchSummary {
  const side = (index: 0 | 1): MatchSide => {
    const { id, name, code } = match.teams[index];
    return {
      team: { name, code },
      innings: match.innings
        .filter((innings) => innings.battingTeamId === id)
        .map(({ runs, wickets, legalBalls }) => ({ runs, wickets, balls: legalBalls })),
    };
  };
  const latest = match.innings.at(-1);
  const isLive = match.status === 'live';
  return {
    id: match.id,
    status: STATUS[match.status],
    format: match.format,
    competition: match.competition,
    venue: match.venue,
    startsAt: match.startsAt,
    sides: [side(0), side(1)],
    battingSide: isLive && latest ? sideOf(match, latest.battingTeamId) : undefined,
    isPaused: isLive && match.simulation?.running === false,
    ...(match.result === null ? describePlay(match) : { note: match.result }),
  };
}

export const toMatchSummaries = (matches: ApiMatch[]): MatchSummary[] =>
  matches.map(toMatchSummary);

export function toBall({ runs, extras, wicket }: MatchBall): Ball {
  if (wicket) return { kind: 'wicket', runs };
  if (extras.wides > 0) return { kind: 'wide', runs };
  if (extras.noBalls > 0) return { kind: 'no_ball', runs };
  if (extras.byes > 0) return { kind: 'bye', runs };
  if (extras.legByes > 0) return { kind: 'leg_bye', runs };
  return { kind: 'runs', runs };
}

/** @param balls in the order they were bowled */
function toRecentOvers(balls: MatchBall[]): Over[] {
  const overs: Over[] = [];
  for (const ball of balls) {
    const current = overs.at(-1);
    if (current?.number === ball.over + 1) current.balls.push(toBall(ball));
    else overs.push({ number: ball.over + 1, balls: [toBall(ball)] });
  }
  return overs.slice(-RECENT_OVERS).reverse();
}

export function toMatchDetail({ match, balls }: MatchSnapshot): MatchDetail {
  const summary = toMatchSummary(match);
  const card = match.scorecards.at(-1);
  if (!card) return { summary, innings: null };

  const inInnings = balls.filter((ball) => ball.innings === card.number);
  return {
    summary,
    innings: {
      battingSide: sideOf(match, card.battingTeamId),
      target: card.chase ? (card.target ?? undefined) : undefined,
      ballsRemaining: card.chase?.ballsRemaining ?? undefined,
      partnership: card.partnership,
      batting: card.batting.map(
        ({ player, status, runs, balls: faced, fours, sixes, onStrike }) => ({
          name: player.name,
          status,
          runs,
          balls: faced,
          fours,
          sixes,
          onStrike,
        }),
      ),
      bowling: card.bowling.map(({ player, legalBalls, maidens, runs, wickets, bowling }) => ({
        name: player.name,
        balls: legalBalls,
        maidens,
        runs,
        wickets,
        isBowling: bowling,
      })),
      extras: card.extras.total,
      recentOvers: toRecentOvers(inInnings),
      runsPerOver: card.overSummaries.map(({ runs, wickets }) => ({ runs, wickets })),
      commentary: inInnings
        .map((ball) => ({
          id: String(ball.sequence),
          sequence: ball.sequence,
          over: `${ball.over}.${ball.ball}`,
          ball: toBall(ball),
          text: ball.commentary ?? `${ball.bowler.name} to ${ball.striker.name}.`,
        }))
        .reverse(),
    },
  };
}
