import { connect as connectSocket } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import {
  authResponseSchema,
  ballHistorySchema,
  matchDetailSchema,
  type MatchMessage,
} from '@krikbuzz/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { WebSocket } from 'ws';
import { LiveServer } from '../../src/live/live.server.js';
import { MatchChanges } from '../../src/matches/match-changes.service.js';
import { MatchScorer } from '../../src/matches/match-scorer.service.js';
import { SimulatorService } from '../../src/simulator/simulator.service.js';
import { bowl } from './bowl.js';
import {
  connectPlain,
  connectSocketIo,
  portOf,
  range,
  RefusedError,
  until,
  type Connect,
  type LiveClient,
  type LiveOptions,
} from './live-client.js';
import { createTestApp, resetDemoMatch, type TestApp } from './test-app.js';

const TRANSPORTS: [string, Connect][] = [
  ['a plain WebSocket', connectPlain],
  ['Socket.IO', connectSocketIo],
];

describe('live updates', () => {
  let app: TestApp;
  let dataSource: DataSource;
  let simulator: SimulatorService;
  let token: string;
  let clients: LiveClient[] = [];

  const join = async (connect: Connect, options?: LiveOptions): Promise<LiveClient> => {
    const client = await connect(portOf(app), options);
    clients.push(client);
    return client;
  };
  const bowlMany = async (count: number, matchId?: string) => {
    for (let ball = 0; ball < count; ball += 1) await bowl(app, undefined, matchId);
  };
  /** Makes the demo match look as if a first round with this many balls had been played. */
  const storeEarlierRound = async (count: number) => {
    await bowl(app);
    await dataSource.query(
      `INSERT INTO balls (match_id, sequence, innings_id, over_number, ball_in_over,
                          striker_id, non_striker_id, bowler_id, commentary)
       SELECT match_id, number, innings_id, over_number, ball_in_over,
              striker_id, non_striker_id, bowler_id, commentary
       FROM balls, generate_series(2, $1::int) AS number WHERE match_id = 'demo'`,
      [count],
    );
    await dataSource.query(`UPDATE innings SET closed_at = now() WHERE match_id = 'demo'`);
    await dataSource.query(
      `INSERT INTO innings (match_id, round, number, batting_team_id, target, total_runs, closed_at)
       SELECT id, 1, 2, away_team_id, 1, 1, now() FROM matches WHERE id = 'demo'`,
    );
    await dataSource.query(
      `UPDATE matches SET round = 2, status = 'scheduled', starts_at = NULL, last_sequence = $1
       WHERE id = 'demo'`,
      [count],
    );
  };
  const history = async (since = 0, matchId = 'demo') =>
    ballHistorySchema.parse(
      (await request(app.getHttpServer()).get(`/api/matches/${matchId}/balls?since=${since}`)).body,
    );

  beforeAll(async () => {
    app = await createTestApp();
    await app.listen(0);
    dataSource = app.get(DataSource);
    simulator = app.get(SimulatorService);
    const response = await request(app.getHttpServer())
      .post('/api/auth/signup')
      .send({ email: 'fan@example.com', password: 'correct horse battery', name: 'Fan' });
    ({ token } = authResponseSchema.parse(response.body));
    // A match that people play, between the same teams.
    await dataSource.query(`
      INSERT INTO matches (id, format, overs_per_innings, competition, venue, home_team_id, away_team_id)
      SELECT 'cup-final', format, overs_per_innings, competition, venue, home_team_id, away_team_id
      FROM matches WHERE id = 'demo' ON CONFLICT DO NOTHING`);
  });

  beforeEach(async () => {
    await simulator.stop('demo');
    await resetDemoMatch(dataSource);
  });

  afterEach(() => {
    for (const client of clients) client.disconnect();
    clients = [];
  });

  afterAll(async () => {
    await dataSource?.query(`DELETE FROM matches WHERE id = 'cup-final'`);
    await app?.close();
  });

  describe.each(TRANSPORTS)('through %s', (_name, connect) => {
    it('sends the missed balls and then each new one, as the API describes them', async () => {
      await bowlMany(30);
      const client = await join(connect, { since: 25 });
      await until('the missed balls', () => client.balls.length === 5);
      await bowlMany(3);
      await until('the new balls', () => client.balls.length === 8);

      const { balls } = await history(25);
      expect(client.messages).toEqual(
        balls.map((ball) => ({ type: 'ball', seq: ball.sequence, matchId: 'demo', ball })),
      );
    });

    it('sends the whole history without a number, and nothing if none is missing', async () => {
      await bowlMany(12);
      const everything = await join(connect);
      const nothing = await join(connect, { since: 12 });
      await until('the history', () => everything.balls.length === 12);
      await sleep(100);

      expect(everything.balls).toEqual(range(1, 12));
      expect(nothing.messages).toEqual([]);
    });

    it('keeps matches apart', async () => {
      const demo = await join(connect, { matchId: 'demo' });
      const final = await join(connect, { matchId: 'cup-final' });
      await Promise.all([bowlMany(8), bowlMany(5, 'cup-final')]);
      await until('all balls', () => demo.balls.length === 8 && final.balls.length === 5);
      await sleep(50);

      expect(demo.balls).toEqual(range(1, 8));
      expect(final.balls).toEqual(range(1, 5));
      expect(new Set(final.ballMessages.map(({ matchId }) => matchId))).toEqual(
        new Set(['cup-final']),
      );
    });

    it('sends the match too if asked, after the balls that it counts', async () => {
      await bowlMany(3);
      const client = await join(connect, { since: 1, include: 'match' });
      await until('the match', () => client.messages.at(-1)?.type === 'match');
      await bowlMany(1);
      await until('the change', () => client.messages.length === 5);

      expect(client.messages.map(({ type }) => type)).toEqual([
        'ball',
        'ball',
        'match',
        'ball',
        'match',
      ]);
      const { match } = client.messages.at(-1) as MatchMessage;
      const response = await request(app.getHttpServer()).get('/api/matches/demo');
      expect(match).toEqual(matchDetailSchema.parse(response.body));
    });

    it('tells when the simulation is started and paused', async () => {
      const client = await join(connect, { include: 'match' });
      const isRunning = () => {
        const last = client.messages.findLast((message) => message.type === 'match');
        return last?.match.simulation?.running;
      };
      await until('the match', () => isRunning() === false);
      await simulator.start('demo');
      await until('the start', () => isRunning() === true);
      await simulator.stop('demo');
      await until('the end', () => isRunning() === false);
    });

    it('lets everybody in without a login, and users with a valid one', async () => {
      await bowlMany(1);
      const guest = await join(connect);
      const user = await join(connect, { token });
      await until('the ball', () => guest.balls.length === 1 && user.balls.length === 1);
    });

    it('refuses a token that is not valid', async () => {
      const forged = `${token.slice(0, -4)}AAAA`;
      for (const wrong of [forged, 'nonsense']) {
        await expect(join(connect, { token: wrong })).rejects.toMatchObject({
          response: { statusCode: 401, message: 'Invalid or expired token' },
        });
      }
    });

    it('refuses the token of a disabled account', async () => {
      await dataSource.query(`UPDATE users SET status = 'disabled'`);
      try {
        await expect(join(connect, { token })).rejects.toMatchObject({
          response: { statusCode: 401 },
        });
      } finally {
        await dataSource.query(`UPDATE users SET status = 'active'`);
      }
    });

    it.each<[LiveOptions, number]>([
      [{ since: '-1' }, 400],
      [{ since: '1.5' }, 400],
      [{ since: '1e3' }, 400],
      [{ since: '' }, 400],
      [{ since: 'abc' }, 400],
      [{ since: '99999999999' }, 400],
      [{ since: '4294967296' }, 400],
      [{ matchId: '' }, 400],
      [{ matchId: 'Demo' }, 400],
      [{ matchId: `demo' OR '1'='1` }, 400],
      [{ matchId: '../users' }, 400],
      [{ include: 'users' }, 400],
      [{ matchId: 'no-such-match' }, 404],
    ])('refuses %j with status %i', async (options, statusCode) => {
      const refusal = join(connect, options);
      await expect(refusal).rejects.toBeInstanceOf(RefusedError);
      await expect(refusal).rejects.toMatchObject({ response: { statusCode } });
    });

    it('never shows a ball that is not in the database', async () => {
      const client = await join(connect);
      await simulator.start('demo');
      let checked = 0;
      while (checked < 30) {
        const newest = client.balls.at(-1) ?? 0;
        if (newest > checked) {
          const [row] = await dataSource.query<{ count: number }[]>(
            `SELECT count(*)::int AS count FROM balls WHERE match_id = 'demo' AND sequence <= $1`,
            [newest],
          );
          expect(row?.count).toBe(newest);
          checked = newest;
        }
        await sleep(2);
      }
    });

    it('never shows a ball that was rolled back', async () => {
      await bowlMany(2);
      const client = await join(connect);
      const scorer = app.get(MatchScorer);
      const rolledBack = dataSource.transaction(async (manager) => {
        const match = await scorer.lock(manager, 'demo');
        await manager.query(`UPDATE matches SET last_sequence = 3 WHERE id = 'demo'`);
        await manager.query(
          `INSERT INTO balls SELECT (json_populate_record(b, '{"sequence": 3}')).* FROM balls b
           WHERE sequence = 2`,
        );
        // Even an announcement at the wrong moment shows nothing.
        app.get(MatchChanges).announce(match!.id);
        await sleep(100);
        throw new Error('Roll back');
      });
      await expect(rolledBack).rejects.toThrow('Roll back');
      await sleep(100);
      expect(client.balls).toEqual([1, 2]);

      await bowlMany(1);
      await until('the real third ball', () => client.balls.length === 3);
      const { balls } = await history(2);
      expect(client.ballMessages.at(-1)?.ball).toEqual(balls[0]);
    });

    it('is complete for clients that join while balls are being bowled', async () => {
      await bowlMany(40);
      await simulator.start('demo');
      const joined: { client: LiveClient; since: number }[] = [];
      for (let index = 0; index < 40; index += 1) {
        const since = Math.floor(Math.random() * 41);
        joined.push({ client: await join(connect, { since }), since });
        await sleep(Math.random() * 15);
      }
      await simulator.stop('demo');
      const { lastSequence } = await history();
      expect(lastSequence).toBeGreaterThan(50);

      for (const { client, since } of joined) {
        await until('every ball', () => client.balls.at(-1) === lastSequence);
        expect(client.balls).toEqual(range(since + 1, lastSequence));
      }
    });

    it('is complete for a client that keeps losing its connection', async () => {
      await simulator.start('demo');
      const received: number[] = [];
      for (let cycle = 0; cycle < 25; cycle += 1) {
        const client = await join(connect, { since: received.at(-1) ?? 0 });
        // Sometimes gone before the replay has started, sometimes after some live balls.
        await sleep(Math.random() * 60);
        client.disconnect();
        received.push(...client.balls);
      }
      expect(received.length).toBeGreaterThan(10);
      expect(received).toEqual(range(1, received.length));
    });
  });

  it('keeps the order when many balls are bowled at the same time', async () => {
    const all = await Promise.all(
      Array.from({ length: 10 }, (_, index) => join(TRANSPORTS[index % 2]![1])),
    );
    await Promise.all(
      Array.from({ length: 60 }, (_, index) =>
        bowl(app, undefined, index % 3 === 0 ? 'cup-final' : 'demo'),
      ),
    );
    for (const client of all) {
      await until('every ball', () => client.balls.length >= 40);
      expect(client.balls).toEqual(range(1, 40));
    }
  });

  it('brings every ball to 50 clients in much less than a second', async () => {
    const all = await Promise.all(
      Array.from({ length: 50 }, (_, index) =>
        join(TRANSPORTS[index % 2]![1], { include: index % 5 === 0 ? 'match' : undefined }),
      ),
    );
    await simulator.start('demo');
    await until('100 balls', () => all.every(({ balls }) => balls.length >= 100));
    await simulator.stop('demo');
    const { lastSequence, balls } = await history();

    const delays: number[] = [];
    for (const client of all) {
      await until('every ball', () => client.balls.at(-1) === lastSequence);
      expect(client.balls).toEqual(range(1, lastSequence));
      client.messages.forEach((message, index) => {
        if (message.type !== 'ball') return;
        // From the start of the transaction, so this includes storing the ball.
        const bowledAt = Date.parse(balls[message.seq - 1]!.bowledAt);
        delays.push(client.arrivals[index]! - bowledAt);
      });
    }
    expect(delays).toHaveLength(50 * lastSequence);
    expect(Math.max(...delays)).toBeLessThan(1_000);
  });

  it('delivers new balls in time while many clients replay a long history', async () => {
    const stored = 5_000;
    await storeEarlierRound(stored);
    const viewer = await join(connectPlain, { since: stored });
    // These clients share a thread with the server, so they do as little as possible.
    const late = Array.from({ length: 20 }, () => {
      const socket = new WebSocket(`ws://127.0.0.1:${portOf(app)}/ws?matchId=demo&since=0`);
      const balls: number[] = [];
      socket.on('message', (data: Buffer) => {
        balls.push(Number(/"seq":(\d+)/.exec(data.toString('latin1', 0, 60))![1]));
      });
      return { socket, balls };
    });
    await until('the replays to begin', () => late.every(({ balls }) => balls.length > 0));
    await bowlMany(10);
    // Otherwise there was nothing going on that could have been in the way.
    expect(late.some(({ balls }) => balls.length < stored)).toBe(true);
    await until('the live balls', () => viewer.balls.length === 10);

    viewer.ballMessages.forEach(({ ball }, index) => {
      expect(viewer.arrivals[index]! - Date.parse(ball.bowledAt)).toBeLessThan(1_000);
    });
    for (const { socket, balls } of late) {
      await until('the whole history', () => balls.length >= stored + 10);
      expect(balls).toEqual(range(1, stored + 10));
      socket.terminate();
    }
  });

  it('is not held up by a client that stops reading', async () => {
    const stuck = new WebSocket(`ws://127.0.0.1:${portOf(app)}/ws?matchId=demo&since=0`);
    const received: number[] = [];
    stuck.on('message', (data: Buffer) => {
      received.push((JSON.parse(data.toString()) as { seq: number }).seq);
    });
    await new Promise((resolve) => stuck.once('open', resolve));
    stuck.pause();
    const others = await Promise.all(TRANSPORTS.map(([, connect]) => join(connect)));
    await bowlMany(60);
    for (const client of others) {
      await until('every ball', () => client.balls.length === 60, 2_000);
    }
    expect(received.length).toBeLessThan(60);

    stuck.resume();
    await until('the rest', () => received.length === 60);
    expect(received).toEqual(range(1, 60));
    stuck.terminate();
  });

  describe('protects itself', () => {
    const upgradeRequest = (path: string) =>
      [
        `GET ${path} HTTP/1.1`,
        'Host: localhost',
        'Connection: Upgrade',
        'Upgrade: websocket',
        'Sec-WebSocket-Version: 13',
        'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
        '',
        '',
      ].join('\r\n');
    /** Sends raw text and returns the first line of the answer. */
    const statusLine = (text: string) =>
      new Promise<string>((resolve, reject) => {
        const socket = connectSocket(portOf(app), '127.0.0.1', () => socket.write(text));
        socket.once('data', (data) => {
          resolve(data.toString().split('\r\n')[0]!);
          socket.destroy();
        });
        socket.once('error', reject);
      });
    const isAlive = async () =>
      (await request(app.getHttpServer()).get('/api/health')).status === 200;

    it.each([
      ['/other?matchId=demo', 404],
      ['/ws-other?matchId=demo', 404],
      ['/ws', 400],
      ['/ws?since=1', 400],
      ['/ws?matchId=demo&since=1&since=2', 400],
      ['//?matchId=demo', 400],
      ['/ws?matchId=demo&EIO=4&transport=polling', 400],
      ['/ws/?matchId=demo', 101],
    ])('answers %s with %i', async (path, status) => {
      expect(await statusLine(upgradeRequest(path))).toContain(` ${status} `);
      expect(await isAlive()).toBe(true);
    });

    it('survives clients that vanish during the handshake', async () => {
      await Promise.all(
        Array.from({ length: 40 }, async (_, index) => {
          const socket = connectSocket(portOf(app), '127.0.0.1');
          socket.on('error', () => undefined);
          await new Promise((resolve) => socket.once('connect', resolve));
          socket.write(upgradeRequest(`/ws?matchId=${index % 2 ? 'demo' : 'x'}`));
          await sleep(index % 8);
          socket.resetAndDestroy();
        }),
      );
      await bowlMany(1);
      expect(await isAlive()).toBe(true);
    });

    it('ignores what clients send, and ends the connection if it is a lot', async () => {
      const port = portOf(app);
      const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo`);
      await new Promise((resolve) => socket.once('open', resolve));
      socket.send('{"action":"start"}');
      socket.send('not json');
      await sleep(50);
      expect(socket.readyState).toBe(WebSocket.OPEN);
      expect((await history()).lastSequence).toBe(0);

      const closed = new Promise((resolve) => socket.once('close', resolve));
      socket.send('x'.repeat(100_000));
      expect(await closed).toBe(1009);
      expect(await isAlive()).toBe(true);
    });

    it('drops clients that no longer answer', async () => {
      const url = `ws://127.0.0.1:${portOf(app)}/ws?matchId=demo`;
      const [silent, healthy] = [new WebSocket(url, { autoPong: false }), new WebSocket(url)];
      await Promise.all(
        [silent, healthy].map((each) => new Promise((resolve) => each.once('open', resolve))),
      );
      // What the timer does every 25 seconds.
      const ping = () => app.get(LiveServer)['pingPlainClients']();
      ping();
      await sleep(100);
      ping();
      await until('the end', () => silent.readyState === WebSocket.CLOSED);
      expect(healthy.readyState).toBe(WebSocket.OPEN);
      healthy.terminate();
    });
  });
});
