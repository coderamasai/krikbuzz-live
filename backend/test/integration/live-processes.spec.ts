import { afterAll, afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import { MatchesService } from '../../src/matches/matches.service.js';
import { SimulatorService } from '../../src/simulator/simulator.service.js';
import { portOf, range, until } from './live-client.js';
import { ServerGroup } from './server-group.js';

describe('several server processes that share nothing but PostgreSQL', () => {
  const servers = new ServerGroup();

  beforeAll(async () => {
    process.env['REDIS_URL'] = '';
    await servers.start();
  });

  afterEach(() => servers.reset());
  afterAll(() => servers.close());

  it('bring every ball to all their clients, in order and within a second', async () => {
    const second = await servers.start();
    const clients = (
      await Promise.all([servers.joinMany(10, servers.first), servers.joinMany(10, second)])
    ).flat();
    await servers.first.get(SimulatorService).start('demo');
    await until('60 balls', () => clients.every(({ balls }) => balls.length >= 60));
    await second.get(SimulatorService).stop('demo');

    // Not the newest ball that has arrived: the last one may still be on its way.
    const [version] = await second.get(MatchesService).versions(['demo']);
    const newest = version!.lastSequence;
    for (const client of clients) {
      await until('every ball', () => client.balls.at(-1) === newest);
      expect(client.balls).toEqual(range(1, newest));
      client.ballMessages.forEach(({ ball }, index) => {
        expect(client.arrivals[index]! - Date.parse(ball.bowledAt)).toBeLessThan(1_000);
      });
    }
  });

  it('can be restarted: the clients come back and miss nothing', async () => {
    const restarted = await servers.start();
    const port = portOf(restarted);
    const before = await servers.joinMany(20, restarted);
    await servers.first.get(SimulatorService).start('demo');
    await until('some balls', () => before.every(({ balls }) => balls.length >= 5));

    const closingAt = performance.now();
    await servers.stop(restarted);
    expect(performance.now() - closingAt).toBeLessThan(3_000);
    await until('the end', () => before.every(({ isClosed }) => isClosed));
    // 1001 is "going away". Socket.IO clients do not get to see the code.
    expect(new Set(before.map(({ closeCode }) => closeCode))).toEqual(new Set([1001, undefined]));

    const again = await servers.start(port);
    const after = await servers.joinMany(20, again, (index) => before[index]!.balls.at(-1)!);
    await until('more balls', () => after.every(({ balls }) => balls.length >= 5));
    after.forEach(({ balls }, index) => {
      const received = [...before[index]!.balls, ...balls];
      expect(received).toEqual(range(1, received.length));
    });
  });
});
