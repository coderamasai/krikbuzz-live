import { setImmediate as nextTurn, setTimeout as sleep } from 'node:timers/promises';
import type { LiveMessage } from '@krikbuzz/shared';
import type { Limiter } from '../common/limiter.js';
import type { ProblemLog } from '../common/problem-log.js';
import type { ClientLink } from './client-link.js';

/** Where a channel reads what is committed. */
export interface NumberedSource<T> {
  /** The newest number of each match, 0 without any. */
  lastSequences(matchIds: readonly string[]): Promise<Map<string, number>>;
  /** What was numbered after `after`, in the order of the numbers. */
  itemsAfter(matchId: string, after: number, limit: number): Promise<T[]>;
}

/** What differs between the kinds of numbered events. */
export interface NumberedKind<T, E extends LiveMessage> {
  /** For the logs, such as `the chat`. */
  name: string;
  toEvent(matchId: string, item: T): E;
  numberOf(event: E): number;
}

/** Enough for clients that were away for a while to catch up without the database. */
const RECENT_EVENTS = 200;
/** Read from the database at a time. */
const PAGE_SIZE = 100;
const RETRY_DELAY_MS = 1_000;

/** One connected client, and how far it has come. */
export class NumberedFollower<E extends LiveMessage> {
  isClosed = false;
  private wake: (() => void) | null = null;
  /** A notification that came while nobody waited for one. The next wait ends at once. */
  private isNotified = false;

  constructor(
    readonly link: ClientLink,
    /** Every event up to this number has been sent, or was known to the client already. */
    public cursor: number,
    private readonly numberOf: (event: E) => number,
    /** Whether the client may have the event yet. Asked again whenever {@link notify} is called. */
    private readonly isDue: (event: E) => boolean = () => true,
  ) {}

  /** @returns false if the event has to wait, and nothing after it may be sent either */
  send(event: E): boolean {
    const number = this.numberOf(event);
    if (this.isClosed || number <= this.cursor) return true;
    if (!this.isDue(event)) return false;
    this.link.send(event);
    this.cursor = number;
    return true;
  }

  news(): Promise<void> {
    if (this.isNotified) {
      this.isNotified = false;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.wake = resolve;
    });
  }

  notify(): void {
    if (this.wake) {
      this.wake();
      this.wake = null;
    } else {
      this.isNotified = true;
    }
  }
}

/**
 * Brings events that are numbered without gaps, such as chat messages, to the clients of one
 * match that asked for them.
 *
 * It works like the channel for balls. An event becomes visible only after every event with a
 * lower number. Each client has a cursor, the last number it was sent, and one loop that sends
 * what lies between the cursor and the newest event, from memory if it is recent and from the
 * database if it is not. A new event never goes to a client directly; it only makes the loop
 * look again. So a client that reconnects with its last number catches up and goes on without
 * a gap and without an event twice, however the replay and new events meet.
 */
export class NumberedChannel<T, E extends LiveMessage> {
  private readonly followers = new Set<NumberedFollower<E>>();
  /** Number of the newest event that has been read. Null until the database has been asked. */
  private head: number | null = null;
  /** Every event after {@link recentFrom} up to {@link head}, oldest first. */
  private recent: E[] = [];
  private recentFrom = 0;
  private hasNews = false;
  private isReading = false;

  constructor(
    private readonly matchId: string,
    private readonly source: NumberedSource<T>,
    private readonly kind: NumberedKind<T, E>,
    /** Shared with the balls, so that replays leave database connections and time for others. */
    private readonly replays: Limiter,
    private readonly problems: ProblemLog,
    private readonly retryDelayMs = RETRY_DELAY_MS,
  ) {}

  get isEmpty(): boolean {
    return this.followers.size === 0;
  }

  /** Starts serving a follower whose cursor is at most the newest number. */
  protected follow<F extends NumberedFollower<E>>(follower: F): F {
    this.followers.add(follower);
    void this.serve(follower);
    this.changed();
    return follower;
  }

  remove(follower: NumberedFollower<E>): void {
    follower.isClosed = true;
    follower.notify();
    this.followers.delete(follower);
  }

  /** An event may have been committed. Safe to call too often. */
  changed(): void {
    this.hasNews = true;
    if (!this.isReading) void this.read();
  }

  /** Finds out whether an announcement was missed. */
  compare(lastSequence: number): void {
    if (lastSequence > (this.head ?? 0)) this.changed();
  }

  /** Reads once for any number of calls that arrive in the meantime. */
  private async read(): Promise<void> {
    this.isReading = true;
    const task = `reading ${this.kind.name} of match ${this.matchId}`;
    while (this.hasNews && !this.isEmpty) {
      this.hasNews = false;
      try {
        await this.readNewEvents();
        this.problems.worked(task);
      } catch (error) {
        this.hasNews = true;
        this.problems.failed(task, error);
        await sleep(this.retryDelayMs);
      }
    }
    this.isReading = false;
  }

  private async readNewEvents(): Promise<void> {
    // Asked first: every event up to this number is visible to the reads below.
    const last = (await this.source.lastSequences([this.matchId])).get(this.matchId) ?? 0;
    if (this.head === null) {
      // After a restart everybody comes back at once, for the same few events.
      this.head = Math.max(0, last - RECENT_EVENTS);
      this.recentFrom = this.head;
    }
    for (;;) {
      const page = await this.source.itemsAfter(this.matchId, this.head, PAGE_SIZE);
      for (const item of page) this.remember(this.kind.toEvent(this.matchId, item));
      if (page.length < PAGE_SIZE) break;
    }
    // Numbers of events that were deleted, such as with their sender's account, are never seen.
    this.head = Math.max(this.head, last);
    this.notifyAll();
  }

  private remember(event: E): void {
    this.recent.push(event);
    this.head = this.kind.numberOf(event);
    if (this.recent.length > RECENT_EVENTS) {
      this.recentFrom = this.kind.numberOf(this.recent.shift()!);
    }
  }

  private notifyAll(): void {
    for (const follower of this.followers) follower.notify();
  }

  /** The only place that sends anything to this client. Runs as long as it is connected. */
  private async serve(follower: NumberedFollower<E>): Promise<void> {
    const task = `replaying ${this.kind.name} of match ${this.matchId}`;
    while (!follower.isClosed) {
      let isHeldBack = false;
      const recent = this.recentAfter(follower.cursor);
      if (recent.length > 0) {
        isHeldBack = !sendInOrder(follower, recent);
      } else if (this.head !== null && follower.cursor < this.head) {
        try {
          isHeldBack = await this.replay(follower);
          this.problems.worked(task);
        } catch (error) {
          // The cursor says how far it got, so the next attempt goes on from there.
          this.problems.failed(task, error);
          await sleep(this.retryDelayMs);
        }
      } else {
        // Nothing can have happened since the checks above: they do not wait for anything.
        await follower.news();
        continue;
      }
      // An event that is not due yet waits for the notification that may make it due.
      if (isHeldBack) await follower.news();
      else await follower.link.ready();
    }
  }

  /** Empty if the client has everything, or if it is too far behind for the memory. */
  private recentAfter(cursor: number): E[] {
    if (cursor < this.recentFrom) return [];
    return this.recent.filter((event) => this.kind.numberOf(event) > cursor);
  }

  /**
   * Sends the next page of stored events after the cursor.
   * @returns whether an event had to wait
   */
  private replay(follower: NumberedFollower<E>): Promise<boolean> {
    return this.replays.run(async () => {
      if (follower.isClosed) return false;
      const page = await this.source.itemsAfter(this.matchId, follower.cursor, PAGE_SIZE);
      const isComplete = sendInOrder(
        follower,
        page.map((item) => this.kind.toEvent(this.matchId, item)),
      );
      // Deleted events cannot be sent, and must not be waited for.
      if (page.length === 0) follower.cursor = Math.max(follower.cursor, this.head ?? 0);
      // Lets everything else have its turn between two pages, new balls above all.
      await nextTurn();
      return !isComplete;
    });
  }
}

/** Stops at the first event that has to wait, because the order must not change. */
function sendInOrder<E extends LiveMessage>(follower: NumberedFollower<E>, events: E[]): boolean {
  for (const event of events) if (!follower.send(event)) return false;
  return true;
}
