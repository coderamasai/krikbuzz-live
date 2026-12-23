import { setTimeout as sleep } from 'node:timers/promises';
import {
  Inject,
  Injectable,
  Logger,
  type BeforeApplicationShutdown,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  LanguageModel,
  LanguageModelUnavailableError,
  SUMMARY_MODEL,
  UnconfiguredLanguageModel,
} from '../ai/language-model.js';
import { ProblemLog } from '../common/problem-log.js';
import type { Env } from '../config/env.js';
import { MatchChanges } from '../matches/match-changes.service.js';
import { InningsSummaryContextService } from './innings-summary-context.service.js';
import {
  InningsSummaryJobs,
  type ClaimedSummaryJob,
  type SummaryOutcome,
} from './innings-summary-jobs.js';
import { InningsSummaryService } from './innings-summary.service.js';

/** Including the first. Each one is a request, so they are few: one summary is one request. */
export const SUMMARY_ATTEMPTS = 3;
/**
 * A summary that could not be written in this time is given up on, and the innings is left
 * without one. Long enough to wait out a short outage, or the quota of a few requests.
 */
export const SUMMARY_EXPIRY_SECONDS = 60 * 60;
/** Longer than any request may take. A job whose process died is due again after it. */
const LEASE_SECONDS = 120;
/** How often other processes' innings are looked for. This process's own wake it at once. */
const POLL_MS = 2_000;
/** After an answer that failed the check. */
export const SUMMARY_RETRY_MS = 5_000;
const LONGEST_RETRY_MS = 5 * 60_000;
const TASK = 'writing AI innings summaries';

/** Doubles with each attempt, and follows the provider when it says how long to wait. */
export function summaryRetryDelay(attempts: number, retryAfterMs: number | null): number {
  const backoff = Math.min(LONGEST_RETRY_MS, SUMMARY_RETRY_MS * 2 ** Math.max(0, attempts - 1));
  return Math.max(backoff, Math.min(retryAfterMs ?? 0, SUMMARY_EXPIRY_SECONDS * 1_000));
}

/**
 * Writes the AI summary of every innings that ends, after the ball that ended it has been
 * committed and published.
 *
 * It works like the CommentaryWorker. The scorer stores a job in the transaction of the last
 * ball, and nothing else: scoring never waits for the AI. This worker, one in each server
 * process, claims a due job from PostgreSQL, reads the innings' facts, asks the model outside
 * of any transaction, checks the answer, and settles the job as ready or unavailable. Only
 * then is the summary announced, so a live client can never see one that was not stored.
 */
@Injectable()
export class InningsSummaryWorker implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('InningsSummaries');
  private readonly problems = new ProblemLog(this.logger);
  private readonly jobs: InningsSummaryJobs;
  private readonly isOff: boolean;
  private readonly stop = new AbortController();
  private loop: Promise<void> | null = null;
  private wake: (() => void) | null = null;
  private hasNews = false;
  private unsubscribe: (() => void) | undefined;
  /** For the logs: what went wrong with the provider last, so that it is said only once. */
  private lastFailure: string | null = null;

  constructor(
    @InjectDataSource() dataSource: DataSource,
    @Inject(SUMMARY_MODEL) model: LanguageModel,
    private readonly summaries: InningsSummaryService,
    private readonly contexts: InningsSummaryContextService,
    private readonly changes: MatchChanges,
    config: ConfigService<Env, true>,
  ) {
    this.jobs = new InningsSummaryJobs(dataSource, LEASE_SECONDS);
    this.isOff =
      config.get('AI_SUMMARIES', { infer: true }) === 'off' ||
      model instanceof UnconfiguredLanguageModel;
  }

  onApplicationBootstrap(): void {
    if (this.isOff) this.logger.warn('AI innings summaries are off: every one is unavailable.');
    // A ball of this process may have ended an innings: its job is due now.
    this.unsubscribe = this.changes.subscribe((_matchId, change) => {
      if (change === 'match') this.poke();
    });
    this.loop = this.run();
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.unsubscribe?.();
    this.stop.abort();
    this.poke();
    // A request that is cut short leaves its job claimed. It is due again after the lease.
    await this.loop;
  }

  /** Something may be due. Safe to call too often. */
  poke(): void {
    this.hasNews = true;
    this.wake?.();
  }

  private async run(): Promise<void> {
    while (!this.stop.signal.aborted) {
      let didWork = false;
      try {
        didWork = await this.step();
        this.problems.worked(TASK);
      } catch (error) {
        if (this.stop.signal.aborted) break;
        this.problems.failed(TASK, error);
      }
      if (!didWork) await this.nap(POLL_MS);
    }
  }

  /** @returns whether there may be more to do right away */
  private async step(): Promise<boolean> {
    const gaveUp = await this.giveUp(
      await this.jobs.overdue(SUMMARY_ATTEMPTS, SUMMARY_EXPIRY_SECONDS, this.isOff),
    );
    if (this.isOff) return gaveUp;
    const pausedUntil = this.summaries.pausedUntil();
    if (pausedUntil > Date.now()) {
      // The quota is used up, or what is left of it is kept for others. Jobs wait meanwhile.
      await this.nap(Math.min(pausedUntil - Date.now(), POLL_MS * 5));
      return false;
    }
    const job = await this.jobs.claim(SUMMARY_ATTEMPTS, SUMMARY_EXPIRY_SECONDS);
    if (!job) return gaveUp;
    await this.write(job);
    return true;
  }

  private async giveUp(jobs: ClaimedSummaryJob[]): Promise<boolean> {
    for (const job of jobs) {
      const reason = this.isOff
        ? 'summaries are off'
        : job.attempts >= SUMMARY_ATTEMPTS
          ? 'out of attempts'
          : 'expired';
      const outcome: SummaryOutcome = {
        status: 'unavailable',
        reason,
        provider: null,
        model: null,
      };
      if ((await this.jobs.finish(job, outcome)) !== null) {
        this.changes.announce(job.matchId, 'summary');
      }
    }
    return jobs.length > 0;
  }

  /** One request for the innings, then one decision. */
  private async write(job: ClaimedSummaryJob): Promise<void> {
    const context = await this.contexts.build(job.matchId, job.inningsId);
    const provider = this.summaries.provider;
    const model = this.summaries.modelName;
    const isLast = job.attempts >= SUMMARY_ATTEMPTS;
    let outcome: SummaryOutcome | null = null;
    if (!context) {
      // The innings is gone, or has not ended: either way there is nothing true to summarise.
      outcome = { status: 'unavailable', reason: 'innings not ended', provider: null, model: null };
    } else {
      try {
        const check = await this.summaries.write(context, this.stop.signal);
        this.recovered();
        if (check.ok) {
          outcome = { status: 'ready', highlights: check.highlights, provider, model };
        } else if (isLast) {
          outcome = { status: 'unavailable', reason: `rejected: ${check.reason}`, provider, model };
        } else {
          await this.jobs.retryLater(job, SUMMARY_RETRY_MS, `rejected: ${check.reason}`);
        }
      } catch (error) {
        if (!(error instanceof LanguageModelUnavailableError)) throw error;
        if (this.stop.signal.aborted) return;
        this.report(error.reason);
        if (!error.isTemporary || isLast) {
          outcome = { status: 'unavailable', reason: error.reason, provider, model };
        } else {
          const delay = summaryRetryDelay(job.attempts, error.retryAfterMs);
          await this.jobs.retryLater(job, delay, error.reason);
        }
      }
    }
    // Committed by now, so the news is true.
    if (outcome && (await this.jobs.finish(job, outcome)) !== null) {
      this.changes.announce(job.matchId, 'summary');
    }
  }

  private report(reason: string): void {
    if (this.lastFailure === reason) return;
    this.lastFailure = reason;
    this.logger.warn(`The summary model failed (${reason}). Its innings are tried again later.`);
  }

  private recovered(): void {
    if (this.lastFailure === null) return;
    this.lastFailure = null;
    this.logger.log('The summary model answers again.');
  }

  /** Waits until poked, stopped, or the time is up. */
  private async nap(ms: number): Promise<void> {
    if (this.hasNews || this.stop.signal.aborted) {
      this.hasNews = false;
      return;
    }
    const woken = new Promise<void>((resolve) => {
      this.wake = resolve;
    });
    await Promise.race([woken, sleep(ms, undefined, { ref: false })]);
    this.wake = null;
    this.hasNews = false;
  }
}
