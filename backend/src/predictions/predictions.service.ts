import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  LEADERBOARD_PAGE_SIZE,
  type Leaderboard,
  type OwnPredictions,
  type PageQuery,
  type Prediction as PredictionView,
  type PredictionRequest,
} from '@krikbuzz/shared';
import { RateLimiterMemory } from 'rate-limiter-flexible';
import { Any, DataSource, IsNull, MoreThan, type EntityManager } from 'typeorm';
import { consumeRateLimit } from '../common/consume-rate-limit.js';
import { isUniqueViolation } from '../common/is-unique-violation.js';
import { Limiter } from '../common/limiter.js';
import { Ball } from '../matches/ball.entity.js';
import { findInningsUpNext, INNINGS_PER_MATCH } from '../matches/innings-up-next.js';
import { MatchChanges } from '../matches/match-changes.service.js';
import { MatchScorer } from '../matches/match-scorer.service.js';
import { MatchSimulation } from '../matches/match-simulation.entity.js';
import { Match } from '../matches/match.entity.js';
import { PredictionEvent } from './prediction-event.entity.js';
import { Prediction } from './prediction.entity.js';
import { toPredictionView } from './prediction.mapper.js';
import { readLeaderboard, type Ranking } from './read-leaderboard.js';

/** For each user and server process. A whole round has 40 overs. */
export const SUBMISSIONS_PER_MINUTE = 60;
/**
 * Submissions for a match wait for each other in the database. The rest wait here, so
 * that a rush before an over leaves database connections for everything else, and few
 * submissions can be in front of the next ball.
 */
const SUBMISSIONS_AT_ONCE = 3;

/** What has happened to the predictions of a match since a given event. */
export interface PredictionNews {
  /** ID of the newest event, including those that are for other users. */
  lastEvent: number;
  events: PredictionEvent[];
  /** The predictions that the events are about, by user ID. */
  predictions: Map<string, PredictionView[]>;
  /** Null if nothing was scored. */
  ranking: Ranking | null;
}

@Injectable()
export class PredictionsService {
  private readonly attempts = new RateLimiterMemory({
    points: SUBMISSIONS_PER_MINUTE,
    duration: 60,
  });
  private readonly submissions = new Limiter(SUBMISSIONS_AT_ONCE);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly scorer: MatchScorer,
    private readonly changes: MatchChanges,
  ) {}

  /**
   * Stores a prediction, unless the over has started. A ball can only be recorded while
   * the match is locked, and so can a prediction. So either the prediction is committed
   * before the first ball of the over is, or this sees that ball and refuses.
   */
  async submit(
    userId: string,
    matchId: string,
    request: PredictionRequest,
  ): Promise<PredictionView> {
    await consumeRateLimit(this.attempts, userId);
    const prediction = await this.submissions.run(() => this.store(userId, matchId, request));
    // The transaction has committed, so the news is true.
    this.changes.announce(matchId, 'predictions');
    return toPredictionView(prediction);
  }

  private async store(
    userId: string,
    matchId: string,
    { innings: inningsNumber, over: overNumber, bucket }: PredictionRequest,
  ): Promise<Prediction> {
    try {
      return await this.dataSource.transaction(async (manager) => {
        const match = await this.scorer.lock(manager, matchId);
        if (!match) throw new NotFoundException('Match not found');
        const { round, inningsId } = await this.findOpenInnings(
          manager,
          match,
          inningsNumber,
          overNumber,
        );
        const ofOver = { matchId, round, inningsNumber, overNumber };
        const prediction = manager.create(Prediction, {
          ...ofOver,
          userId,
          inningsId,
          predictedBucket: bucket,
          actualRuns: null,
          actualBucket: null,
          points: null,
          scoredAt: null,
        });
        await manager.save(prediction);
        await manager.insert(PredictionEvent, { ...ofOver, userId, type: 'submitted' });
        return prediction;
      });
    } catch (error) {
      // Relies on the constraint and not on a lookup, so there is no way around it.
      if (isUniqueViolation(error, 'predictions_one_per_user_and_over')) {
        throw new ConflictException('You have already predicted this over');
      }
      throw error;
    }
  }

  /**
   * Only overs that can follow the next ball are open: later overs of the innings in
   * play, or of the one the next ball starts. Before the first ball of a round nobody
   * knows who bats second, so that innings opens with it. After the last ball of a
   * match the next ball starts a new round, if the simulator is going to play one.
   * @param match locked in the same transaction, so that no ball can be bowled meanwhile
   * @returns where the prediction belongs. The innings is null if it has not begun.
   * @throws unless the over exists, its innings is open and its first ball has not been bowled
   */
  private async findOpenInnings(
    manager: EntityManager,
    match: Match,
    inningsNumber: number,
    overNumber: number,
  ): Promise<{ round: number; inningsId: string | null }> {
    if (match.format === 'test') {
      throw new ConflictException('There are no predictions for matches of this format');
    }
    if (inningsNumber > INNINGS_PER_MATCH) {
      throw new BadRequestException([`innings: This match has ${INNINGS_PER_MATCH} innings`]);
    }
    if (match.oversPerInnings !== null && overNumber >= match.oversPerInnings) {
      throw new BadRequestException([
        `over: The overs of this match are 0 to ${match.oversPerInnings - 1}`,
      ]);
    }
    if (
      match.status === 'completed' &&
      !(await manager.existsBy(MatchSimulation, { matchId: match.id }))
    ) {
      throw new ConflictException('This match is over');
    }

    const next = await findInningsUpNext(manager, match);
    if (inningsNumber < next.number) throw new ConflictException('This innings is over');
    if (inningsNumber > next.number) {
      if (!next.current) {
        throw new ConflictException(
          'Predictions for this innings open with the first ball of the match',
        );
      }
      return { round: next.round, inningsId: null };
    }
    if (!next.current) return { round: next.round, inningsId: null };

    // Asks for the ball itself. A wide starts an over as well, and is missing from the totals.
    const last = await manager.findOneOrFail(Ball, {
      select: { matchId: true, sequence: true, overNumber: true },
      where: { inningsId: next.current.id },
      order: { sequence: 'DESC' },
    });
    if (overNumber <= last.overNumber) {
      throw new ConflictException('This over has started, so predictions for it are closed');
    }
    return { round: next.round, inningsId: next.current.id };
  }

  /** The predictions of one user, latest over first. */
  async listOwn(userId: string, matchId: string, page: PageQuery): Promise<OwnPredictions> {
    return this.snapshot(async (manager) => {
      await this.assertMatch(manager, matchId);
      const [predictions, total] = await manager.findAndCount(Prediction, {
        where: { userId, matchId },
        order: { round: 'DESC', inningsNumber: 'DESC', overNumber: 'DESC' },
        take: page.limit,
        skip: page.offset,
      });
      const { standings } = await readLeaderboard(manager, matchId, { limit: 0, offset: 0 }, [
        userId,
      ]);
      return {
        matchId,
        total,
        predictions: predictions.map(toPredictionView),
        standing: standings.get(userId) ?? null,
      };
    });
  }

  async leaderboard(matchId: string, page: PageQuery): Promise<Leaderboard> {
    return this.snapshot(async (manager) => {
      await this.assertMatch(manager, matchId);
      const { total, entries } = await readLeaderboard(manager, matchId, page);
      return { matchId, total, entries };
    });
  }

  /** The ID of the newest event of each match, 0 without any. Cheap enough to be asked all the time. */
  async lastEvents(
    matchIds: readonly string[],
    manager = this.dataSource.manager,
  ): Promise<Map<string, number>> {
    const rows = await manager.query<{ match_id: string; last: string }[]>(
      `SELECT match_id, coalesce(
         (SELECT max(id) FROM prediction_events WHERE prediction_events.match_id = asked.match_id),
         0) AS last
       FROM unnest($1::text[]) AS asked (match_id)`,
      [matchIds],
    );
    return new Map(rows.map(({ match_id: matchId, last }) => [matchId, Number(last)]));
  }

  /**
   * Everything after an event, as of one moment.
   * @param userIds who is listening. Events for other users are left out.
   * @returns null if nothing has happened
   */
  async news(
    matchId: string,
    after: number,
    userIds: readonly string[],
  ): Promise<PredictionNews | null> {
    return this.snapshot(async (manager) => {
      const lastEvent = (await this.lastEvents([matchId], manager)).get(matchId) ?? 0;
      if (lastEvent <= after) return null;
      const isNew = { matchId, id: MoreThan(String(after)) };
      const events = await manager.find(PredictionEvent, {
        where: [
          { ...isNew, userId: IsNull() },
          { ...isNew, userId: Any(userIds) },
        ],
        order: { id: 'ASC' },
      });
      const hasScores = events.some(({ type }) => type === 'scored');
      const page = { limit: LEADERBOARD_PAGE_SIZE, offset: 0 };
      return {
        lastEvent,
        events,
        predictions: await this.predictionsOf(manager, events, userIds),
        ranking: hasScores ? await readLeaderboard(manager, matchId, page, userIds) : null,
      };
    });
  }

  private async predictionsOf(
    manager: EntityManager,
    events: readonly PredictionEvent[],
    userIds: readonly string[],
  ): Promise<Map<string, PredictionView[]>> {
    const byUser = new Map<string, PredictionView[]>();
    const overs = events.filter(({ type }) => type !== 'locked');
    if (overs.length === 0 || userIds.length === 0) return byUser;
    const predictions = await manager.find(Prediction, {
      where: overs.map(({ matchId, round, inningsNumber, overNumber }) => ({
        userId: Any(userIds),
        // An account that has been disabled since it connected gets nothing more.
        user: { status: 'active' },
        matchId,
        round,
        inningsNumber,
        overNumber,
      })),
    });
    for (const prediction of predictions) {
      const own = byUser.get(prediction.userId) ?? [];
      byUser.set(prediction.userId, [...own, toPredictionView(prediction)]);
    }
    return byUser;
  }

  private async assertMatch(manager: EntityManager, matchId: string): Promise<void> {
    if (!(await manager.existsBy(Match, { id: matchId }))) {
      throw new NotFoundException('Match not found');
    }
  }

  /** All queries of `read` see the same moment, even while balls are being bowled. */
  private snapshot<T>(read: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.dataSource.transaction('REPEATABLE READ', read);
  }
}
