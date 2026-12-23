import { setImmediate as nextTurn } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import type { ChatMessage, LiveMessage } from '@krikbuzz/shared';
import { Limiter } from '../common/limiter.js';
import { ProblemLog } from '../common/problem-log.js';
import { ChatChannel, ChatFollower, type ChatSource } from './chat-channel.js';
import type { ClientLink } from './client-link.js';

const message = (sequence: number): ChatMessage => ({
  id: `00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`,
  sequence,
  matchId: 'demo',
  user: { id: '00000000-0000-4000-8000-000000000001', name: 'Asha' },
  text: `message ${sequence}`,
  createdAt: '2026-12-21T10:00:00.000Z',
});

/** Holds committed messages, like the database does. Tests decide what happens while it is read. */
class FakeSource implements ChatSource {
  /** The counter: the number of the newest message. */
  last = 0;
  /** Messages that went with their sender's account. */
  readonly deleted = new Set<number>();
  pagesRead = 0;
  /** Called while a query is on its way there, and again while its result is on its way back. */
  meanwhile: (query: 'last' | 'page') => Promise<void> | void = () => undefined;

  private async query<T>(name: 'last' | 'page', read: () => T): Promise<T> {
    await this.meanwhile(name);
    const result = read();
    await this.meanwhile(name);
    return result;
  }

  lastSequences() {
    return this.query('last', () => new Map([['demo', this.last]]));
  }

  messagesAfter(_matchId: string, after: number, limit: number) {
    return this.query('page', () => {
      this.pagesRead += 1;
      const page: ChatMessage[] = [];
      for (let sequence = after + 1; sequence <= this.last && page.length < limit; sequence += 1) {
        if (!this.deleted.has(sequence)) page.push(message(sequence));
      }
      return page;
    });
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

  get sequences(): number[] {
    return this.received.flatMap((each) =>
      each.type === 'chat:message' ? [each.message.sequence] : [],
    );
  }
}

const range = (first: number, last: number): number[] =>
  Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => first + index);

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

describe('ChatChannel', () => {
  let source: FakeSource;
  let channel: ChatChannel;
  /** Ends the loops of all clients, also of those that a failed test leaves behind. */
  let leave: (() => void)[] = [];
  let logError: jest.SpiedFunction<Logger['error']>;

  const post = (count = 1) => {
    source.last += count;
    channel.changed();
  };
  const join = (cursor: number) => {
    const link = new FakeLink();
    const follower = channel.add(link, cursor);
    const remove = () => channel.remove(follower);
    leave.push(remove);
    return { link, follower, remove };
  };

  beforeEach(() => {
    source = new FakeSource();
    const logger = new Logger('Test');
    logError = jest.spyOn(logger, 'error').mockImplementation(() => undefined);
    jest.spyOn(logger, 'log').mockImplementation(() => undefined);
    channel = new ChatChannel('demo', source, new Limiter(2), new ProblemLog(logger), 1);
  });

  afterEach(() => {
    for (const each of leave) each();
    leave = [];
  });

  it('sends the messages after the cursor in order, and then each new one', async () => {
    source.last = 12;
    const { link } = join(9);
    await settle();
    expect(link.sequences).toEqual([10, 11, 12]);

    post();
    await settle();
    post(2);
    await settle();
    expect(link.sequences).toEqual(range(10, 15));
    expect(link.received[0]).toEqual({
      type: 'chat:message',
      matchId: 'demo',
      message: message(10),
    });
  });

  it('sends a client nothing that it already has', async () => {
    source.last = 20;
    const { link } = join(20);
    await settle();
    expect(link.received).toEqual([]);

    post();
    await settle();
    expect(link.sequences).toEqual([21]);
  });

  it('replays a history that is far longer than what is kept in memory', async () => {
    source.last = 1_003;
    const { link } = join(0);
    await until(() => link.sequences.length >= 1_003);
    expect(link.sequences).toEqual(range(1, 1_003));
  });

  it.each(['last', 'page'] as const)(
    'neither loses nor repeats a message that is stored during the query for %s',
    async (moment) => {
      source.last = 300;
      source.meanwhile = (query) => {
        if (query === moment && source.last < 310) post();
      };
      const { link } = join(3);
      await until(() => link.sequences.at(-1) === source.last);
      await settle();
      expect(source.last).toBeGreaterThan(300);
      expect(link.sequences).toEqual(range(4, source.last));
    },
  );

  it('lets a client that comes back go on exactly where it left off', async () => {
    source.last = 5;
    const before = join(0);
    await settle();
    post(3);
    await settle();
    before.remove();
    // Messages that are posted while it is away, and while it catches up.
    post(250);
    source.meanwhile = (query) => {
      if (query === 'page' && source.last < 270) post();
    };
    const after = join(before.link.sequences.at(-1)!);
    await until(() => after.link.sequences.at(-1) === source.last);
    await settle();

    expect([...before.link.sequences, ...after.link.sequences]).toEqual(range(1, source.last));
  });

  it('does not wait for messages that went with their sender', async () => {
    source.last = 10;
    source.deleted.add(4).add(5).add(10);
    const { link } = join(0);
    await settle();
    expect(link.sequences).toEqual([1, 2, 3, 6, 7, 8, 9]);

    post();
    await settle();
    expect(link.sequences.at(-1)).toBe(11);
  });

  it('reads new messages once for all clients, and sends all of them the same object', async () => {
    source.last = 400;
    const links = range(1, 30).map(() => join(400).link);
    await settle();
    source.pagesRead = 0;

    post();
    await settle();
    expect(source.pagesRead).toBe(1);
    expect(links.every(({ sequences }) => sequences.join() === '401')).toBe(true);
    // So it is turned into text only once.
    expect(new Set(links.map(({ received }) => received[0])).size).toBe(1);
  });

  it('tries again after a failed read, and logs the problem only once', async () => {
    let failures = 3;
    source.meanwhile = () => {
      if (failures > 0) {
        failures -= 1;
        throw new Error('connection terminated');
      }
    };
    source.last = 3;
    const { link } = join(0);
    await until(() => link.sequences.length === 3);
    expect(link.sequences).toEqual([1, 2, 3]);
    expect(logError).toHaveBeenCalledTimes(1);
  });

  it('keeps a client that does not read from holding up the others', async () => {
    source.last = 1;
    const stuck = join(0);
    stuck.link.ready = () => new Promise(() => undefined);
    const reading = join(0);
    await settle();

    post(3);
    await settle();
    expect(reading.link.sequences).toEqual([1, 2, 3, 4]);
    expect(stuck.link.sequences).toEqual([1]);
  });

  it('sends nothing more to a client that has left', async () => {
    source.last = 2;
    const { link, remove } = join(0);
    await settle();
    remove();
    post();
    await settle();
    expect(link.sequences).toEqual([1, 2]);
    expect(channel.isEmpty).toBe(true);
  });

  it('finds a message whose announcement was missed', async () => {
    const { link } = join(0);
    await settle();
    // Stored by another server process, which had no way to tell this one.
    source.last = 1;
    await settle();
    expect(link.sequences).toEqual([]);

    channel.compare(source.last);
    await settle();
    expect(link.sequences).toEqual([1]);
  });
});

describe('a follower', () => {
  it('never sends a message at or before its cursor, whoever hands it over', () => {
    const link = new FakeLink();
    const follower = new ChatFollower(link, 2);
    const event = (sequence: number) => ({
      type: 'chat:message' as const,
      matchId: 'demo',
      message: message(sequence),
    });

    for (const sequence of [1, 2, 3, 3, 2, 4]) follower.send(event(sequence));

    expect(link.sequences).toEqual([3, 4]);
    expect(follower.cursor).toBe(4);
  });
});
