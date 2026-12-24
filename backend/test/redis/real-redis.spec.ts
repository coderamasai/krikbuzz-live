import { setTimeout as sleep } from 'node:timers/promises';
import type { Logger } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { DataSource } from 'typeorm';
import { LiveHub } from '../../src/live/live-hub.service.js';
import { connectToRedis } from '../../src/live/redis.js';
import { bowl, bowlAll, dot, runs, wicket, type Change } from '../integration/bowl.js';
import { chat } from '../integration/chat-client.js';
import { createFans, predict } from '../integration/fans.js';
import {
  connectPlain,
  connectSocketIo,
  portOf,
  range,
  until,
  type Connect,
  type LiveClient,
  type LiveOptions,
} from '../integration/live-client.js';
import { ServerGroup } from '../integration/server-group.js';
import type { TestApp } from '../integration/test-app.js';
import { RedisServer } from './redis-server.js';

/** The first server of the group, which stays, and the two of each test. */
const SERVERS = 3;
const EVERYTHING = 'match,predictions,chat,commentary,summaries';

/** Ten wickets among some runs: 16 balls, all out. */
const ALL_OUT: Change[] = [
  runs(4),
  wicket,
  runs(1),
  wicket,
  runs(2),
  wicket,
  dot,
  wicket,
  runs(6),
  wicket,
  wicket,
  runs(3),
  wicket,
  wicket,
  wicket,
  wicket,
];

/**
 * Several complete servers in this process, joined by a real Redis server that the tests start,
 * stop the hard way and start again. Separate processes are tested by
 * test/load/multi-instance-test.ts.
 */
describe('several servers with a real Redis server', () => {
  const redis = new RedisServer();
  const servers = new ServerGroup();
  const opened: LiveClient[] = [];

  /** Two more servers, both listening to Redis. */
  async function startTwo(waitForRedis = true): Promise<[TestApp, TestApp]> {
    const a = await servers.start();
    const b = await servers.start();
    if (waitForRedis) await redis.waitForServers(SERVERS);
    return [a, b];
  }

  /** Stops a server from looking in the database for what it missed: only Redis can tell it. */
  function onlyRedis(app: TestApp): void {
    const hub: unknown = app.get(LiveHub);
    jest.spyOn(hub as { check: () => Promise<void> }, 'check').mockResolvedValue(undefined);
  }

  async function open(connect: Connect, app: TestApp, options: LiveOptions = {}) {
    const client = await connect(portOf(app), options);
    opened.push(client);
    return client;
  }

  /** The time from storing a ball through one server until the client has it. */
  async function delay(through: TestApp, client: LiveClient): Promise<number> {
    const startedAt = performance.now();
    const sequence = await bowl(through);
    await until(`ball ${sequence}`, () => client.balls.at(-1) === sequence, 5_000);
    return performance.now() - startedAt;
  }

  /** Waits until Redis is back for every connection of every server, as their logs say. */
  async function waitUntilAllWorkAgain(since: number): Promise<void> {
    await redis.waitForServers(SERVERS);
    await until(
      'every connection to work again',
      () =>
        servers.logs.slice(since).filter((line) => line.includes('Works again (')).length >=
        SERVERS * 2,
    );
  }

  /** The problems logged since then. Once Redis is back, there must be none. */
  const failuresSince = (since: number) =>
    servers.logs.slice(since).filter((line) => line.includes('Failed ('));

  /** Lines that would tell a reader of the logs how to reach Redis. */
  const leaks = (lines: readonly string[]) =>
    lines.filter(
      (line) =>
        line.includes(redis.password) ||
        line.includes(String(redis.port)) ||
        line.includes('redis://'),
    );

  beforeAll(async () => {
    await redis.start();
    process.env['REDIS_URL'] = redis.url;
    await servers.start();
  }, 60_000);

  afterEach(async () => {
    jest.restoreAllMocks();
    for (const client of opened.splice(0)) client.disconnect();
    if (!redis.isRunning) await redis.start();
    await servers.reset();
  });

  afterAll(async () => {
    await servers.close();
    await redis.kill();
  });

  it('tell each other of every ball through Redis, both ways', async () => {
    const [a, b] = await startTwo();
    onlyRedis(a);
    onlyRedis(b);
    const onA = await open(connectSocketIo, a);
    const onB = await open(connectPlain, b);

    for (let ball = 0; ball < 5; ball += 1) expect(await delay(a, onB)).toBeLessThan(400);
    for (let ball = 0; ball < 5; ball += 1) expect(await delay(b, onA)).toBeLessThan(400);

    await until('every ball on both', () => onA.balls.length === 10 && onB.balls.length === 10);
    expect(onA.balls).toEqual(range(1, 10));
    expect(onB.balls).toEqual(range(1, 10));
  });

  it('carry chat, predictions, commentary and innings summaries to the other server', async () => {
    const [a, b] = await startTwo();
    onlyRedis(b);
    const [asha] = await createFans(a, 'Asha');
    const watcher = await redis.watch();
    try {
      const onB = await open(connectPlain, b, { include: EVERYTHING, token: asha!.token });
      const guestOnB = await open(connectSocketIo, b, { include: EVERYTHING });

      const message = await chat(a, asha!, 'Sent to the first server, read on the second');
      const prediction = await predict(a, asha!, 0, '6-10');
      await bowlAll(a, ALL_OUT);

      const dataSource = a.get(DataSource);
      const finished = async () => {
        const [row] = await dataSource.query<{ lines: number; summaries: number }[]>(
          `SELECT (SELECT count(*)::int FROM ball_commentaries
                   WHERE match_id = 'demo' AND sequence IS NOT NULL) AS lines,
                  (SELECT count(*)::int FROM innings_summaries
                   WHERE sequence IS NOT NULL) AS summaries`,
        );
        return row!.lines === ALL_OUT.length && row!.summaries === 1;
      };
      const deadline = Date.now() + 20_000;
      while (!(await finished())) {
        if (Date.now() > deadline) throw new Error('The AI work did not finish');
        await sleep(50);
      }
      for (const client of [onB, guestOnB]) {
        await until('everything on the second server', () => {
          const types = client.messages.map(({ type }) => type);
          return (
            client.balls.length === ALL_OUT.length &&
            client.commentary.length === ALL_OUT.length &&
            client.summaries.length === 1 &&
            types.includes('prediction:scored') &&
            types.includes('leaderboard:updated')
          );
        });
      }

      expect(onB.chatMessages.map(({ message: sent }) => sent)).toEqual([message]);
      expect(onB.balls).toEqual(range(1, ALL_OUT.length));
      expect(onB.commentary).toEqual(range(1, ALL_OUT.length));
      expect(onB.summaries).toEqual([1]);
      const predictionEvents = onB.messages.filter(({ type }) => type.startsWith('prediction:'));
      expect(predictionEvents.map(({ type }) => type)).toEqual([
        'prediction:submitted',
        'prediction:locked',
        'prediction:scored',
      ]);
      expect(predictionEvents[0]).toMatchObject({ prediction });
      expect(guestOnB.chat).toEqual([1]);
      expect(guestOnB.commentary).toEqual(range(1, ALL_OUT.length));
      expect(guestOnB.messages.some(({ type }) => type === 'prediction:submitted')).toBe(false);

      // Every kind of news went through Redis.
      const kinds = new Set(
        watcher.messages.map((raw) => (JSON.parse(raw) as { data: unknown[] }).data[2]),
      );
      expect([...kinds].sort()).toEqual(['chat', 'commentary', 'match', 'predictions', 'summary']);
    } finally {
      watcher.stop();
    }
  });

  it('go on through the database while Redis is down, and lose nothing', async () => {
    const [a, b] = await startTwo();
    const [asha] = await createFans(a, 'Asha');
    const onB = await open(connectPlain, b, { include: 'match,chat' });
    const before = servers.logs.length;

    await redis.kill();
    const delays: number[] = [];
    for (let ball = 0; ball < 4; ball += 1) {
      delays.push(await delay(a, onB));
      await chat(a, asha!, `Posted while Redis is down, ${ball + 1}`);
      await sleep(200);
    }
    expect(Math.max(...delays)).toBeLessThan(1_000);
    await until('the chat', () => onB.chat.length === 4);

    // Each connection to Redis says once what went wrong, not at every attempt.
    const complaints = servers.logs.slice(before).filter((line) => line.includes('Failed ('));
    expect(complaints.length).toBeGreaterThan(0);
    expect(complaints.length).toBeLessThanOrEqual(SERVERS * 2 * 2);

    // Before the start: a connection can be back before the start has been confirmed.
    const back = servers.logs.length;
    await redis.start();
    await waitUntilAllWorkAgain(back);
    onlyRedis(b);
    expect(await delay(a, onB)).toBeLessThan(400);

    expect(onB.balls).toEqual(range(1, 5));
    expect(onB.chat).toEqual(range(1, 4));
    expect(failuresSince(back)).toEqual([]);
    expect(leaks(servers.logs)).toEqual([]);
  });

  it('start while Redis is down, and use it when it is back', async () => {
    await redis.kill();
    const [a, b] = await startTwo(false);
    const onA = await open(connectPlain, a);
    const onB = await open(connectSocketIo, b);
    expect(await delay(a, onB)).toBeLessThan(1_000);

    // Before the start: a connection can be back before the start has been confirmed.
    const back = servers.logs.length;
    await redis.start();
    await waitUntilAllWorkAgain(back);
    onlyRedis(a);
    onlyRedis(b);
    expect(await delay(a, onB)).toBeLessThan(400);
    expect(await delay(b, onA)).toBeLessThan(400);
    await until('every ball on both', () => onA.balls.length === 3 && onB.balls.length === 3);
    expect(onA.balls).toEqual([1, 2, 3]);
    expect(onB.balls).toEqual([1, 2, 3]);
    expect(failuresSince(back)).toEqual([]);
    expect(leaks(servers.logs)).toEqual([]);
  });

  it('catch up the clients of a server that restarts, in order, while the other goes on', async () => {
    const [a, b] = await startTwo();
    const [asha] = await createFans(a, 'Asha');
    const port = portOf(b);
    const include = 'match,chat';
    const first = await Promise.all(
      range(1, 10).map((index) => open(index % 2 ? connectPlain : connectSocketIo, b, { include })),
    );
    for (let ball = 0; ball < 3; ball += 1) await bowl(a);
    await chat(a, asha!, 'Before the restart');
    await until('the first part', () =>
      first.every((client) => client.balls.length === 3 && client.chat.length === 1),
    );

    await servers.stop(b);
    await until('every client to see it', () => first.every((client) => client.isClosed));
    for (let ball = 0; ball < 5; ball += 1) await bowl(a);
    await chat(a, asha!, 'While the second server is away');

    const restarted = await servers.start(port);
    await redis.waitForServers(SERVERS);
    onlyRedis(restarted);
    const startedAt = performance.now();
    const second = await Promise.all(
      first.map((client, index) =>
        open(index % 2 ? connectSocketIo : connectPlain, restarted, {
          include,
          since: client.balls.at(-1),
          chatSince: client.chat.at(-1),
        }),
      ),
    );
    await until('the replay', () =>
      second.every((client) => client.balls.length === 5 && client.chat.length === 1),
    );
    const replayMs = performance.now() - startedAt;
    expect(replayMs).toBeLessThan(2_000);

    // What follows comes through Redis, after the replay.
    for (let ball = 0; ball < 2; ball += 1) await bowl(a);
    await until('the live balls', () => second.every((client) => client.balls.length === 7));
    for (const [index, client] of second.entries()) {
      expect([...first[index]!.balls, ...client.balls]).toEqual(range(1, 10));
      expect([...first[index]!.chat, ...client.chat]).toEqual([1, 2]);
    }
  });

  it('say what went wrong without the password, address or port of Redis', async () => {
    const lines: string[] = [];
    const record = (...parts: unknown[]) => lines.push(parts.filter(Boolean).map(String).join(' '));
    const logger = { log: record, warn: record, error: record } as unknown as Logger;
    const said = (text: string) => lines.filter((line) => line.endsWith(`trying again: ${text}`));

    const wrongPassword = connectToRedis(
      `redis://default:not-${redis.password}@127.0.0.1:${redis.port}`,
      logger,
    );
    await until('the complaints', () => said('Redis answered WRONGPASS').length === 2);
    wrongPassword.close();

    await redis.kill();
    const nobodyThere = connectToRedis(redis.url, logger);
    await until('the complaints', () => said('ECONNREFUSED').length === 2);
    nobodyThere.close();

    expect(lines.length).toBeGreaterThanOrEqual(4);
    expect(leaks(lines)).toEqual([]);
  });
});
