import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { MatchDetail, Scorecard } from '@krikbuzz/shared';
import { DataSource } from 'typeorm';
import { Ball } from '../matches/ball.entity.js';
import { toDelivery } from '../matches/delivery.mapper.js';
import { MatchesService } from '../matches/matches.service.js';
import { Player } from '../matches/player.entity.js';
import { isLegal, totalRuns } from '../scoring/delivery.js';
import { formatOvers } from '../scoring/rates.js';
import { decideResult } from '../scoring/result.js';

export interface BatterLine {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number | null;
  /** `not out`, or how the batter got out. */
  status: string;
  out: boolean;
  onStrike: boolean;
}

export interface BowlerLine {
  name: string;
  overs: string;
  maidens: number;
  runs: number;
  wickets: number;
  economy: number | null;
  wides: number;
  noBalls: number;
  bowlingNow: boolean;
}

export interface InningsContext {
  number: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  legalBalls: number;
  runRate: number | null;
  /** Null for the side that bats first. */
  target: number | null;
  closed: boolean;
  /** Wickets the batting side can still lose before it is all out. */
  wicketsInHand: number;
  extras: { wides: number; noBalls: number; byes: number; legByes: number; total: number };
  batting: BatterLine[];
  bowling: BowlerLine[];
  partnership: { runs: number; balls: number };
  fallOfWickets: { wicket: number; score: number; overs: string; batter: string }[];
  /** Null for the side that bats first, and once the innings is closed. */
  chase: {
    runsNeeded: number;
    ballsRemaining: number | null;
    requiredRunRate: number | null;
  } | null;
}

/**
 * Where the match stands, decided in application code from the status and the scorecards.
 * Being ahead is not winning: only a completed match has a winner.
 */
export interface Standing {
  /**
   * How far the match has got. `unknown` when the status and the scorecards do not fit together,
   * such as a match that is live or completed without a scorecard.
   */
  phase: 'not started' | 'first innings' | 'innings break' | 'chase' | 'completed' | 'unknown';
  /** The side that won. Null unless the match is completed with a result, and for a tie. */
  winner: string | null;
  /** True only for a completed match whose two innings ended level. */
  tied: boolean;
  /** True during a chase in which the scores are level and the match goes on. */
  scoresLevel: boolean;
  /**
   * During a limited-overs chase in which a legal ball has been faced: the chasing side when its
   * run rate is above the required run rate, the other side when it is below, and null when they
   * are equal or there is no chase. A comparison of two rates, not a prediction.
   */
  aheadOnRunRate: string | null;
}

/**
 * The verified facts of a match: what Ask the Match may say. Every number is worked out here,
 * by the scoring engine or from the stored balls, and never by the language model.
 */
export interface MatchContext {
  match: {
    id: string;
    competition: string;
    venue: string;
    format: string;
    /** Null means unlimited overs. */
    oversPerInnings: number | null;
    status: 'scheduled' | 'live' | 'completed';
    teams: [string, string];
    /** A simulated match is played again and again. Each playing is a round. */
    round: number | null;
    result: string | null;
    previousRoundResult: string | null;
  };
  /** The innings of the current round, in the order they were played. */
  innings: InningsContext[];
  standing: Standing;
  /** The innings in progress, if one is. */
  current: {
    innings: number;
    battingTeam: string;
    striker: BatterLine | null;
    nonStriker: BatterLine | null;
    bowler: BowlerLine | null;
  } | null;
  /** The last few deliveries of the round, newest last. */
  recentBalls: {
    innings: number;
    over: string;
    bowler: string;
    striker: string;
    runs: number;
    wicket: string | null;
    description: string | null;
  }[];
  /** Ranked in application code, across the innings of this round. */
  leaders: {
    topScorers: { name: string; team: string; runs: number; balls: number }[];
    topWicketTakers: { name: string; team: string; wickets: number; runs: number; overs: string }[];
  };
}

/** Enough to say what just happened, and a bound on what is sent to the model. */
const RECENT_BALLS = 6;
const LEADERS = 3;

/**
 * Builds the verified context of a match from PostgreSQL, at one moment. The scorecards come
 * from the same scoring engine as the match page, and the rest from the stored balls.
 */
@Injectable()
export class MatchContextService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly matches: MatchesService,
  ) {}

  /** @throws {NotFoundException} if there is no such match */
  build(matchId: string): Promise<MatchContext> {
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      const detail = await this.matches.detailIn(manager, matchId);
      const [{ round }] = await manager.query<[{ round: number }]>(
        'SELECT round FROM matches WHERE id = $1',
        [matchId],
      );
      const players = await manager.find(Player, {
        where: detail.teams.map((team) => ({ teamId: team.id })),
      });
      const balls = await manager
        .createQueryBuilder(Ball, 'ball')
        .innerJoinAndSelect('ball.innings', 'innings')
        .where('ball.matchId = :matchId', { matchId })
        .andWhere('innings.round = :round', { round })
        .orderBy('ball.sequence', 'ASC')
        .getMany();
      return toContext(detail, round, balls, players);
    });
  }
}

/** Kept apart from the database, so that it can be tested with known balls. */
export function toContext(
  detail: MatchDetail,
  round: number,
  balls: readonly Ball[],
  players: readonly Pick<Player, 'id' | 'name' | 'teamId'>[],
): MatchContext {
  const nameOf = (id: string | null) => players.find((player) => player.id === id)?.name ?? '';
  const teamName = (id: string) => detail.teams.find((team) => team.id === id)?.name ?? '';
  const otherTeam = (id: string) => detail.teams.find((team) => team.id !== id)?.name ?? '';
  const squad = (teamId: string) => players.filter((player) => player.teamId === teamId).length;
  const innings = detail.scorecards.map((card) => ({
    ...toInnings(card, teamName(card.battingTeamId), otherTeam(card.battingTeamId)),
    // The side is all out when one batter is left without a partner.
    wicketsInHand: Math.max(0, squad(card.battingTeamId) - 1 - card.wickets),
    fallOfWickets: fallOfWickets(
      balls.filter((ball) => ball.innings?.number === card.number),
      nameOf,
    ),
  }));
  const open = innings.find((each) => !each.closed);
  const recent = balls.slice(-RECENT_BALLS).map((ball) => ({
    innings: ball.innings?.number ?? 0,
    over: `${ball.overNumber}.${ball.ballInOver}`,
    bowler: nameOf(ball.bowlerId),
    striker: nameOf(ball.strikerId),
    runs: totalRuns(toDelivery(ball)),
    wicket:
      ball.wicket === null
        ? null
        : `${nameOf(ball.dismissedPlayerId)} (${ball.wicket.replace('_', ' ')})`,
    description: ball.commentary,
  }));

  const batters = innings.flatMap((each) =>
    each.batting.map((line) => ({ ...line, team: each.battingTeam })),
  );
  const bowlers = innings.flatMap((each) =>
    each.bowling.map((line) => ({ ...line, team: each.bowlingTeam })),
  );
  return {
    match: {
      id: detail.id,
      competition: detail.competition,
      venue: detail.venue,
      format: detail.format.toUpperCase() === 'TEST' ? 'Test' : detail.format.toUpperCase(),
      oversPerInnings: detail.oversPerInnings,
      status: detail.status,
      teams: [detail.teams[0].name, detail.teams[1].name],
      round: detail.simulation ? round : null,
      result: detail.result,
      previousRoundResult: detail.simulation?.previousResult ?? null,
    },
    innings,
    standing: standingOf(detail.status, detail.result, innings),
    current: open
      ? {
          innings: open.number,
          battingTeam: open.battingTeam,
          striker: open.batting.find((line) => line.onStrike) ?? null,
          nonStriker: open.batting.find((line) => !line.out && !line.onStrike) ?? null,
          bowler: open.bowling.find((line) => line.bowlingNow) ?? null,
        }
      : null,
    recentBalls: recent,
    leaders: {
      topScorers: batters
        .filter((line) => line.balls > 0 || line.runs > 0)
        .sort((a, b) => b.runs - a.runs || a.balls - b.balls)
        .slice(0, LEADERS)
        .map(({ name, team, runs, balls: faced }) => ({ name, team, runs, balls: faced })),
      topWicketTakers: bowlers
        .filter((line) => line.wickets > 0)
        .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)
        .slice(0, LEADERS)
        .map(({ name, team, wickets, runs, overs }) => ({ name, team, wickets, runs, overs })),
    },
  };
}

/**
 * Where the match stands. A winner is named only for a completed match whose result is recorded
 * and whose two innings are closed, by the same rule that the scoring engine decides results by.
 */
export function standingOf(
  status: MatchContext['match']['status'],
  result: string | null,
  innings: readonly InningsContext[],
): Standing {
  const standing = (phase: Standing['phase'], more: Partial<Standing> = {}): Standing => ({
    phase,
    winner: null,
    tied: false,
    scoresLevel: false,
    aheadOnRunRate: null,
    ...more,
  });
  const [first, second, ...more] = innings;
  if (more.length > 0) return standing('unknown');
  if (status === 'scheduled') return standing(first ? 'unknown' : 'not started');
  if (status === 'completed') {
    if (!result || !first?.closed || !second?.closed) return standing('unknown');
    const { winnerId } = decideResult(
      { battingTeamId: first.battingTeam, runs: first.runs, wickets: first.wickets },
      { battingTeamId: second.battingTeam, runs: second.runs, wickets: second.wickets },
    );
    return standing('completed', { winner: winnerId, tied: winnerId === null });
  }
  if (!first) return standing('unknown');
  if (!first.closed) return second ? standing('unknown') : standing('first innings');
  if (!second) return standing('innings break');
  if (second.closed || !second.chase) return standing('unknown');

  // Compared as they are shown, to two decimal places.
  const { requiredRunRate } = second.chase;
  const gap =
    requiredRunRate === null || second.runRate === null
      ? 0
      : Math.round(second.runRate * 100) - Math.round(requiredRunRate * 100);
  return standing('chase', {
    scoresLevel: second.runs === first.runs,
    aheadOnRunRate: gap > 0 ? second.battingTeam : gap < 0 ? first.battingTeam : null,
  });
}

function toInnings(
  card: Scorecard,
  battingTeam: string,
  bowlingTeam: string,
): Omit<InningsContext, 'fallOfWickets' | 'wicketsInHand'> {
  return {
    number: card.number,
    battingTeam,
    bowlingTeam,
    runs: card.runs,
    wickets: card.wickets,
    overs: card.overs,
    legalBalls: card.legalBalls,
    runRate: card.runRate,
    target: card.target,
    closed: card.closed,
    extras: card.extras,
    batting: card.batting.map((line) => ({
      name: line.player.name,
      runs: line.runs,
      balls: line.balls,
      fours: line.fours,
      sixes: line.sixes,
      strikeRate: line.strikeRate,
      status: line.status,
      out: line.out,
      onStrike: line.onStrike,
    })),
    bowling: card.bowling.map((line) => ({
      name: line.player.name,
      overs: line.overs,
      maidens: line.maidens,
      runs: line.runs,
      wickets: line.wickets,
      economy: line.economy,
      wides: line.wides,
      noBalls: line.noBalls,
      bowlingNow: line.bowling,
    })),
    partnership: card.partnership,
    chase: card.chase,
  };
}

/** The score at each wicket, counted from the balls in the order they were bowled. */
function fallOfWickets(
  balls: readonly Ball[],
  nameOf: (id: string | null) => string,
): InningsContext['fallOfWickets'] {
  const wickets: InningsContext['fallOfWickets'] = [];
  let score = 0;
  let legalBalls = 0;
  for (const ball of balls) {
    const delivery = toDelivery(ball);
    score += totalRuns(delivery);
    if (isLegal(delivery)) legalBalls += 1;
    if (delivery.wicket) {
      wickets.push({
        wicket: wickets.length + 1,
        score,
        overs: formatOvers(legalBalls),
        batter: nameOf(delivery.wicket.dismissedId),
      });
    }
  }
  return wickets;
}
