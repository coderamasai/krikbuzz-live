import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Ball } from '../matches/ball.entity.js';
import { toDelivery } from '../matches/delivery.mapper.js';
import { inningsSetup } from '../matches/innings-setup.js';
import { Innings } from '../matches/innings.entity.js';
import { teamsOf } from '../matches/match.mapper.js';
import { Match } from '../matches/match.entity.js';
import { Player } from '../matches/player.entity.js';
import { isCreditedToBowler, isFaced, totalRuns, type Delivery } from '../scoring/delivery.js';
import { scoreInnings, type InningsEnd } from '../scoring/innings.js';
import { formatOvers, runsPerOver } from '../scoring/rates.js';
import { decideResult, describeResult, type FinishedInnings } from '../scoring/result.js';

/**
 * The verified facts of an innings that has ended: all that its summary may say. Every number
 * is worked out here, by the scoring engine or from the stored balls, and never by the model.
 */
export interface InningsFacts {
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  /** Null means unlimited overs. */
  oversPerInnings: number | null;
  total: { runs: number; wickets: number; overs: string; score: string };
  /** Runs per over. Null if no legal ball was bowled. */
  runRate: number | null;
  howItEnded: string;
  /** Runs needed to win, for the chase. */
  target: number | null;
  /** What the side that bats second will need to win, set by the first innings. */
  targetSet: number | null;
  /** How the match ended, once the chase has ended. */
  result: string | null;
  extras: { total: number; wides: number; noBalls: number; byes: number; legByes: number };
  boundaries: { fours: number; sixes: number };
  topScorers: {
    name: string;
    runs: number;
    balls: number;
    fours: number;
    sixes: number;
    notOut: boolean;
    milestone: 'century' | 'half-century' | null;
  }[];
  topWicketTakers: {
    name: string;
    wickets: number;
    runsConceded: number;
    overs: string;
    figures: string;
  }[];
  highestPartnership: {
    runs: number;
    balls: number;
    batters: [string, string];
    /** It was for this wicket: 1 for the opening stand. */
    forWicket: number;
    unbroken: boolean;
  } | null;
  fallOfWickets: {
    wicket: number;
    /** The total when the wicket fell. */
    score: number;
    overs: string;
    /** The over in which it fell, counted from 1. */
    inOver: number;
    batter: string;
    howOut: string;
    /** Null for a run-out, which no bowler is credited with. */
    bowler: string | null;
    fielder: string | null;
  }[];
  /** The innings in stretches of overs, such as the powerplay of a T20. */
  scoringPeriods: { overs: string; runs: number; wickets: number; fours: number; sixes: number }[];
  mostRunsInAnOver: { over: number; bowler: string; runs: number; wickets: number } | null;
}

/** The facts, and what the check of the answer needs besides. */
export interface SummaryContext {
  facts: InningsFacts;
  /** Every player of both teams, also those that the facts do not name. */
  squad: string[];
}

/** What {@link toSummaryContext} works from: rows as they are stored. */
export interface SummarySource {
  match: Pick<Match, 'format' | 'oversPerInnings'>;
  innings: Pick<Innings, 'number' | 'battingTeamId' | 'target'>;
  teams: readonly { id: string; name: string }[];
  /** Both teams, in batting order. */
  players: readonly Player[];
  /** The balls of the innings, in the order they were bowled. */
  balls: readonly Pick<Ball, 'overNumber'>[];
  deliveries: readonly Delivery[];
  /** The innings before a chase, for the result. */
  firstInnings: FinishedInnings | null;
}

const LEADERS = 3;

const HOW_IT_ENDED: Record<InningsEnd, string> = {
  all_out: 'all out',
  overs_complete: 'the overs ran out',
  target_reached: 'the target was reached',
};

/**
 * Builds the verified context of an innings from PostgreSQL, at one moment, with the same
 * scoring engine as the scorecard. Read in a short transaction of its own: the model is asked
 * after it has ended, never inside it.
 */
@Injectable()
export class InningsSummaryContextService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** @returns null if there is no such innings, or it has not ended */
  build(matchId: string, inningsId: string): Promise<SummaryContext | null> {
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      const innings = await manager.findOneBy(Innings, { id: inningsId, matchId });
      if (!innings || innings.closedAt === null) return null;
      const match = await manager.findOne(Match, {
        where: { id: matchId },
        relations: { homeTeam: true, awayTeam: true },
      });
      if (!match) return null;
      const players = await manager.find(Player, {
        where: [{ teamId: match.homeTeamId }, { teamId: match.awayTeamId }],
        order: { battingPosition: 'ASC' },
      });
      const balls = await manager.find(Ball, { where: { inningsId }, order: { sequence: 'ASC' } });
      const first =
        innings.number === 2
          ? await manager.findOneBy(Innings, { matchId, round: innings.round, number: 1 })
          : null;
      return toSummaryContext({
        match,
        innings,
        teams: teamsOf(match),
        players,
        balls,
        deliveries: balls.map(toDelivery),
        firstInnings: first && {
          battingTeamId: first.battingTeamId,
          runs: first.totalRuns,
          wickets: first.wickets,
        },
      });
    });
  }
}

/**
 * Kept apart from the database, so that it can be tested with known balls.
 * @returns null if the balls do not end the innings
 */
export function toSummaryContext(source: SummarySource): SummaryContext | null {
  const { match, innings, teams, players, balls, deliveries } = source;
  const state = scoreInnings(inningsSetup(match, innings, players), deliveries);
  if (state.end === null) return null;
  const nameOf = (id: string | null) =>
    id === null ? null : (players.find((player) => player.id === id)?.name ?? null);
  const name = (id: string) => nameOf(id) ?? '';
  const teamName = (id: string) => teams.find((team) => team.id === id)?.name ?? '';
  const bowlingTeamId = teams.find((team) => team.id !== innings.battingTeamId)?.id ?? '';
  const { runs, wickets, legalBalls, extras } = state;

  const fours = state.batters.reduce((sum, batter) => sum + batter.fours, 0);
  const sixes = state.batters.reduce((sum, batter) => sum + batter.sixes, 0);
  const isChaseOver = innings.number === 2 && source.firstInnings !== null;
  const facts: InningsFacts = {
    innings: innings.number,
    battingTeam: teamName(innings.battingTeamId),
    bowlingTeam: teamName(bowlingTeamId),
    oversPerInnings: match.oversPerInnings,
    total: { runs, wickets, overs: formatOvers(legalBalls), score: `${runs}/${wickets}` },
    runRate: runsPerOver(runs, legalBalls),
    howItEnded: HOW_IT_ENDED[state.end],
    target: innings.target,
    targetSet: innings.number === 1 ? runs + 1 : null,
    result: isChaseOver
      ? describeResult(
          decideResult(source.firstInnings!, {
            battingTeamId: innings.battingTeamId,
            runs,
            wickets,
          }),
          teamName,
        )
      : null,
    extras: {
      total: extras.wides + extras.noBalls + extras.byes + extras.legByes,
      ...extras,
    },
    boundaries: { fours, sixes },
    topScorers: state.batters
      .filter((batter) => batter.balls > 0 || batter.runs > 0)
      .sort((a, b) => b.runs - a.runs || a.balls - b.balls)
      .slice(0, LEADERS)
      .map((batter) => ({
        name: name(batter.playerId),
        runs: batter.runs,
        balls: batter.balls,
        fours: batter.fours,
        sixes: batter.sixes,
        notOut: batter.dismissal === null,
        milestone: batter.runs >= 100 ? 'century' : batter.runs >= 50 ? 'half-century' : null,
      })),
    topWicketTakers: state.bowlers
      .filter((bowler) => bowler.wickets > 0)
      .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)
      .slice(0, LEADERS)
      .map((bowler) => ({
        name: name(bowler.playerId),
        wickets: bowler.wickets,
        runsConceded: bowler.runs,
        overs: formatOvers(bowler.legalBalls),
        figures: `${bowler.wickets}/${bowler.runs}`,
      })),
    highestPartnership: highestPartnership(deliveries, name),
    fallOfWickets: fallOfWickets(balls, deliveries, nameOf),
    scoringPeriods: scoringPeriods(balls, deliveries, match.oversPerInnings),
    mostRunsInAnOver: mostRunsInAnOver(state.overs, name),
  };
  return { facts, squad: players.map((player) => player.name) };
}

/** Partnerships as the scoring engine counts them: every run, and the balls faced. */
function highestPartnership(
  deliveries: readonly Delivery[],
  name: (id: string) => string,
): InningsFacts['highestPartnership'] {
  let best: InningsFacts['highestPartnership'] = null;
  let current = { runs: 0, balls: 0, batters: null as [string, string] | null };
  let fallen = 0;
  const close = (unbroken: boolean) => {
    if (current.batters === null) return;
    // The first stand of most runs, and of those the one that took the fewest balls.
    if (
      best === null ||
      current.runs > best.runs ||
      (current.runs === best.runs && current.balls < best.balls)
    ) {
      best = { ...current, batters: current.batters, forWicket: fallen + 1, unbroken };
    }
  };
  for (const delivery of deliveries) {
    current.batters ??= [name(delivery.strikerId), name(delivery.nonStrikerId)];
    current.runs += totalRuns(delivery);
    if (isFaced(delivery)) current.balls += 1;
    if (delivery.wicket) {
      close(false);
      fallen += 1;
      current = { runs: 0, balls: 0, batters: null };
    }
  }
  close(true);
  return best;
}

function fallOfWickets(
  balls: readonly Pick<Ball, 'overNumber'>[],
  deliveries: readonly Delivery[],
  nameOf: (id: string | null) => string | null,
): InningsFacts['fallOfWickets'] {
  const wickets: InningsFacts['fallOfWickets'] = [];
  let score = 0;
  let legalBalls = 0;
  deliveries.forEach((delivery, index) => {
    score += totalRuns(delivery);
    if (delivery.wides === 0 && delivery.noBalls === 0) legalBalls += 1;
    const { wicket } = delivery;
    if (!wicket) return;
    wickets.push({
      wicket: wickets.length + 1,
      score,
      overs: formatOvers(legalBalls),
      inOver: (balls[index]?.overNumber ?? 0) + 1,
      batter: nameOf(wicket.dismissedId) ?? '',
      howOut: wicket.kind.replace('_', ' '),
      bowler: isCreditedToBowler(wicket) ? nameOf(delivery.bowlerId) : null,
      fielder: nameOf(wicket.fielderId),
    });
  });
  return wickets;
}

/** The stretches of overs that are usually told apart: the powerplay, the middle, the end. */
function periodsOf(oversPerInnings: number | null): [number, number][] {
  if (oversPerInnings === 20) {
    return [
      [1, 6],
      [7, 15],
      [16, 20],
    ];
  }
  if (oversPerInnings === 50) {
    return [
      [1, 10],
      [11, 40],
      [41, 50],
    ];
  }
  // Otherwise in blocks of equal length.
  const length = oversPerInnings === null || oversPerInnings > 30 ? 10 : 5;
  const last = oversPerInnings ?? 450;
  const periods: [number, number][] = [];
  for (let from = 1; from <= last; from += length) {
    periods.push([from, Math.min(last, from + length - 1)]);
  }
  return periods;
}

function scoringPeriods(
  balls: readonly Pick<Ball, 'overNumber'>[],
  deliveries: readonly Delivery[],
  oversPerInnings: number | null,
): InningsFacts['scoringPeriods'] {
  const lastOver = (balls.at(-1)?.overNumber ?? -1) + 1;
  return periodsOf(oversPerInnings)
    .filter(([from]) => from <= lastOver)
    .map(([from, to]) => {
      const until = Math.min(to, lastOver);
      const period = { overs: `${from}-${until}`, runs: 0, wickets: 0, fours: 0, sixes: 0 };
      deliveries.forEach((delivery, index) => {
        const over = (balls[index]?.overNumber ?? -1) + 1;
        if (over < from || over > until) return;
        period.runs += totalRuns(delivery);
        if (delivery.wicket) period.wickets += 1;
        if (delivery.boundary && delivery.runsOffBat === 4) period.fours += 1;
        if (delivery.boundary && delivery.runsOffBat === 6) period.sixes += 1;
      });
      return period;
    });
}

function mostRunsInAnOver(
  overs: readonly { bowlerId: string; runs: number; wickets: number }[],
  name: (id: string) => string,
): InningsFacts['mostRunsInAnOver'] {
  let best: InningsFacts['mostRunsInAnOver'] = null;
  overs.forEach((over, index) => {
    if (best === null || over.runs > best.runs) {
      best = {
        over: index + 1,
        bowler: name(over.bowlerId),
        runs: over.runs,
        wickets: over.wickets,
      };
    }
  });
  return best;
}
