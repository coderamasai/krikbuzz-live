import type {
  BatterScore,
  InningsSummary,
  MatchBall,
  MatchSummary,
  MatchTeam,
  PlayerRef,
  Scorecard,
} from '@krikbuzz/shared';
import { isLegal, totalRuns } from '../scoring/delivery.js';
import { currentOver, type Batter, type InningsState } from '../scoring/innings.js';
import { BALLS_PER_OVER, formatOvers, runsPerOver, strikeRate } from '../scoring/rates.js';
import { decideResult, describeResult } from '../scoring/result.js';
import type { Ball } from './ball.entity.js';
import { toDelivery } from './delivery.mapper.js';
import type { Innings } from './innings.entity.js';
import type { MatchSimulation } from './match-simulation.entity.js';
import type { Match } from './match.entity.js';
import type { Player } from './player.entity.js';
import type { Team } from './team.entity.js';

/** Looks up a player who takes part in the match. */
export type FindPlayer = (id: string) => PlayerRef;

export function playerFinder(players: readonly Player[]): FindPlayer {
  const byId = new Map(players.map(({ id, name }) => [id, { id, name }]));
  return (id) => {
    const player = byId.get(id);
    if (!player) throw new Error(`Player ${id} is not in either team`);
    return player;
  };
}

const toTeam = ({ id, name, code }: Team): MatchTeam => ({ id, name, code });

/** Teams are loaded together with the match. */
export function teamsOf(match: Match): [Team, Team] {
  if (!match.homeTeam || !match.awayTeam) throw new Error('The teams of the match are not loaded');
  return [match.homeTeam, match.awayTeam];
}

function toInningsSummary(innings: Innings): InningsSummary {
  const {
    id,
    number,
    battingTeamId,
    totalRuns: runs,
    wickets,
    legalBalls,
    target,
    closedAt,
  } = innings;
  return {
    id,
    number,
    battingTeamId,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: runsPerOver(runs, legalBalls),
    target,
    closed: closedAt !== null,
  };
}

/** Null unless both innings of the round are over. */
function resultOf(innings: readonly Innings[], teams: readonly Team[]): string | null {
  const [first, chase] = innings;
  if (!first?.closedAt || !chase?.closedAt) return null;
  const finished = ({ battingTeamId, totalRuns: runs, wickets }: Innings) => ({
    battingTeamId,
    runs,
    wickets,
  });
  return describeResult(
    decideResult(finished(first), finished(chase)),
    (id) => teams.find((team) => team.id === id)?.name ?? '',
  );
}

/**
 * @param innings the innings of the current round and the one before it, in playing order
 * @param simulation null for a match that is not simulated
 */
export function toMatchSummary(
  match: Match,
  innings: readonly Innings[],
  simulation: MatchSimulation | null,
): MatchSummary {
  const teams = teamsOf(match);
  const inRound = (round: number) => innings.filter((each) => each.round === round);
  const current = inRound(match.round);
  return {
    id: match.id,
    format: match.format,
    oversPerInnings: match.oversPerInnings,
    competition: match.competition,
    venue: match.venue,
    status: match.status,
    startsAt: match.startsAt?.toISOString() ?? null,
    teams: [toTeam(teams[0]), toTeam(teams[1])],
    innings: current.map(toInningsSummary),
    result: resultOf(current, teams),
    simulation: simulation && {
      running: simulation.state === 'running',
      round: match.round,
      previousResult: resultOf(inRound(match.round - 1), teams),
    },
    lastSequence: match.lastSequence,
  };
}

const surname = ({ name }: PlayerRef): string => name.split(' ').at(-1) ?? name;

/** The way a scorecard puts it, such as `c Thessel b Pellow`. */
export function describeDismissal(dismissal: Batter['dismissal'], findPlayer: FindPlayer): string {
  if (!dismissal) return 'not out';
  const { kind, bowlerId, fielderId } = dismissal;
  const bowler = `b ${surname(findPlayer(bowlerId))}`;
  const fielder = fielderId === null ? null : surname(findPlayer(fielderId));
  switch (kind) {
    case 'bowled':
      return bowler;
    case 'caught':
      return fielderId === bowlerId ? `c & ${bowler}` : `c ${fielder ?? 'sub'} ${bowler}`;
    case 'lbw':
      return `lbw ${bowler}`;
    case 'stumped':
      return `st ${fielder ?? 'sub'} ${bowler}`;
    case 'hit_wicket':
      return `hit wicket ${bowler}`;
    case 'run_out':
      return fielder ? `run out (${fielder})` : 'run out';
  }
}

function toChase(state: InningsState): Scorecard['chase'] {
  const { target, oversLimit } = state.setup;
  if (target === null || state.end) return null;
  const runsNeeded = target - state.runs;
  const ballsRemaining =
    oversLimit === null ? null : oversLimit * BALLS_PER_OVER - state.legalBalls;
  return {
    runsNeeded,
    ballsRemaining,
    requiredRunRate: ballsRemaining === null ? null : runsPerOver(runsNeeded, ballsRemaining),
  };
}

/** Everything here comes from the balls themselves, not from the cached totals. */
export function toScorecard(
  innings: Pick<Innings, 'id' | 'number' | 'battingTeamId'>,
  state: InningsState,
  findPlayer: FindPlayer,
): Scorecard {
  const { runs, wickets, legalBalls, extras, partnership } = state;
  const bowlingNow = state.end ? null : currentOver(state)?.bowlerId;
  const toBatter = (batter: Batter): BatterScore => ({
    player: findPlayer(batter.playerId),
    runs: batter.runs,
    balls: batter.balls,
    fours: batter.fours,
    sixes: batter.sixes,
    strikeRate: strikeRate(batter.runs, batter.balls),
    status: describeDismissal(batter.dismissal, findPlayer),
    out: batter.dismissal !== null,
    onStrike: !state.end && batter.playerId === state.strikerId,
  });
  return {
    id: innings.id,
    number: innings.number,
    battingTeamId: innings.battingTeamId,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: runsPerOver(runs, legalBalls),
    target: state.setup.target,
    closed: state.end !== null,
    extras: { ...extras, total: extras.wides + extras.noBalls + extras.byes + extras.legByes },
    batting: state.batters.map(toBatter),
    bowling: state.bowlers.map((bowler) => ({
      player: findPlayer(bowler.playerId),
      legalBalls: bowler.legalBalls,
      overs: formatOvers(bowler.legalBalls),
      maidens: bowler.maidens,
      runs: bowler.runs,
      wickets: bowler.wickets,
      wides: bowler.wides,
      noBalls: bowler.noBalls,
      economy: runsPerOver(bowler.runs, bowler.legalBalls),
      bowling: bowler.playerId === bowlingNow,
    })),
    partnership,
    overSummaries: state.overs.map((over) => ({
      runs: over.runs,
      wickets: over.wickets,
      legalBalls: over.legalBalls,
    })),
    freeHit: state.freeHit && !state.end,
    chase: toChase(state),
  };
}

/** @param ball loaded together with its innings */
export function toMatchBall(ball: Ball, findPlayer: FindPlayer): MatchBall {
  if (!ball.innings) throw new Error('The innings of the ball is not loaded');
  const delivery = toDelivery(ball);
  const { runsOffBat, wides, noBalls, byes, legByes, boundary, wicket } = delivery;
  return {
    sequence: ball.sequence,
    round: ball.innings.round,
    innings: ball.innings.number,
    over: ball.overNumber,
    ball: ball.ballInOver,
    striker: findPlayer(ball.strikerId),
    nonStriker: findPlayer(ball.nonStrikerId),
    bowler: findPlayer(ball.bowlerId),
    runs: totalRuns(delivery),
    runsOffBat,
    extras: { wides, noBalls, byes, legByes },
    legal: isLegal(delivery),
    boundary,
    wicket: wicket && {
      kind: wicket.kind,
      player: findPlayer(wicket.dismissedId),
      fielder: wicket.fielderId === null ? null : findPlayer(wicket.fielderId),
    },
    commentary: ball.commentary,
    bowledAt: ball.bowledAt.toISOString(),
  };
}
