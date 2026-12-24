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
  COMMENTARY_MODEL,
  LanguageModel,
  LanguageModelUnavailableError,
  UnconfiguredLanguageModel,
} from '../ai/language-model.js';
import { ProblemLog } from '../common/problem-log.js';
import type { Env } from '../config/env.js';
import { MatchChanges } from '../matches/match-changes.service.js';
import { readBallFacts } from './ball-facts.js';
import { checkCommentaryLine } from './commentary-check.js';
import {
  CommentaryJobs,
  type ClaimedJob,
  type JobOutcome,
  type OverdueJob,
} from './commentary-jobs.js';
import { commentaryRequest, readCommentaryAnswer } from './commentary-prompt.js';

/** Most balls in one request. A backlog is caught up on in few requests, which saves quota. */
export const COMMENTARY_BATCH = 8;
/** Including the first. Each one asks the model again, so they are few. */
export const COMMENTARY_ATTEMPTS = 3;
/** A line about a ball this old is no longer live commentary. The ball is left without one. */
export const COMMENTARY_EXPIRY_SECONDS = 10 * 60;
/** Longer than any request may take. A job whose process died is due again after it. */
const LEASE_SECONDS = 120;
/** How often other processes' balls are looked for. This process's own wake the worker at once. */
const POLL_MS = 1_000;
const FIRST_RETRY_MS = 2_000;
const LONGEST_RETRY_MS = 60_000;
/**
 * A ball kept for the end of a pause must still be live a little after it ends: the worker
 * wakes up to a second late, and then claims.
 */
const CLAIM_MARGIN_MS = 10_000;
const TASK = 'writing AI commentary';

/**
 * Writes the AI commentary of every ball, after the ball has been committed and published.
 *
 * The scorer stores a job in the ball's own transaction, and nothing else: a ball never waits
 * for the AI, and a ball that is rolled back never has a job. This worker, one in each server
 * process, claims due jobs from PostgreSQL, asks the model outside of any transaction, checks
 * every line against the ball's data, and settles each job as ready or unavailable. Only then
 * is the line announced, so a live client can never see one that was not stored.
 */
@Injectable()
export class CommentaryWorker implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('Commentary');
  private readonly problems = new ProblemLog(this.logger);
  private readonly jobs: CommentaryJobs;
  private readonly isOff: boolean;
  private readonly minIntervalMs: number;
  /** When this process last asked the model. */
  private lastRequestAt = 0;
  private readonly stop = new AbortController();
  private loop: Promise<void> | null = null;
  private wake: (() => void) | null = null;
  private hasNews = false;
  private unsubscribe: (() => void) | undefined;
  /** For the logs: what went wrong with the provider last, so that it is said only once. */
  private lastFailure: string | null = null;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(COMMENTARY_MODEL) private readonly model: LanguageModel,
    private readonly changes: MatchChanges,
    config: ConfigService<Env, true>,
  ) {
    this.jobs = new CommentaryJobs(dataSource, LEASE_SECONDS);
    this.isOff =
      config.get('AI_COMMENTARY', { infer: true }) === 'off' ||
      model instanceof UnconfiguredLanguageModel;
    this.minIntervalMs = config.get('AI_COMMENTARY_MIN_INTERVAL_MS', { infer: true });
  }

  onApplicationBootstrap(): void {
    if (this.isOff) this.logger.warn('AI commentary is off: every ball is marked unavailable.');
    // A ball of this process: its job is due now.
    this.unsubscribe = this.changes.subscribe((_matchId, change) => {
      if (change === 'match') this.poke();
    });
    this.loop = this.run();
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.unsubscribe?.();
    this.stop.abort();
    this.poke();
    // A request that is cut short leaves its jobs claimed. They are due again after the lease.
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
    const pausedUntil = this.isOff ? 0 : this.model.pausedUntil();
    const pauseMs = Math.max(0, pausedUntil - Date.now());
    // Known only while the pause is for requests: then one request takes one batch.
    const requests = pauseMs > 0 ? this.model.requestsAtPauseEnd() : null;
    const gaveUp = await this.giveUp(
      this.jobs.overdue(COMMENTARY_ATTEMPTS, COMMENTARY_EXPIRY_SECONDS, {
        everything: this.isOff,
        waitSeconds: pauseMs > 0 ? (pauseMs + CLAIM_MARGIN_MS) / 1_000 : 0,
        keep: requests === null ? null : requests * COMMENTARY_BATCH,
      }),
    );
    if (this.isOff) return gaveUp;
    if (pausedUntil > Date.now()) {
      // The quota is used up. Jobs wait if the requests that it brings back can take them
      // while their balls are live. The others are given up on above, at once.
      await this.nap(Math.min(pausedUntil - Date.now(), POLL_MS * 5));
      return false;
    }
    // Balls that come in the meantime wait, and are then written together.
    const wait = this.lastRequestAt + this.minIntervalMs - Date.now();
    if (wait > 0) {
      const signal = this.stop.signal;
      await sleep(Math.min(wait, POLL_MS * 5), undefined, { ref: false, signal }).catch(() => {});
      return true;
    }
    const batch = await this.jobs.claim(
      COMMENTARY_BATCH,
      COMMENTARY_ATTEMPTS,
      COMMENTARY_EXPIRY_SECONDS,
    );
    if (batch.length === 0) return gaveUp;
    await this.write(batch);
    return true;
  }

  private async giveUp(found: Promise<OverdueJob[]>): Promise<boolean> {
    const jobs = await found;
    const finished = new Set<string>();
    for (const job of jobs) {
      const reason = this.isOff
        ? 'commentary is off'
        : job.attempts >= COMMENTARY_ATTEMPTS
          ? 'out of attempts'
          : job.isExpired
            ? 'expired'
            : job.isBeyondQuota
              ? 'quota used up: no request left for it'
              : 'quota used up';
      const outcome: JobOutcome = { status: 'unavailable', reason, provider: null, model: null };
      if ((await this.jobs.finish(job, outcome)) !== null) finished.add(job.matchId);
    }
    for (const matchId of finished) this.changes.announce(matchId, 'commentary');
    return jobs.length > 0;
  }

  /** One request for the whole batch, then one decision for each ball. */
  private async write(batch: ClaimedJob[]): Promise<void> {
    const { matchId } = batch[0]!;
    const contexts = await readBallFacts(
      this.dataSource.manager,
      matchId,
      batch.map((job) => job.ballSequence),
    );
    const facts = batch.flatMap((job) => contexts.get(job.ballSequence)?.facts ?? []);
    const { provider, model } = this.model;

    let answer: Map<number, string> | null = null;
    let failure: LanguageModelUnavailableError | null = null;
    if (facts.length > 0) {
      try {
        this.lastRequestAt = Date.now();
        const completion = await this.model.complete({
          ...commentaryRequest(facts),
          signal: this.stop.signal,
        });
        answer = readCommentaryAnswer(completion.text);
        this.recovered();
      } catch (error) {
        if (!(error instanceof LanguageModelUnavailableError)) throw error;
        failure = error;
        this.report(error.reason);
      }
    }
    if (this.stop.signal.aborted) return;

    let isAnnounced = false;
    for (const job of batch) {
      const context = contexts.get(job.ballSequence);
      const isLast = job.attempts >= COMMENTARY_ATTEMPTS;
      let outcome: JobOutcome | null = null;
      if (!context) {
        // The ball is gone, and its job with it: this only ends a claim that is left.
        outcome = { status: 'unavailable', reason: 'ball not found', provider: null, model: null };
      } else if (failure) {
        if (!failure.isTemporary || isLast) {
          outcome = { status: 'unavailable', reason: failure.reason, provider, model };
        } else {
          await this.jobs.retryLater(
            job,
            retryDelay(job.attempts, failure.retryAfterMs),
            failure.reason,
          );
        }
      } else {
        const line = answer?.get(job.ballSequence);
        const check =
          line === undefined
            ? { ok: false as const, reason: answer ? 'no line for the ball' : 'invalid answer' }
            : checkCommentaryLine(line, context);
        if (check.ok) {
          outcome = { status: 'ready', text: check.text, provider, model };
        } else if (isLast) {
          outcome = { status: 'unavailable', reason: `rejected: ${check.reason}`, provider, model };
        } else {
          await this.jobs.retryLater(job, FIRST_RETRY_MS, `rejected: ${check.reason}`);
        }
      }
      if (outcome && (await this.jobs.finish(job, outcome)) !== null) isAnnounced = true;
    }
    // Every settled line is committed by now, so the news is true.
    if (isAnnounced) this.changes.announce(matchId, 'commentary');
  }

  private report(reason: string): void {
    if (this.lastFailure === reason) return;
    this.lastFailure = reason;
    this.logger.warn(`The commentary model failed (${reason}). Its balls are tried again later.`);
  }

  private recovered(): void {
    if (this.lastFailure === null) return;
    this.lastFailure = null;
    this.logger.log('The commentary model answers again.');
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

/** Doubles with each attempt, and follows the provider when it says how long to wait. */
function retryDelay(attempts: number, retryAfterMs: number | null): number {
  const backoff = Math.min(LONGEST_RETRY_MS, FIRST_RETRY_MS * 2 ** Math.max(0, attempts - 1));
  return Math.max(backoff, Math.min(retryAfterMs ?? 0, COMMENTARY_EXPIRY_SECONDS * 1_000));
}
