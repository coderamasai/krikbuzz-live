import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { LiveHub } from '../../src/live/live-hub.service.js';
import { FakeRedis } from './fake-redis.js';
import { connectPlain, connectSocketIo, range, until } from './live-client.js';
import { ServerGroup } from './server-group.js';

/** Shows how the server uses Redis, with a stand-in. A real Redis server is not part of it. */
describe('several server processes with the Redis adapter', () => {
  const redis = new FakeRedis();
  const servers = new ServerGroup();
  let port = 0;

  const allSubscribed = () =>
    until('both servers to subscribe', () => redis.subscriberCount === 2, 10_000);

  beforeAll(async () => {
    port = await redis.start();
    process.env['REDIS_URL'] = `redis://127.0.0.1:${port}`;
    await servers.start();
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await servers.reset();
  });

  afterAll(async () => {
    await servers.close();
    await redis.stop();
  });

  it('hear of each ball through Redis, without asking the database again and again', async () => {
    const second = await servers.start();
    await allSubscribed();
    Object.assign(second.get(LiveHub), { check: () => Promise.resolve() });
    const client = await servers.join(connectPlain, second);
    for (let ball = 0; ball < 10; ball += 1) {
      expect(await servers.delayTo(client)).toBeLessThan(400);
    }
    expect(client.balls).toEqual(range(1, 10));
  });

  it('go on without Redis, and use it again when it is back', async () => {
    const second = await servers.start();
    await allSubscribed();
    const client = await servers.join(connectPlain, second);

    await redis.stop();
    for (let ball = 0; ball < 4; ball += 1) {
      expect(await servers.delayTo(client)).toBeLessThan(1_000);
      await sleep(200);
    }
    // Two servers, and two connections in each. Not one line for every attempt.
    const complaints = servers.logs.filter((line) => line.includes('Failed ('));
    expect(complaints.length).toBeGreaterThan(0);
    expect(complaints.length).toBeLessThanOrEqual(8);

    await redis.start(port);
    await allSubscribed();
    await until('the good news', () => servers.logs.some((line) => line.includes('Works again')));
    const { published } = redis;
    await servers.delayTo(client);
    expect(redis.published).toBeGreaterThan(published);
    expect(client.balls).toEqual(range(1, 5));
  });

  it('start although Redis cannot be reached', async () => {
    await redis.stop();
    const second = await servers.start();
    const client = await servers.join(connectSocketIo, second);
    expect(await servers.delayTo(client)).toBeLessThan(1_000);

    await redis.start(port);
    await allSubscribed();
  });
});
