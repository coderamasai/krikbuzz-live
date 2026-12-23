import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  type BeforeApplicationShutdown,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import type { SimulateResponse } from '@krikbuzz/shared';
import { DataSource, QueryFailedError, type EntityManager } from 'typeorm';
import { ProblemLog } from '../common/problem-log.js';
import type { Env } from '../config/env.js';
import { MatchChanges } from '../matches/match-changes.service.js';
import { MatchScorer, type MatchPosition } from '../matches/match-scorer.service.js';
import { MatchSimulation } from '../matches/match-simulation.entity.js';
import { Match } from '../matches/match.entity.js';
import { writeCommentary } from './commentary.js';
import { pick } from './random.js';
import { simulateDelivery } from './simulate-delivery.js';

const UNDEFINED_TABLE = '42P01';

/**
 * Bowls the balls of simulated matches.
 *
 * Whether a match is being simulated is stored in the database, not in this process,
 * so it survives a restart. Each server process looks for running simulations at a
 * fixed interval and bowls one ball in each. A lease decides which process may do
 * that. It is renewed in the same transaction that writes the ball, so two processes
 * can never both bowl, and a process that dies is replaced once its lease runs out.
 *
 * Nothing about the score is remembered between balls. A ball that fails for any
 * reason is rolled back completely, and the next attempt starts from the stored balls.
 */
@Injectable()
export class SimulatorService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('Simulator');
  private readonly processId = randomUUID();
  private readonly intervalMs: number;
  private timer: NodeJS.Timeout | undefined;
  /** The balls being bowled right now, one in each running match. */
  private inProgress: Promise<void> | null = null;
  private closing = false;
  private readonly problems = new ProblemLog(this.logger);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly scorer: MatchScorer,
    private readonly changes: MatchChanges,
    config: ConfigService<Env, true>,
  ) {
    this.intervalMs = config.get('SIMULATOR_INTERVAL_MS', { infer: true });
  }

  onApplicationBootstrap(): void {
    this.schedule(0);
  }

  /** Finishes the current ball, then lets another process take over at once. */
  async beforeApplicationShutdown(): Promise<void> {
    this.closing = true;
    clearTimeout(this.timer);
    await this.inProgress;
    await this.attempt('shutdown', () =>
      this.dataSource.manager.update(
        MatchSimulation,
        { leaseOwner: this.processId },
        { leaseOwner: null, leaseExpiresAt: null },
      ),
    );
  }

  /** Starting a match that is running already changes nothing. */
  async start(matchId: string): Promise<SimulateResponse> {
    const changed = await this.setState(matchId, 'running');
    // Bowls the first ball now. If balls are being bowled, the next ones are due shortly.
    if (changed && !this.inProgress) this.schedule(0);
    return { matchId, running: true, changed };
  }

  /** Waits for a ball that is being written. After this, no other ball follows. */
  async stop(matchId: string): Promise<SimulateResponse> {
    const changed = await this.setState(matchId, 'stopped');
    return { matchId, running: false, changed };
  }

  private async setState(matchId: string, state: 'running' | 'stopped'): Promise<boolean> {
    const { manager } = this.dataSource;
    const { affected } = await manager.update(
      MatchSimulation,
      { matchId, state: state === 'running' ? 'stopped' : 'running' },
      { state, leaseOwner: null, leaseExpiresAt: null },
    );
    if (affected) {
      this.changes.announce(matchId);
      return true;
    }
    if (await manager.existsBy(MatchSimulation, { matchId })) return false;
    if (await manager.existsBy(Match, { id: matchId })) {
      throw new ConflictException('This match is not simulated');
    }
    throw new NotFoundException('Match not found');
  }

  private schedule(delayMs: number): void {
    if (this.closing) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.inProgress = this.bowlEverywhere();
    }, delayMs);
  }

  private async bowlEverywhere(): Promise<void> {
    const startedAt = performance.now();
    await this.attempt('finding matches', async () => {
      const running = await this.dataSource.manager.findBy(MatchSimulation, { state: 'running' });
      for (const { matchId } of running) await this.attempt(matchId, () => this.bowl(matchId));
    });
    this.inProgress = null;
    // Measured from the start, so that slow queries do not add to the time between balls.
    this.schedule(Math.max(0, this.intervalMs - (performance.now() - startedAt)));
  }

  private async bowl(matchId: string): Promise<void> {
    const isBowled = await this.dataSource.transaction(async (manager) => {
      if (!(await this.renewLease(manager, matchId))) return false;
      const match = await this.scorer.lock(manager, matchId);
      if (!match) return false;
      const position = await this.scorer.position(manager, match, () =>
        pick(Math.random, [match.homeTeamId, match.awayTeamId]),
      );
      await this.bowlNext(manager, position);
      return true;
    });
    // The transaction has committed, so from here on everybody can read the ball.
    if (isBowled) this.changes.announce(matchId);
  }

  private async bowlNext(manager: EntityManager, position: MatchPosition): Promise<void> {
    const { state, players } = position;
    const find = (id: string) => {
      const player = players.get(id);
      if (!player) throw new Error(`Player ${id} is not in either team`);
      return player;
    };
    const delivery = simulateDelivery(state, (id) => find(id).role, Math.random);
    const commentary = writeCommentary(state, delivery, (id) => find(id).name, Math.random);
    await this.scorer.record(manager, position, delivery, commentary);
  }

  /**
   * True if this process may bowl the next ball. The update keeps the row locked until
   * the ball is stored, which is what makes {@link stop} and other processes wait.
   */
  private async renewLease(manager: EntityManager, matchId: string): Promise<boolean> {
    const { affected } = await manager
      .createQueryBuilder()
      .update(MatchSimulation)
      .set({
        leaseOwner: this.processId,
        // Two missed balls, and another process takes over.
        leaseExpiresAt: () => `now() + ${2 * this.intervalMs} * interval '1 millisecond'`,
      })
      .where(`match_id = :matchId AND state = 'running'`, { matchId })
      .andWhere(`(lease_owner IS NULL OR lease_owner = :owner OR lease_expires_at < now())`, {
        owner: this.processId,
      })
      .execute();
    return affected === 1;
  }

  /** Never fails, so that one problem cannot end the simulation. */
  private async attempt(task: string, work: () => Promise<unknown>): Promise<void> {
    try {
      await work();
      this.problems.worked(task);
    } catch (error) {
      const isUndefinedTable =
        error instanceof QueryFailedError &&
        (error.driverError as { code?: string }).code === UNDEFINED_TABLE;
      this.problems.failed(
        task,
        error,
        isUndefinedTable
          ? 'The database is older than this version. Run: npm run migration:run'
          : undefined,
      );
    }
  }
}
