import { setTimeout as sleep } from 'node:timers/promises';
import type { LiveMessage, OverRef, Prediction } from '@krikbuzz/shared';
import type { Identity } from '../auth/authenticator.service.js';
import type { ProblemLog } from '../common/problem-log.js';
import type { PredictionEvent } from '../predictions/prediction-event.entity.js';
import type { PredictionNews, PredictionsService } from '../predictions/predictions.service.js';
import { bucketOf } from '../scoring/prediction-points.js';
import type { ClientLink } from './client-link.js';

/** Where the channel reads what is committed. */
export type PredictionSource = Pick<PredictionsService, 'news'>;

const RETRY_DELAY_MS = 1_000;

/** One connected client, and how far it has come. */
export class PredictionFollower {
  constructor(
    readonly link: ClientLink,
    /** Every event up to this one has been sent, or was over before the client connected. */
    public cursor: number,
    private readonly identity: Identity | null,
  ) {}

  /** Null for a guest. An open connection does not outlive the login: after that, it is a guest's. */
  get userId(): string | null {
    return this.identity && this.identity.expiresAt > new Date() ? this.identity.user.id : null;
  }
}

/** The same object for every client, so that it is turned into text only once. */
interface Notice {
  event: PredictionEvent;
  message: Extract<LiveMessage, { type: 'prediction:locked' | 'prediction:scored' }> | null;
}

/**
 * Tells the connected clients of one match what happens to its predictions. The events are
 * rows that were written in the same transactions as the changes themselves, and they are
 * numbered in the order of the commits. Each client has a cursor, the last event it was
 * told about. So it hears of every change once, and never of one that was rolled back.
 */
export class PredictionChannel {
  private readonly followers = new Set<PredictionFollower>();
  private hasNews = false;
  private isReading = false;

  constructor(
    private readonly matchId: string,
    private readonly source: PredictionSource,
    private readonly problems: ProblemLog,
    private readonly retryDelayMs = RETRY_DELAY_MS,
  ) {}

  get isEmpty(): boolean {
    return this.followers.size === 0;
  }

  /** @param lastEvent read before the client was told that it is connected */
  add(link: ClientLink, lastEvent: number, identity: Identity | null): PredictionFollower {
    const follower = new PredictionFollower(link, lastEvent, identity);
    this.followers.add(follower);
    this.changed();
    return follower;
  }

  remove(follower: PredictionFollower): void {
    this.followers.delete(follower);
  }

  /** Something may have been committed. Safe to call too often. */
  changed(): void {
    this.hasNews = true;
    if (!this.isReading) void this.read();
  }

  /** Finds out whether an announcement was missed. */
  compare(lastEvent: number): void {
    if (lastEvent > this.oldestCursor()) this.changed();
  }

  /** Reads once for any number of calls that arrive in the meantime. */
  private async read(): Promise<void> {
    this.isReading = true;
    const task = `reading predictions of match ${this.matchId}`;
    while (this.hasNews && !this.isEmpty) {
      this.hasNews = false;
      try {
        await this.sendNews();
        this.problems.worked(task);
      } catch (error) {
        this.hasNews = true;
        this.problems.failed(task, error);
        await sleep(this.retryDelayMs);
      }
    }
    this.isReading = false;
  }

  private oldestCursor(): number {
    return Math.min(...[...this.followers].map(({ cursor }) => cursor));
  }

  private async sendNews(): Promise<void> {
    // Clients that join while this waits are not among them. They make the channel read again.
    const followers = [...this.followers];
    const userIds = new Set(followers.map(({ userId }) => userId).filter((id) => id !== null));
    const news = await this.source.news(this.matchId, this.oldestCursor(), [...userIds]);
    if (!news) return;

    const notices = news.events.map((event) => ({ event, message: this.toMessage(event) }));
    const { ranking } = news;
    const leaderboard = ranking && {
      type: 'leaderboard:updated' as const,
      matchId: this.matchId,
      leaderboard: { matchId: this.matchId, total: ranking.total, entries: ranking.entries },
      standing: null,
    };
    for (const follower of followers) {
      if (!this.followers.has(follower)) continue;
      const unknown = notices.filter(({ event }) => Number(event.id) > follower.cursor);
      this.sendNotices(follower, unknown, news);
      if (leaderboard && unknown.some(({ event }) => event.type === 'scored')) {
        const standing = ranking.standings.get(follower.userId ?? '');
        follower.link.send(standing ? { ...leaderboard, standing } : leaderboard);
      }
      follower.cursor = Math.max(follower.cursor, news.lastEvent);
    }
  }

  private sendNotices(
    { link, userId }: PredictionFollower,
    notices: readonly Notice[],
    { predictions }: PredictionNews,
  ): void {
    const own = userId === null ? [] : (predictions.get(userId) ?? []);
    for (const { event, message } of notices) {
      const prediction = own.find((each) => isAbout(event, each));
      if (message?.type === 'prediction:scored') {
        link.send(prediction ? { ...message, prediction } : message);
      } else if (message) {
        link.send(message);
      } else if (prediction && event.userId === userId) {
        link.send({ type: 'prediction:submitted', matchId: this.matchId, prediction });
      }
    }
  }

  /** @returns null for an event that only one user is told about */
  private toMessage(event: PredictionEvent): Notice['message'] {
    const { type, round, inningsNumber: innings, overNumber: over, actualRuns } = event;
    const about = { matchId: this.matchId, round, innings, over };
    if (type === 'submitted') return null;
    if (type === 'locked') return { type: 'prediction:locked', ...about };
    return {
      type: 'prediction:scored',
      ...about,
      status: type,
      actualRuns,
      actualBucket: actualRuns === null ? null : bucketOf(actualRuns),
      prediction: null,
    };
  }
}

const isAbout = (event: PredictionEvent, { round, innings, over }: OverRef & Prediction) =>
  event.round === round && event.inningsNumber === innings && event.overNumber === over;
