import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import {
  leaderboardSchema,
  ownPredictionsSchema,
  type LiveMessage,
  type PredictionMessage,
} from '@krikbuzz/shared';
import { DataSource } from 'typeorm';
import { MatchChanges } from '../../src/matches/match-changes.service.js';
import { bowl, bowlAll, bowlOver, bowlWith, dot, runs, wicket } from './bowl.js';
import { createFans, getLeaderboard, getOwn, predict, send, type Fan } from './fans.js';
import {
  connectPlain,
  connectSocketIo,
  portOf,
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

type OfType<T extends LiveMessage['type']> = Extract<LiveMessage, { type: T }>;

describe('live predictions', () => {
  let app: TestApp;
  /** A second server on the same database. Nobody tells it about anything. */
  let otherServer: TestApp;
  let dataSource: DataSource;
  let asha: Fan;
  let ravi: Fan;
  let clients: LiveClient[] = [];

  const join = async (
    connect: Connect,
    options: LiveOptions = {},
    server = app,
  ): Promise<LiveClient> => {
    const client = await connect(portOf(server), { include: 'predictions', ...options });
    clients.push(client);
    return client;
  };
  const news = (client: LiveClient) =>
    client.messages.filter((message): message is PredictionMessage => message.type !== 'ball');
  /** What a client was told, in short. */
  const story = (client: LiveClient) =>
    news(client).map((message) => {
      switch (message.type) {
        case 'prediction:submitted':
          return `submitted ${message.prediction.over} ${message.prediction.bucket}`;
        case 'prediction:locked':
          return `locked ${message.over}`;
        case 'prediction:scored':
          return `${message.status} ${message.over}: ${message.actualRuns}, own ${message.prediction?.points}`;
        case 'leaderboard:updated':
          return `leaderboard of ${message.leaderboard.total}, own rank ${message.standing?.rank}`;
      }
    });
  const ofType = <T extends LiveMessage['type']>(client: LiveClient, type: T) =>
    client.messages.filter((message): message is OfType<T> => message.type === type);
  /** Long enough for a message that should not arrive to arrive after all. */
  const settle = () => sleep(700);

  beforeAll(async () => {
    app = await createTestApp();
    await app.listen(0);
    otherServer = await createTestApp({ keepData: true });
    await otherServer.listen(0);
    dataSource = app.get(DataSource);
  });

  beforeEach(async () => {
    await resetDemoMatch(dataSource);
    [asha, ravi] = (await createFans(app, 'Asha', 'Ravi')) as [Fan, Fan];
  });

  afterEach(() => {
    for (const client of clients) client.disconnect();
    clients = [];
  });

  afterAll(async () => {
    await otherServer?.close();
    await app?.close();
  });

  describe.each(TRANSPORTS)('through %s', (_name, connect) => {
    it('tells the story of an over, to everybody their own part of it', async () => {
      const hers = await join(connect, { token: asha.token });
      const his = await join(connect, { token: ravi.token });
      const guest = await join(connect);

      const stored = await predict(app, asha, 0, '6-10');
      await predict(app, ravi, 0, '0-5');
      await bowlOver(app, 4);
      await until('the leaderboard', () =>
        [hers, his, guest].every((client) => ofType(client, 'leaderboard:updated').length > 0),
      );
      await settle();

      expect(story(hers)).toEqual([
        'submitted 0 6-10',
        'locked 0',
        'scored 0: 4, own 3',
        'leaderboard of 2, own rank 2',
      ]);
      expect(story(his)).toEqual([
        'submitted 0 0-5',
        'locked 0',
        'scored 0: 4, own 10',
        'leaderboard of 2, own rank 1',
      ]);
      expect(story(guest)).toEqual([
        'locked 0',
        'scored 0: 4, own undefined',
        'leaderboard of 2, own rank undefined',
      ]);

      // The messages say what the REST API says.
      const own = ownPredictionsSchema.parse((await getOwn(app, asha)).body);
      expect(ofType(hers, 'prediction:submitted')[0]!.prediction).toEqual(stored);
      expect(ofType(hers, 'prediction:scored')[0]!.prediction).toEqual(own.predictions[0]);
      const [update] = ofType(hers, 'leaderboard:updated');
      expect(update!.standing).toEqual(own.standing);
      expect(update!.leaderboard).toEqual(
        leaderboardSchema.parse((await getLeaderboard(app)).body),
      );
      // Nobody learns from the connection what others have predicted.
      expect(JSON.stringify(guest.messages)).not.toContain('"bucket"');
      expect(JSON.stringify(his.messages)).not.toContain('6-10');
      // And the balls came as always.
      expect(guest.balls).toEqual([1, 2, 3, 4, 5, 6]);
    });

    it('sends nothing but balls to a client that does not ask', async () => {
      const client = await join(connect, { include: undefined, token: asha.token });
      const both = await join(connect, { include: 'match,predictions', token: asha.token });
      await predict(app, asha, 0);
      await bowlOver(app, 4);
      await until('everything', () => ofType(both, 'leaderboard:updated').length > 0);
      await settle();

      expect(new Set(client.messages.map(({ type }) => type))).toEqual(new Set(['ball']));
      expect(client.balls).toEqual([1, 2, 3, 4, 5, 6]);
      expect(ofType(both, 'match').at(-1)!.match.lastSequence).toBe(6);
      expect(ofType(both, 'prediction:scored')).toHaveLength(1);
    });
  });

  it('refuses a topic that does not exist', async () => {
    // `chat` was the example until the fan chat made it a topic.
    for (const include of ['comments', 'match,comments', 'Chat', 'predictions,', '']) {
      await expect(join(connectPlain, { include })).rejects.toBeInstanceOf(RefusedError);
    }
  });

  it('tells every connection of a user about a prediction', async () => {
    const phone = await join(connectSocketIo, { token: asha.token });
    const laptop = await join(connectPlain, { token: asha.token }, otherServer);
    await predict(app, asha, 3, '11+');

    await until('both', () => [phone, laptop].every((client) => story(client).length > 0));
    await settle();
    expect(story(phone)).toEqual(['submitted 3 11+']);
    expect(story(laptop)).toEqual(['submitted 3 11+']);
  });

  it('says nothing about a prediction that was refused', async () => {
    await predict(app, asha, 0, '0-5');
    const client = await join(connectPlain, { token: asha.token });
    expect((await send(app, asha, { innings: 1, over: 0, bucket: '11+' })).status).toBe(409);
    expect((await send(app, asha, { innings: 1, over: 99, bucket: '11+' })).status).toBe(400);
    await settle();
    // What happened before the connection is for the REST API to tell.
    expect(story(client)).toEqual([]);
  });

  it('says nothing before the ball has been committed, and nothing if it never is', async () => {
    await predict(app, asha, 0);
    const client = await join(connectPlain, { token: asha.token });
    const runner = dataSource.createQueryRunner();
    try {
      await runner.startTransaction();
      await bowlWith(app, runner.manager, dot);
      app.get(MatchChanges).announce('demo');
      await settle();
      expect(client.messages).toEqual([]);
      await runner.rollbackTransaction();
      app.get(MatchChanges).announce('demo');
      await settle();
      expect(client.messages).toEqual([]);
    } finally {
      await runner.release();
    }

    await bowl(app, dot);
    await until('the lock', () => story(client).length > 0);
    expect(story(client)).toEqual(['locked 0']);
  });

  it('sends each event once, however often the match is announced', async () => {
    const watching = await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        join(TRANSPORTS[index % 2]![1], { token: index % 3 ? asha.token : undefined }),
      ),
    );
    const announcing = setInterval(() => {
      app.get(MatchChanges).announce('demo');
      app.get(MatchChanges).announce('demo', 'predictions');
    }, 2);
    try {
      for (let over = 0; over < 4; over += 1) {
        await predict(app, asha, over, '0-5');
        await bowlOver(app, 0);
      }
      await until('all of it', () =>
        watching.every((client) => ofType(client, 'prediction:scored').length === 4),
      );
      await settle();
    } finally {
      clearInterval(announcing);
    }

    for (const client of watching) {
      const isGuest = ofType(client, 'prediction:submitted').length === 0;
      const told = story(client).filter((line) => !line.startsWith('leaderboard'));
      expect(told).toEqual(
        [0, 1, 2, 3].flatMap((over) => [
          ...(isGuest ? [] : [`submitted ${over} 0-5`]),
          `locked ${over}`,
          `scored ${over}: 0, own ${isGuest ? undefined : 10}`,
        ]),
      );
      // Several overs may share an update, but the last one tells the final score.
      const [last] = ofType(client, 'leaderboard:updated').slice(-1);
      expect(last!.leaderboard.entries).toMatchObject([{ totalPoints: 40, totalPredictions: 4 }]);
    }
  });

  it('reaches clients of a server that was told nothing, in the same order', async () => {
    const client = await join(connectSocketIo, { token: asha.token }, otherServer);
    await predict(app, asha, 0, '0-5');
    await bowlOver(app, 2);
    await until('the leaderboard', () => ofType(client, 'leaderboard:updated').length > 0);

    expect(story(client)).toEqual([
      'submitted 0 0-5',
      'locked 0',
      'scored 0: 2, own 10',
      'leaderboard of 1, own rank 1',
    ]);
  });

  it('tells about overs that end without a result', async () => {
    await predict(app, asha, 1);
    await predict(app, asha, 8);
    await predict(app, ravi, 8);
    const client = await join(connectPlain, { token: asha.token });
    await bowlAll(app, [...Array.from({ length: 10 }, () => wicket), runs(1)]);
    await until('the end', () => ofType(client, 'prediction:scored').length >= 2);
    await settle();

    expect(story(client)).toEqual(['locked 1', 'void 1: null, own null', 'void 8: null, own null']);
    expect(ofType(client, 'prediction:scored')[1]!.prediction!.status).toBe('void');
  });

  it('keeps no event longer than an hour', async () => {
    await predict(app, asha, 0);
    await bowl(app, dot);
    await dataSource.query(
      `UPDATE prediction_events SET created_at = now() - interval '2 hours' WHERE type = 'submitted'`,
    );
    await bowlAll(app, [dot, dot, dot, dot, dot, dot]);

    const types = await dataSource.query<object[]>(
      'SELECT type FROM prediction_events ORDER BY id',
    );
    expect(types).toEqual([{ type: 'locked' }, { type: 'scored' }]);
  });
});
