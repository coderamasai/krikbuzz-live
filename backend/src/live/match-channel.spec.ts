import { setImmediate as nextTurn, setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import type { LiveMessage, MatchBall, MatchDetail } from '@krikbuzz/shared';
import { Limiter } from '../common/limiter.js';
import { ProblemLog } from '../common/problem-log.js';
import type { ClientLink } from './client-link.js';
import { MatchChannel, type MatchSource } from './match-channel.js';

const PAGE_SIZE = 50;

/** Holds committed balls, like the database does. Tests decide what happens while it is read. */
class FakeSource implements MatchSource {
  last = 0;
  oldest = 1;
  isRunning = true;
  pagesRead = 0;
  /** Called while a query is on its way there, and again while its result is on its way back. */
  meanwhile: (query: 'versions' | 'history' | 'page' | 'detail') => Promise<void> | void = () =>
    undefined;

  private async query<T>(name: Parameters<FakeSource['meanwhile']>[0], read: () => T): Promise<T> {
    await this.meanwhile(name);
    const result = read();
    await this.meanwhile(name);
    return result;
  }

  versions() {
    return this.query('versions', () => [
      { matchId: 'demo', lastSequence: this.last, isRunning: this.isRunning },
    ]);
  }

  async ballHistory(_matchId: string, since: number) {
    const lastSequence = await this.query('history', () => this.last);
    const readPage = (after: number) =>
      this.query('page', () => {
        this.pagesRead += 1;
        const first = Math.max(after + 1, this.oldest);
        const size = Math.max(0, Math.min(PAGE_SIZE, lastSequence - first + 1));
        return Array.from(
          { length: size },
          (_, index) => ({ sequence: first + index }) as MatchBall,
        );
      });
    async function* pages() {
      let page = await readPage(since);
      while (page.length > 0) {
        yield page;
        page = await readPage(page.at(-1)!.sequence);
      }
    }
    return { lastSequence, pages: pages() };
  }

  detail() {
    return this.query(
      'detail',
      () => ({ lastSequence: this.last, simulation: { running: this.isRunning } }) as MatchDetail,
    );
  }
}

/** A client that remembers what it got. */
class FakeLink implements ClientLink {
  readonly received: LiveMessage[] = [];
  /** Replaced by tests to act as a client that does not read. */
  ready = (): Promise<void> => Promise.resolve();

  send(message: LiveMessage): void {
    this.received.push(message);
  }

  get balls(): number[] {
    return this.received.flatMap((message) => (message.type === 'ball' ? [message.seq] : []));
  }

  /** Each message as a word: the number of a ball, or `match@` and the newest ball it counts. */
  get story(): string[] {
    return this.received.map((message) => {
      if (message.type === 'ball') return String(message.seq);
      return message.type === 'match' ? `match@${message.match.lastSequence}` : message.type;
    });
  }
}

const range = (first: number, last: number): number[] =>
  Array.from({ length: last - first + 1 }, (_, index) => first + index);

/** Lets everything happen that does not wait for something else. */
const settle = async () => {
  for (let turn = 0; turn < 60; turn += 1) await nextTurn();
};

const until = async (condition: () => boolean) => {
  for (let turn = 0; turn < 5_000; turn += 1) {
    if (condition()) return;
    await nextTurn();
  }
  throw new Error('Waited in vain');
};

describe('MatchChannel', () => {
  let source: FakeSource;
  let channel: MatchChannel;
  /** Ends the loops of all clients, also of those that a failed test leaves behind. */
  let leave: (() => void)[] = [];
  let logger: Logger;
  let logError: jest.SpiedFunction<Logger['error']>;
  let log: jest.SpiedFunction<Logger['log']>;

  const bowl = () => {
    source.last += 1;
    channel.changed();
  };
  const add = (link: FakeLink, since: number, wantsMatch = false) => {
    const joined = channel;
    const client = joined.add(link, since, wantsMatch);
    leave.push(() => joined.remove(client));
    return client;
  };
  const join = (since: number, wantsMatch = false) => {
    const link = new FakeLink();
    return { link, client: add(link, since, wantsMatch) };
  };

  beforeEach(() => {
    source = new FakeSource();
    logger = new Logger('Test');
    logError = jest.spyOn(logger, 'error').mockImplementation(() => undefined);
    log = jest.spyOn(logger, 'log').mockImplementation(() => undefined);
    channel = new MatchChannel('demo', source, new Limiter(2), new ProblemLog(logger), 1);
  });

  afterEach(() => {
    for (const each of leave) each();
    leave = [];
  });

  it('sends the missed balls in order, and then each new one', async () => {
    source.last = 30;
    const { link } = join(25);
    await settle();
    expect(link.balls).toEqual([26, 27, 28, 29, 30]);

    bowl();
    await settle();
    bowl();
    await settle();
    expect(link.balls).toEqual(range(26, 32));
    expect(link.received[0]).toEqual({
      type: 'ball',
      seq: 26,
      matchId: 'demo',
      ball: { sequence: 26 },
    });
  });

  it('replays a history that is far longer than what is kept in memory', async () => {
    source.last = 1_003;
    const { link } = join(0);
    await until(() => link.balls.length >= 1_003);
    expect(link.balls).toEqual(range(1, 1_003));
  });

  it.each(['versions', 'history', 'page'] as const)(
    'neither loses nor repeats a ball that is stored during the query for %s',
    async (moment) => {
      source.last = 300;
      source.meanwhile = (query) => {
        if (query === moment && source.last < 310) bowl();
      };
      const { link } = join(3);
      await until(() => link.balls.at(-1) === source.last);
      await settle();
      expect(source.last).toBeGreaterThan(300);
      expect(link.balls).toEqual(range(4, source.last));
    },
  );

  it('reads a long history once for everybody who needs it', async () => {
    source.last = 1_300;
    // The balls that are kept in memory are read first.
    const early = join(1_300);
    await settle();
    source.pagesRead = 0;
    const links = range(1, 30).map((client) => join(client).link);
    await until(() => links.every(({ balls }) => balls.at(-1) === 1_300));

    links.forEach((link, index) => expect(link.balls).toEqual(range(index + 2, 1_300)));
    // The whole history once, and a few looks for newer balls. Not once for every client.
    expect(source.pagesRead).toBeLessThan(2 * (1_300 / PAGE_SIZE));
    expect(early.link.balls).toEqual([]);
  });

  it('does not take the end of the history for its end for ever', async () => {
    source.last = 900;
    const { link: early } = join(600);
    await until(() => early.balls.at(-1) === 900);
    // Enough new balls to push the ones after 900 out of the memory for recent balls.
    source.last = 1_150;
    channel.changed();
    await until(() => early.balls.at(-1) === 1_150);

    const { link: late } = join(600);
    await until(() => late.balls.at(-1) === 1_150);
    expect(late.balls).toEqual(range(601, 1_150));
    expect(early.balls).toEqual(range(601, 1_150));
  });

  it('finishes the replay before anything newer', async () => {
    source.last = 900;
    let openGate = () => undefined as void;
    const gate = new Promise<void>((resolve) => (openGate = resolve));
    const { link: early } = join(900);
    await settle();
    // Only the replay of the late client has to read this far back.
    const { link: late } = join(0);
    late.ready = () => (late.balls.length >= 500 ? gate : Promise.resolve());
    await settle();
    bowl();
    bowl();
    await settle();

    expect(early.balls).toEqual([901, 902]);
    expect(late.balls).toEqual(range(1, 500));
    openGate();
    await until(() => late.balls.length >= 902);
    expect(late.balls).toEqual(range(1, 902));
  });

  it('does not queue messages for a client that does not read', async () => {
    const { link: stuck } = join(0);
    const { link: healthy } = join(0);
    let resume = () => undefined as void;
    stuck.ready = () => new Promise((resolve) => (resume = resolve));

    for (let ball = 0; ball < 50; ball += 1) {
      bowl();
      await settle();
    }
    expect(healthy.balls).toEqual(range(1, 50));
    expect(stuck.balls).toEqual([1]);

    stuck.ready = () => Promise.resolve();
    resume();
    await settle();
    expect(stuck.balls).toEqual(range(1, 50));
  });

  it('stops reading when the client leaves during the replay', async () => {
    source.last = 1_000;
    const { link, client } = join(0);
    await until(() => link.balls.length >= 20);
    channel.remove(client);
    const { length } = link.balls;
    await settle();
    source.pagesRead = 0;
    bowl();
    await settle();

    expect(link.balls).toHaveLength(length);
    expect(source.pagesRead).toBe(0);
    expect(channel.isEmpty).toBe(true);
  });

  it('goes on where it was after a database error, and logs it once', async () => {
    source.last = 1_500;
    let failures = 0;
    source.meanwhile = () => {
      if (link.balls.length >= 500 && failures < 6) {
        failures += 1;
        throw new Error('connection lost');
      }
    };
    const link = new FakeLink();
    add(link, 0);
    // Each failure is followed by a short pause.
    for (let wait = 0; wait < 100 && link.balls.length < 1_500; wait += 1) await sleep(5);

    expect(failures).toBe(6);
    expect(link.balls).toEqual(range(1, 1_500));
    // Once for the replay, and possibly once for reading the match.
    expect(logError.mock.calls.length).toBeLessThanOrEqual(2);
    expect(log).toHaveBeenCalledWith('Works again (replaying match demo)');
  });

  it('finds a ball whose announcement was lost', async () => {
    const { link } = join(0);
    await settle();
    source.last = 3;
    await settle();
    expect(link.balls).toEqual([]);

    for (const version of await source.versions()) channel.compare(version);
    await settle();
    expect(link.balls).toEqual([1, 2, 3]);
  });

  it('sends only what lies after a number that has not been reached yet', async () => {
    source.last = 10;
    const { link } = join(12);
    await settle();
    for (let ball = 0; ball < 4; ball += 1) {
      bowl();
      await settle();
    }
    expect(link.balls).toEqual([13, 14]);
  });

  it('does not wait for balls that were deleted from the history', async () => {
    source.last = 900;
    source.oldest = 850;
    const { link } = join(100);
    await settle();
    expect(link.balls).toEqual(range(850, 900));

    source.oldest = 901;
    const { link: other } = join(100);
    await settle();
    bowl();
    await settle();
    expect(other.balls.at(-1)).toBe(901);
  });

  describe('match messages', () => {
    it('come only on request: after the replay, and after each change', async () => {
      source.last = 2;
      const { link } = join(0, true);
      const { link: ballsOnly } = join(0);
      await settle();
      expect(link.story).toEqual(['1', '2', 'match@2']);

      bowl();
      await settle();
      expect(link.story).toEqual(['1', '2', 'match@2', '3', 'match@3']);

      source.isRunning = false;
      channel.changed();
      await settle();
      expect(link.received.at(-1)).toMatchObject({
        type: 'match',
        match: { simulation: { running: false } },
      });
      expect(ballsOnly.story).toEqual(['1', '2', '3']);
    });

    it('are no older than the client: the first counts every ball stored before it came', async () => {
      source.last = 5;
      const { link: first } = join(0, true);
      await settle();
      expect(first.story.at(-1)).toBe('match@5');
      // A ball that may end an innings is stored, and the channel has not heard of it yet.
      source.last = 6;

      const { link } = join(5, true);
      await settle();

      // Not the score at 5 that the channel had, which shows that innings still going on: the
      // client would take its end for something that happened while it was connected.
      expect(link.story).toEqual(['6', 'match@6']);
      expect(first.story.slice(-2)).toEqual(['6', 'match@6']);
    });

    it('do not come first from a read that began before the client came', async () => {
      const { link: first } = join(0, true);
      await settle();
      let details = 0;
      let late: FakeLink | undefined;
      source.meanwhile = (query) => {
        if (query !== 'detail' || (details += 1) !== 2) return;
        // The score at 6 has been read. Before it reaches anybody, ball 7 is stored and a
        // client comes.
        source.last = 7;
        late = join(6, true).link;
      };
      source.last = 6;
      channel.changed();
      await until(() => late?.story.at(-1) === 'match@7');

      expect(late!.story).toEqual(['7', 'match@7']);
      expect(first.story.filter((word) => word.startsWith('match'))).toEqual([
        'match@0',
        'match@6',
        'match@7',
      ]);
    });

    it('never count a ball that the client has not got', async () => {
      const { link } = join(0, true);
      source.meanwhile = (query) => {
        if (query === 'detail' && source.last < 40) source.last += 1;
      };
      bowl();
      await until(() => link.story.at(-1) === 'match@40');

      let newest = 0;
      for (const message of link.received) {
        if (message.type === 'ball') newest = message.seq;
        if (message.type === 'match') {
          expect(message.match.lastSequence).toBeLessThanOrEqual(newest);
        }
      }
      expect(link.balls).toEqual(range(1, 40));
    });

    it('are left out for a client that is too slow, except for the latest', async () => {
      const { link } = join(0, true);
      await settle();
      let resume = () => undefined as void;
      link.ready = () => new Promise((resolve) => (resume = resolve));
      for (let ball = 0; ball < 9; ball += 1) {
        bowl();
        await settle();
      }
      link.ready = () => Promise.resolve();
      resume();
      await settle();

      expect(link.balls).toEqual(range(1, 9));
      expect(link.story.filter((word) => word.startsWith('match'))).toEqual(['match@0', 'match@9']);
    });
  });

  it('delivers everything once and in order, whatever happens at the same time', async () => {
    // A small random generator with a seed, so that a failure can be repeated.
    for (let seed = 1; seed <= 60; seed += 1) {
      let state = seed;
      const random = () => {
        state = (state * 48_271) % 2_147_483_647;
        return state / 2_147_483_647;
      };
      const wait = async () => {
        for (let turns = Math.floor(random() * 4); turns > 0; turns -= 1) await nextTurn();
      };
      source = new FakeSource();
      source.last = Math.floor(random() * 1_500);
      channel = new MatchChannel('demo', source, new Limiter(2), new ProblemLog(logger), 1);
      source.meanwhile = async () => {
        await wait();
        if (random() < 0.01) throw new Error('connection lost');
      };

      const clients: { link: FakeLink; since: number; hasLeft: boolean }[] = [];
      for (let step = 0; step < 80; step += 1) {
        const dice = random();
        if (dice < 0.5) {
          source.last += 1;
          // One announcement in five gets lost.
          if (random() < 0.8) channel.changed();
        } else if (dice < 0.75) {
          const since = Math.floor(random() * (source.last + 1));
          const link = new FakeLink();
          if (random() < 0.3) link.ready = wait;
          const client = add(link, since, random() < 0.5);
          const entry = { link, since, hasLeft: false };
          clients.push(entry);
          if (random() < 0.3) {
            void wait().then(() => {
              channel.remove(client);
              entry.hasLeft = true;
            });
          }
        }
        await wait();
      }
      source.meanwhile = () => undefined;
      for (let round = 0; round < 40; round += 1) {
        for (const version of await source.versions()) channel.compare(version);
        await settle();
        if (clients.every(({ link, hasLeft }) => hasLeft || link.balls.at(-1) === source.last))
          break;
      }

      for (const { link, since, hasLeft } of clients) {
        const expected = hasLeft
          ? range(since + 1, since + link.balls.length)
          : range(since + 1, source.last);
        expect({ seed, since, balls: link.balls }).toEqual({ seed, since, balls: expected });
      }
    }
  });
});
