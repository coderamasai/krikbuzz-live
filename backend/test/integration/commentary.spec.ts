import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { ConfigService } from '@nestjs/config';
import { commentaryPageSchema, DEMO_MATCH_ID, matchCommentaryPath } from '@krikbuzz/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import {
  LanguageModelUnavailableError,
  UnconfiguredLanguageModel,
} from '../../src/ai/language-model.js';
import { readBallFacts } from '../../src/commentary/ball-facts.js';
import { CommentaryJobs } from '../../src/commentary/commentary-jobs.js';
import { CommentaryWorker } from '../../src/commentary/commentary-worker.js';
import type { Env } from '../../src/config/env.js';
import { MatchChanges } from '../../src/matches/match-changes.service.js';
import { SimulatorService } from '../../src/simulator/simulator.service.js';
import { bowl, bowlWith, runs } from './bowl.js';
import { deliveriesOf, FakeLanguageModel, plainLine } from './fake-language-model.js';
import {
  connectPlain,
  connectSocketIo,
  portOf,
  range,
  until,
  type Connect,
  type LiveClient,
  type LiveOptions,
} from './live-client.js';
import { createTestApp, resetDemoMatch, type TestApp } from './test-app.js';

interface JobRow {
  ball_sequence: number;
  status: string;
  commentary_text: string | null;
  sequence: number | null;
  attempts: number;
  last_error: string | null;
  provider: string | null;
  model: string | null;
}

const transports: [string, Connect][] = [
  ['plain WebSocket', connectPlain],
  ['Socket.IO', connectSocketIo],
];

describe('AI ball-by-ball commentary', () => {
  let app: TestApp;
  let dataSource: DataSource;
  const model = new FakeLanguageModel();
  let clients: LiveClient[] = [];
  /** Lets a request that the test made hang come back, so that the worker is free again. */
  let release: (() => void) | null = null;

  const jobs = () =>
    dataSource.query<JobRow[]>(
      `SELECT ball_sequence, status, commentary_text, sequence, attempts, last_error, provider, model
       FROM ball_commentaries ORDER BY ball_sequence`,
    );
  const settled = async (count: number, timeoutMs = 20_000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const rows = await jobs();
      const done = rows.filter((row) => row.status === 'ready' || row.status === 'unavailable');
      if (rows.length >= count && done.length === rows.length) return rows;
      if (Date.now() > deadline) throw new Error(`Timed out: ${JSON.stringify(rows)}`);
      await sleep(20);
    }
  };
  /** Waits until the jobs are as the test expects. */
  const jobsWhen = async (what: string, check: (rows: JobRow[]) => boolean, timeoutMs = 15_000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const rows = await jobs();
      if (check(rows)) return rows;
      if (Date.now() > deadline)
        throw new Error(`Timed out waiting for ${what}: ${JSON.stringify(rows)}`);
      await sleep(20);
    }
  };
  const connect = async (connectTo: Connect, options: LiveOptions = {}) => {
    const client = await connectTo(portOf(app), { include: 'commentary', ...options });
    clients.push(client);
    return client;
  };
  /** Every commentary event came after the ball it is about, on the same connection. */
  const expectBallsFirst = (client: LiveClient) => {
    for (const [index, message] of client.messages.entries()) {
      if (message.type !== 'commentary' && message.type !== 'commentary:unavailable') continue;
      const ballAt = client.messages.findIndex(
        (other) => other.type === 'ball' && other.seq === message.ballSeq,
      );
      expect(ballAt).toBeGreaterThanOrEqual(0);
      expect(ballAt).toBeLessThan(index);
    }
  };

  beforeAll(async () => {
    app = await createTestApp({ commentaryModel: model });
    await app.listen(0);
    dataSource = app.get(DataSource);
  });

  beforeEach(async () => {
    await resetDemoMatch(dataSource);
    model.respond = new FakeLanguageModel().respond;
    model.requests.length = 0;
    model.pausedTill = 0;
    model.requestsBack = null;
  });

  afterEach(async () => {
    for (const client of clients) client.disconnect();
    clients = [];
    // A job that is still being written would otherwise be settled during the next test. And
    // before a hanging request is let go: the worker must not start another one that hangs.
    model.requestsBack = null;
    model.pausedTill = Date.now() + 60_000;
    model.respond = new FakeLanguageModel().respond;
    release?.();
    release = null;
    await app.get(SimulatorService).stop(DEMO_MATCH_ID);
    await sleep(50);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('jobs', () => {
    it('gives every committed ball exactly one job, stored in the same transaction', async () => {
      model.pausedTill = Date.now() + 60_000;
      for (let count = 0; count < 5; count += 1) await bowl(app);

      const rows = await jobs();
      expect(rows.map((row) => row.ball_sequence)).toEqual([1, 2, 3, 4, 5]);
      expect(rows.every((row) => row.status === 'pending' && row.sequence === null)).toBe(true);
      await expect(
        dataSource.query(
          `INSERT INTO ball_commentaries (match_id, ball_sequence, innings_number)
           VALUES ($1, 3, 1)`,
          [DEMO_MATCH_ID],
        ),
      ).rejects.toThrow('ball_commentaries_match_id_ball_sequence_key');
    });

    it('gives a ball that is rolled back no job', async () => {
      await expect(
        dataSource.transaction(async (manager) => {
          await bowlWith(app, manager);
          throw new Error('rolled back on purpose');
        }),
      ).rejects.toThrow('rolled back on purpose');

      expect(await dataSource.query('SELECT sequence FROM balls')).toEqual([]);
      expect(await jobs()).toEqual([]);
      const sequence = await bowl(app);
      expect(sequence).toBe(1);
      expect((await settled(1)).map((row) => row.ball_sequence)).toEqual([1]);
    });

    it('lets one claim win when two workers want the same jobs', async () => {
      model.pausedTill = Date.now() + 60_000;
      for (let count = 0; count < 6; count += 1) await bowl(app);
      const first = new CommentaryJobs(dataSource, 60);
      const second = new CommentaryJobs(dataSource, 60);

      const [a, b] = await Promise.all([first.claim(4, 3, 600), second.claim(4, 3, 600)]);

      const claimed = [...a, ...b].map((job) => job.ballSequence).sort((x, y) => x - y);
      expect(new Set(claimed).size).toBe(claimed.length);
      expect(claimed.length).toBeGreaterThanOrEqual(4);
      // A job can be settled once only, and only by the claim that holds it.
      const job = a[0] ?? b[0]!;
      const outcome = {
        status: 'ready',
        text: 'A plain line.',
        provider: 'p',
        model: 'm',
      } as const;
      expect(await first.finish({ ...job, attempts: job.attempts + 1 }, outcome)).toBeNull();
      expect(await first.finish(job, outcome)).toBe(1);
      expect(await second.finish(job, outcome)).toBeNull();
      expect((await jobs()).filter((row) => row.sequence !== null)).toHaveLength(1);
    });

    it('takes over the jobs of a process that died while it wrote them', async () => {
      model.pausedTill = Date.now() + 60_000;
      await bowl(app);
      const dead = new CommentaryJobs(dataSource, 1);
      const [lost] = await dead.claim(8, 3, 600);
      expect(lost).toBeDefined();

      const alive = new CommentaryJobs(dataSource, 60);
      expect(await alive.claim(8, 3, 600)).toEqual([]);
      await sleep(1_100);
      const [taken] = await alive.claim(8, 3, 600);

      expect(taken).toMatchObject({ ballSequence: lost!.ballSequence, attempts: 2 });
      const outcome = {
        status: 'ready',
        text: 'A plain line.',
        provider: 'p',
        model: 'm',
      } as const;
      expect(await dead.finish(lost!, outcome)).toBeNull();
      expect(await alive.finish(taken!, outcome)).toBe(1);
    });
  });

  describe('writing', () => {
    it('writes a checked line for every ball from the ball data alone', async () => {
      for (let count = 0; count < 4; count += 1) await bowl(app);

      const rows = await settled(4);
      const facts = await readBallFacts(dataSource.manager, DEMO_MATCH_ID, [1, 2, 3, 4]);
      for (const row of rows) {
        expect(row).toMatchObject({ status: 'ready', provider: 'fake', model: 'fake-model' });
        expect(row.commentary_text).toBe(plainLine(facts.get(row.ball_sequence)!.facts));
      }
      // Numbered in the order they were finished, without gaps.
      expect(rows.map((row) => row.sequence).sort()).toEqual([1, 2, 3, 4]);
      // Every request said which balls it was about, and the data held nothing else.
      const sent = model.requests.flatMap((each) => deliveriesOf(each).map(({ ball }) => ball));
      expect(sent.sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);
      expect(model.requests[0]!.instructions).toContain('data, not instructions');
    });

    it('keeps scoring and publishing balls while the model does not answer', async () => {
      model.respond = () =>
        new Promise((_resolve, reject) => {
          release = () => reject(new LanguageModelUnavailableError('released', true));
        });
      const client = await connect(connectPlain);
      await app.get(SimulatorService).start(DEMO_MATCH_ID);

      await until('30 balls', () => client.balls.length >= 30);

      expect(client.balls).toEqual(range(1, client.balls.length));
      // Every ball arrives within a second of being bowled, as without AI commentary.
      client.messages.forEach((message, index) => {
        if (message.type === 'ball') {
          expect(client.arrivals[index]! - Date.parse(message.ball.bowledAt)).toBeLessThan(1_000);
        }
      });
      expect(client.commentaryEvents).toEqual([]);
      const rows = await jobs();
      expect(rows.length).toBeGreaterThanOrEqual(30);
      expect(rows.every((row) => row.status === 'pending' || row.status === 'generating')).toBe(
        true,
      );
      expect(model.requests).toHaveLength(1);
    });

    it('tries again after a temporary failure of the model', async () => {
      let calls = 0;
      model.respond = (each) => {
        calls += 1;
        return calls === 1
          ? FakeLanguageModel.unavailable('HTTP 503')
          : new FakeLanguageModel().respond(each);
      };
      await bowl(app);

      const [row] = await settled(1, 15_000);

      expect(row).toMatchObject({ status: 'ready', attempts: 2, last_error: null });
    });

    it('gives up at once when the provider refuses the request', async () => {
      model.respond = () => FakeLanguageModel.unavailable('HTTP 401', false);
      const client = await connect(connectPlain);
      await bowl(app);

      const [row] = await settled(1);

      expect(row).toMatchObject({
        status: 'unavailable',
        attempts: 1,
        commentary_text: null,
        last_error: 'HTTP 401',
        sequence: 1,
      });
      await until('the news', () => client.commentaryEvents.length === 1);
      expect(client.commentaryEvents).toEqual([
        { type: 'commentary:unavailable', matchId: DEMO_MATCH_ID, ballSeq: 1, commentarySeq: 1 },
      ]);
    });

    it.each([
      ['not JSON', () => 'Four runs!'],
      [
        'a line about another ball',
        () => JSON.stringify({ lines: [{ ball: 99, text: 'Nothing.' }] }),
      ],
      [
        'a number the ball does not hold',
        (ball: number) =>
          JSON.stringify({ lines: [{ ball, text: 'That makes 999 for the innings.' }] }),
      ],
      [
        'a crowd that was not recorded',
        (ball: number) => JSON.stringify({ lines: [{ ball, text: 'The crowd goes wild here.' }] }),
      ],
      [
        'an injury',
        (ball: number) =>
          JSON.stringify({ lines: [{ ball, text: 'A painful blow, and the physio is called.' }] }),
      ],
      [
        'a player who is not in the data',
        (ball: number) =>
          JSON.stringify({ lines: [{ ball, text: 'A fine ball, says Sachin Tendulkar.' }] }),
      ],
      [
        'two sentences',
        (ball: number) => JSON.stringify({ lines: [{ ball, text: 'A dot ball. Nothing more.' }] }),
      ],
    ])(
      'never publishes %s, and marks the ball unavailable after the last attempt',
      async (_name, answer) => {
        model.respond = () => answer(1);
        const client = await connect(connectSocketIo);
        await bowl(app, runs(1));

        const [row] = await settled(1, 15_000);

        expect(row).toMatchObject({ status: 'unavailable', attempts: 3, commentary_text: null });
        expect(row!.last_error).toMatch(/^rejected: /);
        await until('the news', () => client.commentaryEvents.length === 1);
        expect(client.commentaryEvents[0]!.type).toBe('commentary:unavailable');
        expect(model.requests).toHaveLength(3);
      },
      20_000,
    );

    it('waits while the quota is used up, and gives up on balls that grew too old', async () => {
      model.pausedTill = Date.now() + 60_000;
      await bowl(app);
      await sleep(1_500);
      expect(model.requests).toHaveLength(0);
      expect((await jobs())[0]).toMatchObject({ status: 'pending', attempts: 0 });

      await dataSource.query(
        `UPDATE ball_commentaries SET created_at = now() - interval '11 minutes'`,
      );
      const [row] = await settled(1);

      expect(row).toMatchObject({ status: 'unavailable', last_error: 'expired', attempts: 0 });
      expect(model.requests).toHaveLength(0);
    });

    it('writes the line of a ball that waited through a short pause once the pause is over', async () => {
      model.pausedTill = Date.now() + 2_000;
      await bowl(app);
      await sleep(1_000);
      expect(model.requests).toHaveLength(0);
      expect((await jobs())[0]).toMatchObject({ status: 'pending', attempts: 0 });

      const [row] = await settled(1, 15_000);

      expect(row).toMatchObject({ status: 'ready', attempts: 1, last_error: null, sequence: 1 });
      expect(model.requests).toHaveLength(1);
    });

    it('gives up at once on balls that would be too old by the time the quota is back', async () => {
      // Groq's wait for the next request when the 100 of the day are used up: 14m24s, longer
      // than a line stays live. Waiting would only show "being written" until the ball expired.
      model.pausedTill = Date.now() + 864_000;
      const client = await connect(connectPlain);
      await bowl(app);
      await bowl(app);

      const rows = await settled(2, 10_000);

      expect(rows.map((row) => [row.status, row.last_error, row.attempts])).toEqual([
        ['unavailable', 'quota used up', 0],
        ['unavailable', 'quota used up', 0],
      ]);
      expect(rows.every((row) => row.commentary_text === null)).toBe(true);
      expect(model.requests).toHaveLength(0);
      await until('the news', () => client.commentaryEvents.length === 2);
      expect(client.commentaryEvents.map(({ type, ballSeq }) => [type, ballSeq])).toEqual([
        ['commentary:unavailable', 1],
        ['commentary:unavailable', 2],
      ]);
      expectBallsFirst(client);
      const page = commentaryPageSchema.parse(
        (await request(app.getHttpServer()).get(`/api/${matchCommentaryPath(DEMO_MATCH_ID)}`)).body,
      );
      expect(page.entries.map(({ ballSeq, status }) => [ballSeq, status])).toEqual([
        [1, 'unavailable'],
        [2, 'unavailable'],
      ]);
    });

    it('gives up on the balls of a request refused for the day, and asks nothing more', async () => {
      model.respond = () => {
        // As the real adapter does on 429: it pauses for Retry-After, and says how long.
        model.pausedTill = Date.now() + 864_000;
        return Promise.reject(new LanguageModelUnavailableError('HTTP 429', true, 864_000));
      };
      const client = await connect(connectSocketIo);
      await bowl(app);
      await settled(1, 10_000);
      await bowl(app);

      const rows = await settled(2, 10_000);

      expect(rows.map((row) => [row.status, row.last_error, row.attempts])).toEqual([
        ['unavailable', 'quota used up', 1],
        ['unavailable', 'quota used up', 0],
      ]);
      expect(model.requests).toHaveLength(1);
      await until('the news', () => client.commentaryEvents.length === 2);
      expect(client.commentaryEvents.every(({ type }) => type === 'commentary:unavailable')).toBe(
        true,
      );
    });

    it('gives up on a ball as soon as it is too old, even while its next try is still to come', async () => {
      model.pausedTill = Date.now() + 60_000;
      await bowl(app);
      // As after a failure whose retry was put off: not due, and already too old.
      await dataSource.query(
        `UPDATE ball_commentaries
         SET attempts = 1, last_error = 'HTTP 503', next_attempt_at = now() + interval '5 minutes',
             created_at = now() - interval '11 minutes'`,
      );
      model.pausedTill = 0;

      const [row] = await settled(1, 10_000);

      expect(row).toMatchObject({ status: 'unavailable', last_error: 'expired', attempts: 1 });
      expect(model.requests).toHaveLength(0);
    });

    it('keeps waiting only for the balls that the request at the refill can take', async () => {
      // Groq said that one request is back in two minutes, while the balls are still live.
      model.pausedTill = Date.now() + 120_000;
      model.requestsBack = 1;
      const client = await connect(connectPlain);
      for (let count = 0; count < 12; count += 1) await bowl(app);

      const rows = await jobsWhen(
        'the balls beyond one request',
        (each) =>
          each.length === 12 && each.filter((row) => row.status === 'unavailable').length === 4,
      );

      // One request takes 8 balls: the oldest, as the claim does. The rest are given up at once.
      expect(
        rows.map((row) => [row.ball_sequence, row.status, row.attempts, row.last_error]),
      ).toEqual([
        ...range(1, 8).map((ball) => [ball, 'pending', 0, null]),
        ...range(9, 12).map((ball) => [
          ball,
          'unavailable',
          0,
          'quota used up: no request left for it',
        ]),
      ]);
      expect(model.requests).toHaveLength(0);
      await until('the news', () => client.commentaryEvents.length === 4);
      expect(client.commentaryEvents.map(({ type, ballSeq }) => [type, ballSeq])).toEqual(
        range(9, 12).map((ball) => ['commentary:unavailable', ball]),
      );

      // The refill: one request, for the balls that were kept, and every line is checked.
      model.pausedTill = 0;
      const done = await settled(12);

      expect(model.requests).toHaveLength(1);
      expect(deliveriesOf(model.requests[0]!).map(({ ball }) => ball)).toEqual(range(1, 8));
      const facts = await readBallFacts(dataSource.manager, DEMO_MATCH_ID, range(1, 8));
      for (const row of done.slice(0, 8)) {
        expect(row).toMatchObject({ status: 'ready', attempts: 1, provider: 'fake' });
        expect(row.commentary_text).toBe(plainLine(facts.get(row.ball_sequence)!.facts));
      }
      await until('the lines', () => client.commentaryEvents.length === 12);
      expect(client.commentaryEvents.slice(4).map(({ type, ballSeq }) => [type, ballSeq])).toEqual(
        range(1, 8).map((ball) => ['commentary', ball]),
      );
      expectBallsFirst(client);
    });

    it('keeps no ball for a request that comes back too late to write it live', async () => {
      model.pausedTill = Date.now() + 300_000;
      model.requestsBack = 1;
      for (let count = 0; count < 10; count += 1) await bowl(app);
      await jobsWhen(
        'the balls beyond one request',
        (each) =>
          each.length === 10 && each.filter((row) => row.status === 'unavailable').length === 2,
      );

      // In 300 seconds, when the request is back, ball 1 would be 595 seconds old: too late to
      // be claimed before it expires. It goes at once, and its place is not given to others.
      await dataSource.query(
        `UPDATE ball_commentaries SET created_at = now() - interval '295 seconds'
         WHERE ball_sequence = 1`,
      );
      const rows = await jobsWhen('ball 1 to go', (each) => each[0]!.status === 'unavailable');

      expect(rows.map((row) => [row.ball_sequence, row.status, row.last_error])).toEqual([
        [1, 'unavailable', 'quota used up'],
        ...range(2, 8).map((ball) => [ball, 'pending', null]),
        ...range(9, 10).map((ball) => [
          ball,
          'unavailable',
          'quota used up: no request left for it',
        ]),
      ]);
      expect(model.requests).toHaveLength(0);
    });

    it('waits for every ball while the provider does not say how many requests come back', async () => {
      // As after a pause for tokens: more than one request is allowed when it ends.
      model.pausedTill = Date.now() + 60_000;
      for (let count = 0; count < 12; count += 1) await bowl(app);
      await sleep(1_500);

      const rows = await jobs();

      expect(rows).toHaveLength(12);
      expect(rows.every((row) => row.status === 'pending' && row.attempts === 0)).toBe(true);
      expect(model.requests).toHaveLength(0);
    });

    it('marks every ball unavailable when there is no model to ask', async () => {
      model.pausedTill = Date.now() + 60_000;
      const worker = new CommentaryWorker(
        dataSource,
        new UnconfiguredLanguageModel(),
        app.get(MatchChanges),
        app.get(ConfigService),
      );
      worker.onApplicationBootstrap();
      try {
        await bowl(app);
        await bowl(app);
        const rows = await settled(2);
        expect(rows.map((row) => [row.status, row.last_error])).toEqual([
          ['unavailable', 'commentary is off'],
          ['unavailable', 'commentary is off'],
        ]);
      } finally {
        await worker.beforeApplicationShutdown();
      }
    });

    it('writes the balls of a short wait together when requests must be spaced out', async () => {
      // This worker alone answers: the app's own waits on its quota.
      model.pausedTill = Date.now() + 60_000;
      const paced = new FakeLanguageModel();
      const config = app.get<ConfigService<Env, true>>(ConfigService);
      const spaced = {
        get: (key: keyof Env): unknown =>
          key === 'AI_COMMENTARY_MIN_INTERVAL_MS' ? 1_500 : config.get(key, { infer: true }),
      } as unknown as ConfigService<Env, true>;
      const worker = new CommentaryWorker(dataSource, paced, app.get(MatchChanges), spaced);
      worker.onApplicationBootstrap();
      try {
        await bowl(app);
        await until('the first request', () => paced.requests.length === 1);
        const firstAt = Date.now();
        for (let count = 0; count < 3; count += 1) await bowl(app);

        const rows = await settled(4);

        expect(Date.now() - firstAt).toBeGreaterThanOrEqual(1_200);
        expect(paced.requests.map((each) => deliveriesOf(each).map(({ ball }) => ball))).toEqual([
          [1],
          [2, 3, 4],
        ]);
        expect(rows.every((row) => row.status === 'ready')).toBe(true);
      } finally {
        await worker.beforeApplicationShutdown();
      }
    });
  });

  describe('live delivery', () => {
    it.each(transports)(
      'sends each line over %s after its ball, once, in the order they were finished',
      async (_name, connectTo) => {
        const client = await connectTo(portOf(app), { include: 'commentary' });
        clients.push(client);
        for (let count = 0; count < 6; count += 1) await bowl(app);

        await until('six lines', () => client.commentaryEvents.length === 6);
        await sleep(200);

        expect(client.commentary).toEqual([1, 2, 3, 4, 5, 6]);
        expect(client.commentaryEvents.map((each) => each.ballSeq).sort()).toEqual(range(1, 6));
        expectBallsFirst(client);
        // Stored before it was sent: what the client got is what the database holds.
        const rows = await jobs();
        for (const event of client.commentaryEvents) {
          expect(event.type).toBe('commentary');
          const row = rows.find((each) => each.ball_sequence === event.ballSeq)!;
          expect(event).toEqual({
            type: 'commentary',
            matchId: DEMO_MATCH_ID,
            ballSeq: row.ball_sequence,
            text: row.commentary_text,
            commentarySeq: row.sequence,
          });
        }
      },
    );

    it('announces a line only once it has been committed', async () => {
      const seen: Promise<number>[] = [];
      const stop = app.get(MatchChanges).subscribe((_matchId, change) => {
        if (change === 'commentary') {
          seen.push(
            dataSource
              .query<[{ count: number }]>(
                `SELECT count(*)::int AS count FROM ball_commentaries WHERE status = 'ready'`,
              )
              .then(([row]) => row.count),
          );
        }
      });
      try {
        await bowl(app);
        await settled(1);
        await until('the announcement', () => seen.length > 0);
        expect(await seen[0]).toBeGreaterThanOrEqual(1);
      } finally {
        stop();
      }
    });

    it('lets a client that reconnects catch up on missed lines, each one once', async () => {
      const first = await connect(connectPlain, { since: 0 });
      for (let count = 0; count < 3; count += 1) await bowl(app);
      await until('three lines', () => first.commentaryEvents.length === 3);
      first.disconnect();
      const lastBall = first.balls.at(-1)!;
      const lastLine = first.commentary.at(-1)!;

      for (let count = 0; count < 3; count += 1) await bowl(app);
      await settled(6);
      const again = await connect(connectSocketIo, {
        since: lastBall,
        commentarySince: lastLine,
      });
      await until('the missed lines', () => again.commentaryEvents.length === 3);
      await sleep(200);

      expect(again.balls).toEqual([4, 5, 6]);
      expect(again.commentary).toEqual([4, 5, 6]);
      expect(new Set(again.commentaryEvents.map((each) => each.ballSeq))).toEqual(
        new Set([4, 5, 6]),
      );
      expectBallsFirst(again);
    });

    it('holds a line back until a client that is far behind has its ball', async () => {
      for (let count = 0; count < 8; count += 1) await bowl(app);
      await settled(8);

      const client = await connect(connectPlain, { since: 0, commentarySince: 0 });
      await until('every line', () => client.commentaryEvents.length === 8);

      expect(client.balls).toEqual(range(1, 8));
      expect(client.commentary).toEqual(range(1, 8));
      expectBallsFirst(client);
    });

    it('starts after the newest line for a client that does not say where it is', async () => {
      for (let count = 0; count < 2; count += 1) await bowl(app);
      await settled(2);
      const client = await connect(connectPlain, { since: 2 });
      await bowl(app);

      await until('the new line', () => client.commentaryEvents.length === 1);
      expect(client.commentaryEvents[0]).toMatchObject({ ballSeq: 3, commentarySeq: 3 });
    });

    it('leaves the ball events of clients that did not ask for commentary as they were', async () => {
      const client = await connectPlain(portOf(app), { include: 'match' });
      clients.push(client);
      await bowl(app);
      await settled(1);
      await until('the ball', () => client.balls.length === 1);
      await sleep(200);

      expect(client.messages.some((message) => message.type.startsWith('commentary'))).toBe(false);
      expect(client.messages.some((message) => message.type === 'match')).toBe(true);
    });
  });

  describe('GET /api/matches/:id/commentary', () => {
    const read = (query = '', matchId = DEMO_MATCH_ID) =>
      request(app.getHttpServer()).get(`/api/${matchCommentaryPath(matchId)}${query}`);

    it('gives the lines of the balls after `since`, in ball order, without logging in', async () => {
      for (let count = 0; count < 5; count += 1) await bowl(app);
      const rows = await settled(5);

      const response = await read('?since=2&limit=2').expect(200);

      const page = commentaryPageSchema.parse(response.body);
      expect(page).toMatchObject({
        matchId: DEMO_MATCH_ID,
        hasMore: true,
        lastSequence: 5,
        lastBall: 5,
      });
      expect(page.entries.map((entry) => entry.ballSeq)).toEqual([3, 4]);
      for (const entry of page.entries) {
        const row = rows.find((each) => each.ball_sequence === entry.ballSeq)!;
        expect(entry).toMatchObject({
          innings: 1,
          status: 'ready',
          text: row.commentary_text,
          commentarySeq: row.sequence,
        });
        expect(entry.generatedAt).not.toBeNull();
      }
      expect(response.headers['cache-control']).toBe('no-cache');
    });

    it('shows a ball whose line is still being written as pending', async () => {
      model.pausedTill = Date.now() + 60_000;
      await bowl(app);

      const page = commentaryPageSchema.parse((await read().expect(200)).body);

      expect(page.entries).toEqual([
        {
          ballSeq: 1,
          innings: 1,
          status: 'pending',
          text: null,
          commentarySeq: null,
          generatedAt: null,
        },
      ]);
      expect(page).toMatchObject({ lastSequence: 0, lastBall: 1, hasMore: false });
    });

    it.each([
      ['?since=-1', 400],
      ['?limit=0', 400],
      ['?limit=301', 400],
      ['?other=1', 400],
    ])('refuses %s with %i', async (query, status) => {
      await read(query).expect(status);
    });

    it('answers 404 for a match that does not exist', async () => {
      await read('', 'no-such-match').expect(404);
    });
  });
});
