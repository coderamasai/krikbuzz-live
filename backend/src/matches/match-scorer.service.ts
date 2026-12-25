import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { BallCommentary } from '../commentary/ball-commentary.entity.js';
import { settlePredictions } from '../predictions/settle-predictions.js';
import { enqueueWicketAlert } from '../push/wicket-alerts.js';
import type { Delivery } from '../scoring/delivery.js';
import {
  applyDelivery,
  nextPosition,
  scoreInnings,
  type InningsSetup,
  type InningsState,
} from '../scoring/innings.js';
import { ScoringError } from '../scoring/scoring-error.js';
import { enqueueInningsSummary } from '../summaries/innings-summary-jobs.js';
import { Ball } from './ball.entity.js';
import { toDelivery } from './delivery.mapper.js';
import { inningsSetup } from './innings-setup.js';
import { findInningsUpNext, INNINGS_PER_MATCH, type InningsUpNext } from './innings-up-next.js';
import { Innings } from './innings.entity.js';
import { Match } from './match.entity.js';
import { Player } from './player.entity.js';

export { INNINGS_PER_MATCH };

/** Everything needed to bowl the next ball of a locked match. */
export interface MatchPosition {
  match: Match;
  /** The innings the next ball belongs to. Not stored yet when that ball starts it. */
  innings: Pick<Innings, 'round' | 'number' | 'battingTeamId' | 'target'> & { id: string | null };
  state: InningsState;
  players: ReadonlyMap<string, Player>;
}

/**
 * The only code that writes balls. Every method runs inside the caller's
 * transaction, and the lock on the match row makes deliveries wait for each other.
 */
@Injectable()
export class MatchScorer {
  /** Until the transaction ends, no delivery of this match and no prediction can be recorded. */
  lock(manager: EntityManager, matchId: string): Promise<Match | null> {
    return manager.findOne(Match, { where: { id: matchId }, lock: { mode: 'pessimistic_write' } });
  }

  /**
   * Works out where the match stands from its recorded balls. After the last ball of
   * an innings the position is the start of the next one, and after the last ball of
   * the match it is the start of a new round.
   * @param match locked with {@link lock} in the same transaction
   * @param battingFirst picks the side that bats first when a round starts
   */
  async position(
    manager: EntityManager,
    match: Match,
    battingFirst: () => string,
  ): Promise<MatchPosition> {
    if (match.format === 'test') {
      throw new ScoringError('Only matches with one innings a side can be scored');
    }
    const players = await manager.find(Player, {
      where: [{ teamId: match.homeTeamId }, { teamId: match.awayTeamId }],
      order: { battingPosition: 'ASC' },
    });
    const innings = this.nextInnings(match, await findInningsUpNext(manager, match), battingFirst);
    const balls =
      innings.id === null
        ? []
        : await manager.find(Ball, {
            where: { inningsId: innings.id },
            order: { sequence: 'ASC' },
          });
    const setup: InningsSetup = inningsSetup(match, innings, players);
    return {
      match,
      innings,
      state: scoreInnings(setup, balls.map(toDelivery)),
      players: new Map(players.map((player) => [player.id, player])),
    };
  }

  private nextInnings(
    match: Match,
    { round, number, current, previous }: InningsUpNext,
    battingFirst: () => string,
  ): MatchPosition['innings'] {
    if (current) return current;
    if (previous) {
      return {
        id: null,
        round,
        number,
        battingTeamId:
          previous.battingTeamId === match.homeTeamId ? match.awayTeamId : match.homeTeamId,
        target: previous.totalRuns + 1,
      };
    }
    return { id: null, round, number, battingTeamId: battingFirst(), target: null };
  }

  /**
   * Scores one delivery and writes the ball, the innings totals, the sequence number,
   * what the ball means for the predictions, the job for its AI commentary, the alert of a
   * wicket and, if the ball ends the innings, the job for the AI summary of the innings
   * together.
   * Nothing is visible to readers until the transaction commits.
   * @throws {ScoringError} if the rules do not allow the delivery; nothing is written
   */
  async record(
    manager: EntityManager,
    position: MatchPosition,
    delivery: Delivery,
    commentary: string | null,
  ): Promise<number> {
    const { match, innings, state } = position;
    const next = applyDelivery(state, delivery);
    const now = new Date();
    const sequence = match.lastSequence + 1;
    const { over, ball } = nextPosition(state);

    const totals = {
      totalRuns: next.runs,
      wickets: next.wickets,
      legalBalls: next.legalBalls,
      closedAt: next.end ? now : null,
    };
    let inningsId = innings.id;
    if (inningsId === null) {
      const { round, number, battingTeamId, target } = innings;
      const row = { matchId: match.id, round, number, battingTeamId, target, ...totals };
      inningsId = (await manager.save(manager.create(Innings, row))).id;
    } else {
      await manager.update(Innings, { id: inningsId }, totals);
    }

    await manager.insert(Ball, {
      matchId: match.id,
      sequence,
      inningsId,
      overNumber: over,
      ballInOver: ball,
      strikerId: delivery.strikerId,
      nonStrikerId: delivery.nonStrikerId,
      bowlerId: delivery.bowlerId,
      runsOffBat: delivery.runsOffBat,
      wides: delivery.wides,
      noBalls: delivery.noBalls,
      byes: delivery.byes,
      legByes: delivery.legByes,
      boundary: delivery.boundary,
      wicket: delivery.wicket?.kind ?? null,
      dismissedPlayerId: delivery.wicket?.dismissedId ?? null,
      fielderId: delivery.wicket?.fielderId ?? null,
      commentary,
      // The time of the transaction would be from before it had the lock, and so perhaps
      // earlier than a prediction that was let in first.
      bowledAt: () => 'clock_timestamp()',
    });

    // Only the job: the line is written after the commit, so the AI never holds up a ball.
    // Written here, a committed ball always has its job and a ball rolled back never has one.
    await manager.insert(BallCommentary, {
      matchId: match.id,
      ballSequence: sequence,
      inningsNumber: innings.number,
    });

    // And for a wicket, its push notification, if anybody follows the match. In a savepoint:
    // if storing the alert fails, the ball is stored all the same.
    if (delivery.wicket) {
      await enqueueWicketAlert(manager, { matchId: match.id, sequence });
    }

    // The same for the summary of an innings, which exists only once the innings has ended.
    // The scoring engine accepts no ball after the end, so an innings ends only once.
    if (next.end) {
      await enqueueInningsSummary(manager, {
        matchId: match.id,
        inningsId,
        inningsNumber: innings.number,
        lastBallSequence: sequence,
      });
    }

    await settlePredictions(manager, {
      innings: { id: inningsId, matchId: match.id, round: innings.round, number: innings.number },
      before: state,
      after: next,
    });

    const startsRound = innings.id === null && innings.number === 1;
    await manager.update(
      Match,
      { id: match.id },
      {
        lastSequence: sequence,
        round: innings.round,
        status: next.end && innings.number === INNINGS_PER_MATCH ? 'completed' : 'live',
        ...(startsRound && { startsAt: now }),
      },
    );
    return sequence;
  }
}
