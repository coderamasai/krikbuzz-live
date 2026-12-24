import { setImmediate as nextTurn, setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import type { BallMessage, MatchMessage } from '@krikbuzz/shared';
import type { ProblemLog } from '../common/problem-log.js';
import type { MatchesService, MatchVersion } from '../matches/matches.service.js';
import type { ClientLink } from './client-link.js';
import { HistoryBlocks } from './history-blocks.js';
import type { Limiter } from '../common/limiter.js';

/** Where the channel reads what is committed. */
export type MatchSource = Pick<MatchesService, 'versions' | 'ballHistory' | 'detail'>;

/** Enough for a client that was away for some minutes to catch up without the database. */
const RECENT_BALLS = 200;
const RETRY_DELAY_MS = 1_000;

/** One connected client, and how far it has come. */
export class LiveClient {
  isClosed = false;
  /** The last match message that was sent. */
  match: MatchMessage | null = null;
  /**
   * The first read of the match that began after the client came. A match message from an
   * earlier read may not count a ball that was stored before the client came, and the client
   * would then take what that ball did, such as the end of an innings, for news that happened
   * while it was connected.
   */
  firstRead = 0;
  private wake: (() => void) | null = null;
  /** Told when the cursor moves, such as the commentary that waits for its ball. */
  private readonly watchers = new Set<() => void>();

  constructor(
    readonly link: ClientLink,
    /** Every ball up to this number has been sent, or was not asked for. */
    public cursor: number,
    readonly wantsMatch: boolean,
  ) {}

  sendBall(message: BallMessage): void {
    if (this.isClosed || message.seq <= this.cursor) return;
    this.link.send(message);
    this.advance(message.seq);
  }

  /** Moves the cursor forward, never back. */
  advance(sequence: number): void {
    if (sequence <= this.cursor) return;
    this.cursor = sequence;
    for (const watcher of this.watchers) watcher();
  }

  /** @returns a function that ends the watch */
  watch(watcher: () => void): () => void {
    this.watchers.add(watcher);
    return () => this.watchers.delete(watcher);
  }

  news(): Promise<void> {
    return new Promise((resolve) => {
      this.wake = resolve;
    });
  }

  notify(): void {
    this.wake?.();
    this.wake = null;
  }
}

/**
 * Brings the balls of one match to its connected clients.
 *
 * Replaying missed balls and following new ones is one and the same thing here. The
 * database holds every ball under a number without gaps, and each client has a
 * cursor: the last number it was sent. One loop for each client compares the cursor
 * with the newest ball and sends what lies between, from memory if it is recent and
 * from the database if it is not. A new ball never goes to a client directly; it only
 * makes the loop look again. So there is no moment at which a client changes from
 * replay to live, and nothing that could be lost, repeated or overtaken there.
 */
export class MatchChannel {
  private readonly clients = new Set<LiveClient>();
  /** Number of the newest stored ball. Null until the database has been asked. */
  private head: number | null = null;
  /** The balls up to `head`, without a gap. May be empty. */
  private recent: BallMessage[] = [];
  /** Everything older than that, read when somebody needs it. */
  private readonly history = new HistoryBlocks((after, upTo) => this.readHistory(after, upTo));
  /** What the match looked like at the last change, if a client wants to know. */
  private match: MatchMessage | null = null;
  /** How many reads have begun. */
  private reads = 0;
  /** The read that `match` was last read in. */
  private matchRead = 0;
  private hasNews = false;
  private isReading = false;

  constructor(
    private readonly matchId: string,
    private readonly source: MatchSource,
    /** Shared by all channels, so that replays leave database connections and time for others. */
    private readonly replays: Limiter,
    private readonly problems: ProblemLog,
    private readonly retryDelayMs = RETRY_DELAY_MS,
  ) {}

  get isEmpty(): boolean {
    return this.clients.size === 0;
  }

  /**
   * The order matters: the client is registered first, and the database is asked for
   * the newest ball after that. A ball that is committed before the question is part
   * of the answer, and one that is committed later is announced to a client that is
   * registered already.
   */
  add(link: ClientLink, since: number, wantsMatch: boolean): LiveClient {
    const client = new LiveClient(link, since, wantsMatch);
    // Not a read that is going on: it may have asked before the client came.
    client.firstRead = this.reads + 1;
    this.clients.add(client);
    void this.serve(client);
    this.changed();
    return client;
  }

  remove(client: LiveClient): void {
    client.isClosed = true;
    client.notify();
    this.clients.delete(client);
  }

  /** Something about the match has been committed. Safe to call too often. */
  changed(): void {
    this.hasNews = true;
    if (!this.isReading) void this.read();
  }

  /** Finds out whether an announcement was missed. */
  compare({ lastSequence, isRunning }: MatchVersion): void {
    const known = this.match?.match.simulation;
    if (lastSequence > (this.head ?? 0) || (known && known.running !== isRunning)) this.changed();
  }

  /** Reads once for any number of calls that arrive in the meantime. */
  private async read(): Promise<void> {
    this.isReading = true;
    const task = `reading match ${this.matchId}`;
    while (this.hasNews && !this.isEmpty) {
      this.hasNews = false;
      this.reads += 1;
      const read = this.reads;
      try {
        await this.readBalls();
        await this.readMatch(read);
        this.problems.worked(task);
      } catch (error) {
        this.hasNews = true;
        this.problems.failed(task, error);
        await sleep(this.retryDelayMs);
      }
    }
    this.isReading = false;
  }

  private async readBalls(): Promise<void> {
    const since = this.head ?? (await this.startOfRecent());
    const { lastSequence, pages } = await this.source.ballHistory(this.matchId, since);
    for await (const page of pages) {
      for (const ball of page) this.remember(this.toMessage(ball));
    }
    this.head = Math.max(since, lastSequence);
    this.notifyAll();
  }

  /**
   * After a restart of the server, everybody comes back at once and asks for the same few
   * balls. Having them in memory from the start answers all of them with one query.
   */
  private async startOfRecent(): Promise<number> {
    const [version] = await this.source.versions([this.matchId]);
    return Math.max(0, (version?.lastSequence ?? 0) - RECENT_BALLS);
  }

  private async readMatch(read: number): Promise<void> {
    if (![...this.clients].some(({ wantsMatch }) => wantsMatch)) {
      this.match = null;
      return;
    }
    const match = await this.source.detail(this.matchId);
    // Clients that join make the channel read again, which is no news for the others.
    if (!isDeepStrictEqual(match, this.match?.match)) {
      this.match = { type: 'match', matchId: this.matchId, match };
    }
    this.matchRead = read;
    // A ball was stored since the balls were read. The clients get it first.
    if (match.lastSequence > (this.head ?? 0)) this.hasNews = true;
    this.notifyAll();
  }

  private remember(message: BallMessage): void {
    const newest = this.recent.at(-1);
    if (newest && message.seq !== newest.seq + 1) this.recent = [];
    this.recent.push(message);
    if (this.recent.length > RECENT_BALLS) this.recent.shift();
  }

  private notifyAll(): void {
    for (const client of this.clients) client.notify();
  }

  /** The only place that sends anything to this client. Runs as long as it is connected. */
  private async serve(client: LiveClient): Promise<void> {
    const task = `replaying match ${this.matchId}`;
    while (!client.isClosed) {
      const recent = this.recentAfter(client.cursor);
      if (recent.length > 0) {
        for (const message of recent) client.sendBall(message);
      } else if (this.head !== null && client.cursor < this.head) {
        try {
          await this.replay(client, this.head);
          this.problems.worked(task);
        } catch (error) {
          // The cursor says how far it got, so the next attempt goes on from there.
          this.problems.failed(task, error);
          await sleep(this.retryDelayMs);
        }
      } else if (this.hasNewMatchFor(client)) {
        client.match = this.match;
        client.link.send(this.match!);
      } else {
        // Nothing can have happened since the checks above: they do not wait for anything.
        await client.news();
        continue;
      }
      await client.link.ready();
    }
  }

  /** Empty if the client has everything, or if it is too far behind. */
  private recentAfter(cursor: number): BallMessage[] {
    const oldest = this.recent[0];
    if (!oldest || cursor < oldest.seq - 1) return [];
    return this.recent.slice(cursor - oldest.seq + 1);
  }

  /**
   * A match message must not count a ball that the client has not been sent, and the first one
   * must count every ball that was stored before the client came.
   */
  private hasNewMatchFor({ wantsMatch, match, cursor, firstRead }: LiveClient): boolean {
    return (
      wantsMatch &&
      this.match !== null &&
      this.match !== match &&
      this.matchRead >= firstRead &&
      this.match.match.lastSequence <= cursor
    );
  }

  /** Sends the next block of stored balls after the cursor. */
  private replay(client: LiveClient, newest: number): Promise<void> {
    return this.replays.run(async () => {
      if (client.isClosed) return;
      const { balls, end } = await this.history.after(client.cursor, newest);
      for (const message of balls) client.sendBall(message);
      // Balls that were deleted from the history cannot be sent, and must not be waited for.
      if (!client.isClosed) client.advance(end);
      // Lets everything else have its turn between two blocks, new balls above all.
      await nextTurn();
    });
  }

  private async readHistory(after: number, upTo: number): Promise<BallMessage[]> {
    const messages: BallMessage[] = [];
    const { pages } = await this.source.ballHistory(this.matchId, after);
    for await (const page of pages) {
      for (const ball of page) if (ball.sequence <= upTo) messages.push(this.toMessage(ball));
      if ((page.at(-1)?.sequence ?? upTo) >= upTo) break;
    }
    return messages;
  }

  private toMessage(ball: BallMessage['ball']): BallMessage {
    return { type: 'ball', seq: ball.sequence, matchId: this.matchId, ball };
  }
}
