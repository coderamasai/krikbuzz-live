import { In, LessThanOrEqual, type EntityManager } from 'typeorm';
import { Ball } from '../matches/ball.entity.js';
import { toDelivery } from '../matches/delivery.mapper.js';
import { inningsSetup } from '../matches/innings-setup.js';
import { Innings } from '../matches/innings.entity.js';
import { Match } from '../matches/match.entity.js';
import { Player } from '../matches/player.entity.js';
import { totalRuns } from '../scoring/delivery.js';
import { scoreInnings } from '../scoring/innings.js';
import { BALLS_PER_OVER } from '../scoring/rates.js';

/**
 * Everything the commentary of one ball may say, taken from the stored ball and worked out
 * by the scoring engine. Nothing else about the match is given to the model.
 */
export interface BallFacts {
  /** The ball's sequence number: how the answer is matched to the ball, never to be quoted. */
  ball: number;
  innings: number;
  /** As in the commentary feed: `12.4` is the fourth ball of the thirteenth over. */
  over: string;
  battingTeam: string;
  bowlingTeam: string;
  bowler: string;
  striker: string;
  nonStriker: string;
  runsOffBat: number;
  /** Only the kinds that this ball had. */
  extras: { wides?: number; noBalls?: number; byes?: number; legByes?: number };
  /** Everything the ball added to the total. */
  totalRuns: number;
  boundary: 'four' | 'six' | null;
  wicket: {
    kind: string;
    batter: string;
    fielder: string | null;
    batterRuns: number;
    batterBalls: number;
  } | null;
  scoreAfterBall: { runs: number; wickets: number };
  /** Null if the striker was out. */
  strikerAfterBall: { runs: number; balls: number } | null;
  chaseAfterBall: { target: number; runsNeeded: number; ballsRemaining: number | null } | null;
  nextBallIsFreeHit: boolean;
  /** What the scorer wrote about the ball. The only source for shots, places and fielders. */
  recordedDescription: string | null;
}

/** What else is needed to check a line, but is not sent to the model. */
export interface BallContext {
  facts: BallFacts;
  /** Every player of both teams, to catch a line that names somebody else. */
  roster: readonly string[];
}

const WICKET_WORDS: Record<string, string> = {
  bowled: 'bowled',
  caught: 'caught',
  lbw: 'lbw',
  run_out: 'run out',
  stumped: 'stumped',
  hit_wicket: 'hit wicket',
};

/**
 * Reads the facts of some balls of one match. Balls that no longer exist are left out.
 * @param sequences of balls of the same match
 */
export async function readBallFacts(
  manager: EntityManager,
  matchId: string,
  sequences: readonly number[],
): Promise<Map<number, BallContext>> {
  const found = new Map<number, BallContext>();
  const match = await manager.findOne(Match, {
    where: { id: matchId },
    relations: { homeTeam: true, awayTeam: true },
  });
  if (!match?.homeTeam || !match.awayTeam || sequences.length === 0) return found;
  const players = await manager.find(Player, {
    where: [{ teamId: match.homeTeamId }, { teamId: match.awayTeamId }],
    order: { battingPosition: 'ASC' },
  });
  const nameOf = (id: string | null) => players.find((player) => player.id === id)?.name ?? '';
  const teamName = (id: string) =>
    id === match.homeTeamId ? match.homeTeam!.name : match.awayTeam!.name;
  const roster = players.map(({ name }) => name);

  const wanted = await manager.find(Ball, {
    where: { matchId, sequence: In([...sequences]) },
    order: { sequence: 'ASC' },
  });
  for (const inningsId of new Set(wanted.map((ball) => ball.inningsId))) {
    const innings = await manager.findOneBy(Innings, { id: inningsId });
    if (!innings) continue;
    const last = Math.max(
      ...wanted.filter((ball) => ball.inningsId === inningsId).map((ball) => ball.sequence),
    );
    const balls = await manager.find(Ball, {
      where: { inningsId, sequence: LessThanOrEqual(last) },
      order: { sequence: 'ASC' },
    });
    const setup = inningsSetup(match, innings, players);
    const deliveries = balls.map(toDelivery);
    balls.forEach((ball, index) => {
      if (!sequences.includes(ball.sequence)) return;
      const delivery = deliveries[index]!;
      const after = scoreInnings(setup, deliveries.slice(0, index + 1));
      const batter = (id: string) => after.batters.find((each) => each.playerId === id);
      const striker = batter(ball.strikerId);
      const dismissed =
        ball.dismissedPlayerId === null ? undefined : batter(ball.dismissedPlayerId);
      const bowlingTeamId =
        innings.battingTeamId === match.homeTeamId ? match.awayTeamId : match.homeTeamId;
      const { target, oversLimit } = setup;
      found.set(ball.sequence, {
        roster,
        facts: {
          ball: ball.sequence,
          innings: innings.number,
          over: `${ball.overNumber}.${ball.ballInOver}`,
          battingTeam: teamName(innings.battingTeamId),
          bowlingTeam: teamName(bowlingTeamId),
          bowler: nameOf(ball.bowlerId),
          striker: nameOf(ball.strikerId),
          nonStriker: nameOf(ball.nonStrikerId),
          runsOffBat: ball.runsOffBat,
          extras: {
            ...(ball.wides > 0 && { wides: ball.wides }),
            ...(ball.noBalls > 0 && { noBalls: ball.noBalls }),
            ...(ball.byes > 0 && { byes: ball.byes }),
            ...(ball.legByes > 0 && { legByes: ball.legByes }),
          },
          totalRuns: totalRuns(delivery),
          boundary:
            ball.boundary && ball.runsOffBat === 6
              ? 'six'
              : ball.boundary && ball.runsOffBat === 4
                ? 'four'
                : null,
          wicket:
            ball.wicket === null || !dismissed
              ? null
              : {
                  kind: WICKET_WORDS[ball.wicket] ?? ball.wicket,
                  batter: nameOf(ball.dismissedPlayerId),
                  fielder: ball.fielderId === null ? null : nameOf(ball.fielderId),
                  batterRuns: dismissed.runs,
                  batterBalls: dismissed.balls,
                },
          scoreAfterBall: { runs: after.runs, wickets: after.wickets },
          strikerAfterBall:
            striker && !striker.dismissal ? { runs: striker.runs, balls: striker.balls } : null,
          chaseAfterBall:
            target === null
              ? null
              : {
                  target,
                  runsNeeded: Math.max(0, target - after.runs),
                  ballsRemaining:
                    oversLimit === null ? null : oversLimit * BALLS_PER_OVER - after.legalBalls,
                },
          nextBallIsFreeHit: after.freeHit && after.end === null,
          recordedDescription: ball.commentary,
        },
      });
    });
  }
  return found;
}
