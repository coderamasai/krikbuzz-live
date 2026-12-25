import { setTimeout as sleep } from 'node:timers/promises';
import {
  Injectable,
  Logger,
  type BeforeApplicationShutdown,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Limiter } from '../common/limiter.js';
import { ProblemLog } from '../common/problem-log.js';
import { MatchChanges } from '../matches/match-changes.service.js';
import { PushSender, type PushOutcome } from './push-sender.js';
import { MAX_DELIVERY_ATTEMPTS, retryDelaySeconds } from './retry-schedule.js';
import { wicketAlertMessage, type WicketFacts } from './wicket-alert-message.js';
import {
  databaseHint,
  WicketAlertJobs,
  wicketNotificationId,
  type ClaimedDelivery,
} from './wicket-alerts.js';

/** A wicket from longer ago than this is no longer news, and its alert is given up. */
export const WICKET_ALERT_WINDOW_SECONDS = 60 * 60;
/** One attempt never takes longer than this, whatever the push service does. */
const SEND_DEADLINE_MS = 20_000;
/**
 * How long an attempt belongs to its process. Well over the deadline, so that it only ends when
 * the process has died or hangs; then another one, or this one restarted, tries again.
 */
export const DELIVERY_LEASE_SECONDS = 60;
/** Requests to push services at the same time, for one process. */
const CONCURRENT_SENDS = 8;
/** Alerts handed out at a time. A wicket falls at most once a ball, so few are ever waiting. */
const BATCH = 5;
/** How often waiting work is looked for. This process's own balls and results wake it. */
const POLL_MS = 2_000;
/** How often lapsed leases, old alerts and old deliveries are looked for. */
const HOUSEKEEPING_MS = 5_000;
/** Finished deliveries are kept this long, to see what happened to a wicket. */
const KEEP_FINISHED_SECONDS = 24 * 60 * 60;
/** Attempts to store what became of a message. */
const SETTLE_ATTEMPTS = 3;
const TASK = 'sending wicket alerts';
const SETTLE_TASK = 'storing what became of a wicket alert';

/** The push service's name for the logs: never the address, whose path is a secret. */
const hostOf = (endpoint: string): string =>
  URL.canParse(endpoint) ? new URL(endpoint).hostname : 'unknown';

/**
 * Sends the push notification of every wicket to the browsers that follow its match, after the
 * ball has been committed and broadcast.
 *
 * It works like the commentary and summary workers: MatchScorer stores the alert in the
 * ball's transaction and nothing else, so scoring and the live broadcast never wait for a push
 * service. This worker, one in each server process, hands each alert out to the browsers of its
 * match, one stored delivery for each, and sends those that are due.
 *
 * A delivery is open until its push service has taken the message, whatever happens to this
 * process: a failure is tried again later, and what a crash cut short is taken up again when its
 * lease ends. So a message may be sent twice, if the crash came between the push service's
 * answer and storing it; both copies then have the same ID, and the second replaces the first.
 */
@Injectable()
export class WicketAlertWorker implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('WicketAlerts');
  private readonly problems = new ProblemLog(this.logger);
  private readonly jobs: WicketAlertJobs;
  /** One result is stored at a time, so that sending never uses up the database connections. */
  private readonly settling = new Limiter(1);
  private readonly inFlight = new Set<Promise<void>>();
  private readonly stop = new AbortController();
  private loop: Promise<void> | null = null;
  private wake: (() => void) | null = null;
  private hasNews = false;
  private housekeepingDue = 0;
  private unsubscribe: (() => void) | undefined;

  constructor(
    @InjectDataSource() dataSource: DataSource,
    private readonly sender: PushSender,
    private readonly changes: MatchChanges,
  ) {
    this.jobs = new WicketAlertJobs(dataSource);
  }

  private get isOff(): boolean {
    return this.sender.publicKey === null;
  }

  onApplicationBootstrap(): void {
    if (this.isOff) {
      this.logger.warn(
        'Push notifications are off: set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT to send wicket alerts.',
      );
    }
    // A ball of this process may have taken a wicket: its alert is due now.
    this.unsubscribe = this.changes.subscribe((_matchId, change) => {
      if (change === 'match') this.poke();
    });
    this.loop = this.run();
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.unsubscribe?.();
    this.stop.abort();
    this.poke();
    await this.loop;
    // Nothing new is taken. What is under way is finished and stored, within its deadline, so
    // that an ordinary restart sends nothing twice.
    await Promise.all(this.inFlight);
  }

  /** Something may be due. Safe to call too often. */
  poke(): void {
    this.hasNews = true;
    this.wake?.();
  }

  private async run(): Promise<void> {
    while (!this.stop.signal.aborted) {
      let hasMore = false;
      try {
        hasMore = await this.step();
        this.problems.worked(TASK);
      } catch (error) {
        if (this.stop.signal.aborted) break;
        this.problems.failed(TASK, error, databaseHint(error));
      }
      if (!hasMore) await this.nap(POLL_MS);
    }
  }

  /** @returns whether there may be more to do right away */
  private async step(): Promise<boolean> {
    if (Date.now() >= this.housekeepingDue) {
      await this.keepHouse();
      this.housekeepingDue = Date.now() + HOUSEKEEPING_MS;
    }
    if (this.isOff) {
      await this.jobs.skipAll();
      return false;
    }
    const hasMore = await this.handOut();
    await this.sendDue();
    if (this.inFlight.size === 0) await this.closeFinished();
    return hasMore;
  }

  /** What crashed processes and the passing of time have left behind. */
  private async keepHouse(): Promise<void> {
    const recovered = await this.jobs.recover(MAX_DELIVERY_ATTEMPTS);
    if (recovered > 0) {
      this.logger.warn(`Took up ${recovered} wicket alert deliveries that were cut short.`);
    }
    await this.jobs.expire(WICKET_ALERT_WINDOW_SECONDS);
    await this.closeFinished();
    await this.jobs.prune(KEEP_FINISHED_SECONDS);
  }

  /** @returns whether more alerts may be waiting */
  private async handOut(): Promise<boolean> {
    const alerts = await this.jobs.waiting(BATCH, WICKET_ALERT_WINDOW_SECONDS);
    for (const alert of alerts) {
      if (this.stop.signal.aborted) return false;
      // An error of the database ends the step here, and the alert is still pending.
      const facts = await this.jobs.facts(alert);
      const message = facts && this.compose(facts);
      if (message) await this.jobs.handOut(alert, message);
      else await this.jobs.giveUp(alert);
    }
    return alerts.length === BATCH;
  }

  /** Null if the facts make no valid message: that would not change on another attempt. */
  private compose(facts: WicketFacts): string | null {
    try {
      return JSON.stringify(wicketAlertMessage(facts));
    } catch (error) {
      this.logger.error(
        `No alert could be written for ball ${facts.sequence} of ${facts.matchId}`,
        error instanceof Error ? error.stack : undefined,
      );
      return null;
    }
  }

  /** Starts as many due deliveries as there are free places, and does not wait for them. */
  private async sendDue(): Promise<void> {
    const free = CONCURRENT_SENDS - this.inFlight.size;
    if (free <= 0 || this.stop.signal.aborted) return;
    for (const delivery of await this.jobs.claim(free, DELIVERY_LEASE_SECONDS)) {
      const attempt = this.deliver(delivery).finally(() => {
        this.inFlight.delete(attempt);
        // Its place is free.
        this.poke();
      });
      this.inFlight.add(attempt);
    }
  }

  /** One attempt for one browser. Never throws. */
  private async deliver(delivery: ClaimedDelivery): Promise<void> {
    const outcome = await this.attempt(delivery);
    this.report(delivery, outcome);
    try {
      await this.settle(() => this.store(delivery, outcome));
      this.problems.worked(SETTLE_TASK);
    } catch (error) {
      // It stays `sending`, and is taken up again when its lease ends.
      this.problems.failed(SETTLE_TASK, error, databaseHint(error));
    }
  }

  /** A sender should never throw or hang; if one does anyway, that is one failed attempt. */
  private async attempt(delivery: ClaimedDelivery): Promise<PushOutcome> {
    const timer = new AbortController();
    const deadline = sleep<PushOutcome>(
      SEND_DEADLINE_MS,
      { status: 'failed', reason: 'timed out' },
      { signal: timer.signal },
    );
    // Aborted below once the attempt is over, which is no error.
    deadline.catch(() => undefined);
    try {
      return await Promise.race([
        this.sender.send(delivery.target, delivery.message, wicketNotificationId(delivery)),
        deadline,
      ]);
    } catch {
      return { status: 'failed', reason: 'sender error' };
    } finally {
      timer.abort();
    }
  }

  private store(delivery: ClaimedDelivery, outcome: PushOutcome): Promise<void> {
    switch (outcome.status) {
      case 'delivered':
        return this.jobs.delivered(delivery);
      case 'gone':
        return this.jobs.removeSubscription(delivery);
      case 'refused':
        return this.jobs.fail(delivery, outcome.reason);
      case 'failed':
        return delivery.attempt >= MAX_DELIVERY_ATTEMPTS
          ? this.jobs.fail(delivery, outcome.reason)
          : this.jobs.retry(
              delivery,
              retryDelaySeconds(delivery.attempt, outcome.retryAfterSeconds),
              outcome.reason,
            );
    }
  }

  /** A result that is not stored may mean a second copy, so a short hiccup is sat out. */
  private async settle(store: () => Promise<void>): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.settling.run(store);
      } catch (error) {
        if (attempt >= SETTLE_ATTEMPTS) throw error;
        await sleep(attempt * 500);
      }
    }
  }

  private async closeFinished(): Promise<void> {
    for (const alert of await this.jobs.close()) {
      if (alert.failed === 0) continue;
      this.logger.warn(
        `The wicket alert of ball ${alert.sequence} of ${alert.matchId} reached ${alert.delivered} browsers, and ${alert.failed} not at all.`,
      );
    }
  }

  /** A push service's kind of failure, once, and when it stops. Never an address or a key. */
  private report(delivery: ClaimedDelivery, outcome: PushOutcome): void {
    const hostname = hostOf(delivery.target.endpoint);
    const task = `wicket alerts to ${hostname}`;
    if (outcome.status === 'delivered') this.problems.worked(task);
    else if (outcome.status !== 'gone') {
      const what = outcome.status === 'refused' ? 'refused' : 'did not take';
      this.problems.failed(
        task,
        outcome.reason,
        `The push service ${hostname} ${what} a wicket alert (${outcome.reason}).`,
      );
    }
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
