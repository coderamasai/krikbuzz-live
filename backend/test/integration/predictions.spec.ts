import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import {
  ownPredictionsSchema,
  predictionSchema,
  RUNS_BUCKETS,
  type Prediction,
  type RunsBucket,
} from '@krikbuzz/shared';
import request from 'supertest';
import { DataSource, type QueryRunner } from 'typeorm';
import { MatchScorer } from '../../src/matches/match-scorer.service.js';
import { SUBMISSIONS_PER_MINUTE } from '../../src/predictions/predictions.service.js';
import { settlePredictions } from '../../src/predictions/settle-predictions.js';
import { bowl, bowlAll, bowlOver, bowlWith, dot, PLAIN, runs, wicket, wide } from './bowl.js';
import { createFans, getOwn, predict, send, type Fan } from './fans.js';
import { createTestApp, resetDemoMatch, type TestApp } from './test-app.js';

const wickets = (count: number) => Array.from({ length: count }, () => wicket);

describe('predictions', () => {
  let app: TestApp;
  let dataSource: DataSource;
  let fan: Fan;
  let other: Fan;

  const messageOf = ({ body }: request.Response) => (body as { message: unknown }).message;
  const own = async (who = fan): Promise<Prediction[]> =>
    ownPredictionsSchema.parse((await getOwn(app, who)).body).predictions;
  const results = async (who = fan) =>
    (await own(who)).map(({ innings, over, status, actualRuns, points }) => ({
      innings,
      over,
      status,
      actualRuns,
      points,
    }));
  const count = async (table: string): Promise<number> => {
    const [row] = await dataSource.query<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM ${table}`,
    );
    return row!.count;
  };
  const matchStatus = async () => {
    const [match] = await dataSource.query<{ status: string; round: number }[]>(
      `SELECT status, round FROM matches WHERE id = 'demo'`,
    );
    return match!;
  };
  /** Predictions that refer to an innings with another number or of another round. */
  const misplaced = () =>
    dataSource.query<object[]>(`
      SELECT 1 FROM predictions JOIN innings ON innings.id = innings_id
      WHERE innings.number <> innings_number OR innings.round <> predictions.round`);
  /** Bowls out the side batting first without a run, and then wins the chase with one. */
  const finishGame = () => bowlAll(app, [...wickets(10), runs(1)]);
  /** Runs `work` while a transaction is open that the test decides about. */
  const withOpenTransaction = async (work: (runner: QueryRunner) => Promise<void>) => {
    const runner = dataSource.createQueryRunner();
    await runner.startTransaction();
    try {
      await work(runner);
    } finally {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      await runner.release();
    }
  };

  beforeAll(async () => {
    app = await createTestApp();
    // One listener for all requests. Otherwise each request would open its own.
    await app.listen(0);
    dataSource = app.get(DataSource);
  });

  beforeEach(async () => {
    await resetDemoMatch(dataSource);
    // New ones for each test, because their submissions are counted.
    [fan, other] = (await createFans(app, 'Asha', 'Ravi')) as [Fan, Fan];
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('submitting', () => {
    it.each(RUNS_BUCKETS)('stores a prediction of %s', async (bucket) => {
      await bowl(app);
      const response = await send(app, fan, { innings: 1, over: 5, bucket });

      expect(response.status).toBe(201);
      const prediction = predictionSchema.parse(response.body);
      // Also fails when the response has a field that the contract does not name.
      expect(response.body).toEqual(prediction);
      expect(prediction).toMatchObject({
        matchId: 'demo',
        round: 1,
        innings: 1,
        over: 5,
        bucket,
        status: 'submitted',
        actualRuns: null,
        actualBucket: null,
        points: null,
        scoredAt: null,
      });
      expect(await own()).toEqual([prediction]);
      const [row] = await dataSource.query<object[]>(
        `SELECT user_id, innings_id = (SELECT id FROM innings) AS has_innings FROM predictions`,
      );
      expect(row).toEqual({ user_id: fan.id, has_innings: true });
    });

    it('accepts one prediction for each over, and keeps the first', async () => {
      // The second innings opens with the first ball.
      await bowl(app);
      await predict(app, fan, 5, '0-5');
      const again = await send(app, fan, { innings: 1, over: 5, bucket: '11+' });

      expect(again.status).toBe(409);
      expect(messageOf(again)).toBe('You have already predicted this over');
      expect(await own()).toMatchObject([{ over: 5, bucket: '0-5' }]);

      await predict(app, fan, 6);
      await predict(app, fan, 5, '0-5', 2);
      await predict(app, other, 5, '11+');
      expect(await count('predictions')).toBe(4);
    });

    it('stores one of many requests for the same over that arrive together', async () => {
      const responses = await Promise.all(
        Array.from({ length: 30 }, (_, index) =>
          send(app, fan, { innings: 1, over: 3, bucket: RUNS_BUCKETS[index % 3] }),
        ),
      );

      const accepted = responses.filter(({ status }) => status === 201);
      expect(accepted).toHaveLength(1);
      expect(responses.filter(({ status }) => status === 409)).toHaveLength(29);
      expect(await own()).toEqual([accepted[0]!.body]);
    });

    it('stores the predictions of many users that arrive together', async () => {
      const fans = await createFans(app, ...Array.from({ length: 60 }, (_, index) => `F${index}`));
      const responses = await Promise.all(
        fans.map((each) => send(app, each, { innings: 1, over: 2, bucket: '6-10' })),
      );

      expect(new Set(responses.map(({ status }) => status))).toEqual(new Set([201]));
      expect(await count('predictions')).toBe(60);
      expect(await count('prediction_events')).toBe(60);
    });

    it.each([
      ['innings 0', { innings: 0 }],
      ['a third innings', { innings: 3 }],
      ['an innings that no match has', { innings: 9 }],
      ['an innings as text', { innings: '1' }],
      ['no innings', { innings: undefined }],
      ['a negative over', { over: -1 }],
      ['an over after the last one', { over: 20 }],
      ['half an over', { over: 1.5 }],
      ['no over', { over: undefined }],
      ['an unknown bucket', { bucket: '7-9' }],
      ['a bucket with another dash', { bucket: '0–5' }],
      ['no bucket', { bucket: undefined }],
      ['points', { points: 10 }],
      ['a user', { userId: '00000000-0000-4000-8000-000000000001' }],
      ['a time', { createdAt: '2020-01-01T00:00:00.000Z' }],
      ['a result', { status: 'scored' }],
    ])('rejects %s', async (_name, change) => {
      const response = await send(app, fan, { innings: 1, over: 5, bucket: '0-5', ...change });

      expect(response.status).toBe(400);
      expect(messageOf(response)).toEqual([expect.any(String)]);
      expect(await count('predictions')).toBe(0);
      expect(await count('prediction_events')).toBe(0);
    });

    it('knows which matches exist, and which can be predicted', async () => {
      const body = { innings: 1, over: 5, bucket: '0-5' };
      expect((await send(app, fan, body, 'unknown')).status).toBe(404);
      expect((await getOwn(app, fan, '', 'unknown')).status).toBe(404);
      await dataSource.query(`
        INSERT INTO matches (id, format, competition, venue, home_team_id, away_team_id)
        SELECT 'long', 'test', competition, venue, home_team_id, away_team_id
        FROM matches WHERE id = 'demo'`);
      try {
        expect((await send(app, fan, body, 'long')).status).toBe(409);
      } finally {
        await dataSource.query(`DELETE FROM matches WHERE id = 'long'`);
      }
    });

    it('is for fans who are logged in', async () => {
      const [admin, disabled] = (await createFans(app, 'Admin', 'Gone')) as [Fan, Fan];
      await dataSource.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [admin.id]);
      await dataSource.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [disabled.id]);
      const body = { innings: 1, over: 5, bucket: '0-5' };
      const path = '/api/matches/demo/predictions';

      expect((await request(app.getHttpServer()).post(path).send(body)).status).toBe(401);
      expect((await request(app.getHttpServer()).get(`${path}/me`)).status).toBe(401);
      for (const [who, status] of [
        [{ token: 'made.up.token' }, 401],
        [disabled, 401],
        [admin, 403],
      ] as const) {
        expect((await send(app, who, body)).status).toBe(status);
        expect((await getOwn(app, who)).status).toBe(status);
      }
      expect(await count('predictions')).toBe(0);
    });

    it('limits how often each user can try', async () => {
      const statuses = await Promise.all(
        Array.from({ length: SUBMISSIONS_PER_MINUTE }, async (_, index) => {
          const body = { innings: 1, over: index % 20, bucket: '0-5' };
          return (await send(app, fan, body)).status;
        }),
      );
      expect(statuses.filter((status) => status === 201)).toHaveLength(20);
      expect(statuses).not.toContain(429);

      const refused = await send(app, fan, { innings: 2, over: 1, bucket: '0-5' });
      expect(refused.status).toBe(429);
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
      await predict(app, other, 1);
    });
  });

  describe('locking', () => {
    const late = (over: number, innings = 1) => send(app, fan, { innings, over, bucket: '0-5' });

    it('closes an over with its first ball, and leaves the next one open', async () => {
      await predict(app, other, 1);
      await bowlOver(app, 4);
      // The first over is complete, and the second has not started.
      await predict(app, fan, 1);
      await bowl(app, dot);

      const response = await late(1);
      expect(response.status).toBe(409);
      expect(messageOf(response)).toBe('This over has started, so predictions for it are closed');
      expect((await late(0)).status).toBe(409);
      await predict(app, fan, 2);
      expect(await results()).toMatchObject([
        { over: 2, status: 'submitted' },
        { over: 1, status: 'locked' },
      ]);
      expect(await results(other)).toMatchObject([{ over: 1, status: 'locked' }]);
    });

    it('closes an over that starts with a wide, which the totals do not show', async () => {
      await predict(app, other, 1);
      await bowlOver(app, 0);
      await bowl(app, wide);

      const [innings] = await dataSource.query<object[]>('SELECT legal_balls FROM innings');
      expect(innings).toEqual({ legal_balls: 6 });
      expect((await late(1)).status).toBe(409);
      expect(await results(other)).toMatchObject([{ status: 'locked' }]);
    });

    const firstBalls = [
      ['of a match', 1, 1, async () => {}],
      ['of the next game', 2, 12, finishGame],
    ] as const;

    it.each(firstBalls)(
      'waits for the first ball %s while it is recorded, and is refused once it is',
      async (_, _round, _sequence, before) => {
        await before();
        await withOpenTransaction(async (runner) => {
          await bowlWith(app, runner.manager, dot);
          const submission = late(0).then((response) => response.status);
          await expect(Promise.race([submission, sleep(300, 'waiting')])).resolves.toBe('waiting');
          await runner.commitTransaction();
          expect(await submission).toBe(409);
        });
        expect(await count('predictions')).toBe(0);
      },
    );

    it.each(firstBalls)(
      'takes the first over %s if its first ball is rolled back',
      async (_, round, _sequence, before) => {
        await before();
        await withOpenTransaction(async (runner) => {
          await bowlWith(app, runner.manager, dot);
          const submission = late(0).then((response) => response.status);
          await sleep(100);
          await runner.rollbackTransaction();
          expect(await submission).toBe(201);
        });
        await bowl(app, dot);
        expect(await own()).toMatchObject([{ round, innings: 1, over: 0, status: 'locked' }]);
      },
    );

    it.each(firstBalls)(
      'makes the first ball %s wait for a submission that came first',
      async (_, round, sequence, before) => {
        await before();
        await withOpenTransaction(async (runner) => {
          const { manager } = runner;
          await app.get(MatchScorer).lock(manager, 'demo');
          await manager.query(
            `INSERT INTO predictions
               (user_id, match_id, round, innings_number, over_number, predicted_bucket)
             VALUES ($1, 'demo', $2, 1, 0, '0-5')`,
            [fan.id, round],
          );
          const ball = bowl(app, dot);
          await expect(Promise.race([ball, sleep(300, 'waiting')])).resolves.toBe('waiting');
          await manager.query(
            `UPDATE predictions SET created_at = clock_timestamp() WHERE user_id = $1`,
            [fan.id],
          );
          await runner.commitTransaction();
          expect(await ball).toBe(sequence);
        });
        // The stored times tell the same story as the lock, although the ball was asked for first.
        const [times] = await dataSource.query<{ fits: boolean }[]>(`
          SELECT bowled_at > predictions.created_at AS fits
          FROM predictions JOIN balls USING (innings_id, over_number)`);
        expect(times).toEqual({ fits: true });
        expect(await own()).toMatchObject([{ round, innings: 1, over: 0, status: 'locked' }]);
      },
    );

    it('never disagrees with the balls, however closely they arrive', async () => {
      const fans = await createFans(app, ...Array.from({ length: 24 }, (_, index) => `R${index}`));
      const accepted: string[] = [];
      let refused = 0;
      for (let over = 0; over < 12; over += 1) {
        const before = accepted.length;
        let settled = 0;
        const submissions = fans.map(async (each) => {
          const response = await send(app, each, { innings: 1, over, bucket: '0-5' });
          settled += 1;
          if (response.status === 201) accepted.push(predictionSchema.parse(response.body).id);
          return response;
        });
        // Another moment in each over: at once, or after some have been accepted.
        while (accepted.length < before + over && settled < fans.length) await sleep(1);
        await bowl(app, dot);
        const others = (await Promise.all(submissions)).filter(({ status }) => status !== 201);
        for (const { status } of others) expect(status).toBe(409);
        refused += others.length;
        await bowlAll(app, [dot, dot, dot, dot, dot]);
      }

      expect(accepted.length).toBeGreaterThan(0);
      expect(refused).toBeGreaterThan(0);
      expect(accepted.length + refused).toBe(12 * 24);
      const rows = await dataSource.query<{ id: string; status: string }[]>(
        'SELECT id, status FROM predictions',
      );
      expect(rows.map(({ id }) => id).sort()).toEqual(accepted.sort());
      expect(new Set(rows.map(({ status }) => status))).toEqual(new Set(['scored']));
      // Every submission was committed before the over was locked.
      const wrong = await dataSource.query<object[]>(`
        SELECT 1 FROM prediction_events AS submitted
        JOIN prediction_events AS locked USING (match_id, round, innings_number, over_number)
        WHERE submitted.type = 'submitted' AND locked.type = 'locked' AND submitted.id > locked.id`);
      expect(wrong).toEqual([]);
      const late = await dataSource.query<object[]>(`
        SELECT 1 FROM predictions
        WHERE created_at >= (SELECT min(bowled_at) FROM balls
          WHERE balls.innings_id = predictions.innings_id
            AND balls.over_number = predictions.over_number)`);
      expect(late).toEqual([]);
    });
  });

  describe('the first over of an innings or a game', () => {
    const late = (over: number, innings = 1) => send(app, fan, { innings, over, bucket: '0-5' });
    const unlinked = () => count('predictions WHERE innings_id IS NULL');
    const outcomes = async (who = fan) =>
      (await own(who)).map(({ round, innings, over, status, points }) => [
        round,
        innings,
        over,
        status,
        points,
      ]);

    it('is open until the first ball of the match, and is scored once', async () => {
      expect(await predict(app, fan, 0, '6-10')).toMatchObject({
        round: 1,
        innings: 1,
        over: 0,
        status: 'submitted',
      });
      // The innings has no row until its first ball.
      expect(await unlinked()).toBe(1);

      await bowl(app, runs(4));
      const refusal = await late(0);
      expect(refusal.status).toBe(409);
      expect(messageOf(refusal)).toBe('This over has started, so predictions for it are closed');
      expect(await outcomes()).toEqual([[1, 1, 0, 'locked', null]]);
      expect(await unlinked()).toBe(0);

      await bowlAll(app, [runs(2), dot, dot, dot, dot, dot]);
      expect(await outcomes()).toEqual([[1, 1, 0, 'scored', 10]]);
      expect(await count(`prediction_events WHERE type = 'scored'`)).toBe(1);
      expect(await misplaced()).toEqual([]);
    });

    it('opens the second innings with the first ball of the match, and closes the first once it is over', async () => {
      const notYet = await late(0, 2);
      expect(notYet.status).toBe(409);
      expect(messageOf(notYet)).toBe(
        'Predictions for this innings open with the first ball of the match',
      );

      await bowl(app, runs(6));
      // Now it is known who bats second.
      await predict(app, fan, 5, '0-5', 2);
      await bowlAll(app, wickets(10));
      // Between the innings: the first is over, and the second has not begun.
      const over = await late(5);
      expect(over.status).toBe(409);
      expect(messageOf(over)).toBe('This innings is over');
      await predict(app, other, 0, '6-10', 2);
      expect(await unlinked()).toBe(2);

      await bowl(app, runs(4));
      expect(messageOf(await late(0, 2))).toBe(
        'This over has started, so predictions for it are closed',
      );
      await bowlAll(app, [runs(2), dot, dot, dot, dot]);
      expect(await outcomes()).toEqual([[1, 2, 5, 'submitted', null]]);
      expect(await outcomes(other)).toEqual([[1, 2, 0, 'scored', 10]]);
      expect(await unlinked()).toBe(0);
      expect(await misplaced()).toEqual([]);
    });

    it('is open for the next game once a simulated match is over, until its first ball', async () => {
      await predict(app, other, 0, '0-5');
      await finishGame();
      expect(await matchStatus()).toEqual({ status: 'completed', round: 1 });

      // The same over as before, of the game that has not begun.
      expect(await predict(app, fan, 0, '6-10')).toMatchObject({ round: 2, innings: 1, over: 0 });
      expect(await predict(app, other, 0, '11+')).toMatchObject({ round: 2, innings: 1, over: 0 });
      await predict(app, fan, 1);
      const notYet = await late(0, 2);
      expect(notYet.status).toBe(409);
      expect(messageOf(notYet)).toBe(
        'Predictions for this innings open with the first ball of the match',
      );
      expect(await count('predictions WHERE round = 1')).toBe(1);

      await bowl(app, runs(4));
      expect(await matchStatus()).toEqual({ status: 'live', round: 2 });
      expect(messageOf(await late(0))).toBe(
        'This over has started, so predictions for it are closed',
      );
      await bowlAll(app, [runs(2), dot, dot, dot, dot]);
      expect(await outcomes()).toEqual([
        [2, 1, 1, 'submitted', null],
        [2, 1, 0, 'scored', 10],
      ]);
      expect(await outcomes(other)).toEqual([
        [2, 1, 0, 'scored', 3],
        [1, 1, 0, 'scored', 10],
      ]);
      expect(await misplaced()).toEqual([]);
    });

    it('takes nothing for a match that is over and is not played again', async () => {
      await predict(app, fan, 0);
      await finishGame();
      // resetDemoMatch puts it back.
      await dataSource.query(`DELETE FROM match_simulations WHERE match_id = 'demo'`);
      const events = await count('prediction_events');

      for (const [innings, over] of [
        [1, 0],
        [1, 7],
        [2, 0],
        [2, 19],
      ] as const) {
        const response = await late(over, innings);
        expect(response.status).toBe(409);
        expect(messageOf(response)).toBe('This match is over');
      }
      expect(await count('predictions')).toBe(1);
      expect(await count('prediction_events')).toBe(events);
    });

    it('accepts one call from each fan for the first over of the next game', async () => {
      const [admin] = (await createFans(app, 'Admin')) as [Fan];
      await dataSource.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [admin.id]);
      await predict(app, fan, 0, '0-5');
      await finishGame();

      const responses = await Promise.all(
        Array.from({ length: 30 }, (_, index) =>
          send(app, fan, { innings: 1, over: 0, bucket: RUNS_BUCKETS[index % 3] }),
        ),
      );
      const accepted = responses.filter(({ status }) => status === 201);
      expect(accepted).toHaveLength(1);
      expect(accepted[0]!.body).toMatchObject({ round: 2, innings: 1, over: 0 });
      const refused = responses.filter(({ status }) => status === 409);
      expect(refused).toHaveLength(29);
      expect(new Set(refused.map(messageOf))).toEqual(
        new Set(['You have already predicted this over']),
      );
      expect((await send(app, admin, { innings: 1, over: 0, bucket: '0-5' })).status).toBe(403);
      expect(await count('predictions')).toBe(2);
      expect(await count(`predictions WHERE user_id = '${admin.id}'`)).toBe(0);
    });

    it('is never taken after its first ball, however closely they arrive', async () => {
      const fans = await createFans(app, ...Array.from({ length: 24 }, (_, index) => `N${index}`));
      let accepted = 0;
      let refused = 0;
      /** Lets the fans race the first ball of an innings, once some of them have got in. */
      const race = async (round: number, innings: number, head: number) => {
        const before = accepted;
        let settled = 0;
        const submissions = fans.map(async (each) => {
          const response = await send(app, each, { innings, over: 0, bucket: '0-5' });
          settled += 1;
          if (response.status === 201) accepted += 1;
          return response;
        });
        // Stops waiting if none gets in, so that a mistake fails the test instead of stalling it.
        while (accepted < before + head && settled < fans.length) await sleep(1);
        await bowl(app, dot);
        const responses = await Promise.all(submissions);
        expect(accepted - before).toBeGreaterThanOrEqual(head);
        for (const response of responses) {
          if (response.status === 201) {
            expect(response.body).toMatchObject({ round, innings, over: 0 });
          } else {
            expect(messageOf(response)).toBe(
              'This over has started, so predictions for it are closed',
            );
            refused += 1;
          }
        }
      };

      for (let round = 1; round <= 4; round += 1) {
        // The first game starts a new match. The others follow one that is over.
        await race(round, 1, 2 * round);
        await bowlAll(app, wickets(10));
        await race(round, 2, 2 * round + 1);
        await bowl(app, runs(1));
        expect(await matchStatus()).toEqual({ status: 'completed', round });
      }

      expect(accepted).toBeGreaterThan(0);
      expect(refused).toBeGreaterThan(0);
      expect(accepted + refused).toBe(4 * 2 * 24);
      expect(await count('predictions')).toBe(accepted);
      expect(await unlinked()).toBe(0);
      expect(await misplaced()).toEqual([]);
      const late = await dataSource.query<object[]>(`
        SELECT 1 FROM predictions
        WHERE created_at >= (SELECT min(bowled_at) FROM balls
          WHERE balls.innings_id = predictions.innings_id
            AND balls.over_number = predictions.over_number)`);
      expect(late).toEqual([]);
      // The first over of each first innings was completed, and each chase won in the first.
      const results = await dataSource.query<object[]>(`
        SELECT innings_number AS innings, status, count(*)::int AS count
        FROM predictions GROUP BY 1, 2 ORDER BY 1`);
      expect(results).toEqual([
        { innings: 1, status: 'scored', count: expect.any(Number) },
        { innings: 2, status: 'void', count: expect.any(Number) },
      ]);
    });
  });

  describe('scoring', () => {
    it.each<[RunsBucket, number, number]>([
      ['0-5', 0, 10],
      ['0-5', 5, 10],
      ['0-5', 6, 3],
      ['0-5', 10, 3],
      ['0-5', 11, 0],
      ['6-10', 5, 3],
      ['6-10', 6, 10],
      ['6-10', 10, 10],
      ['6-10', 11, 3],
      ['11+', 5, 0],
      ['11+', 6, 3],
      ['11+', 10, 3],
      ['11+', 11, 10],
      ['11+', 25, 10],
    ])('%s after an over of %i runs earns %i points', async (bucket, actualRuns, points) => {
      await predict(app, fan, 0, bucket);
      await bowlOver(app, actualRuns);

      const actualBucket = actualRuns <= 5 ? '0-5' : actualRuns <= 10 ? '6-10' : '11+';
      expect(await own()).toMatchObject([
        {
          bucket,
          status: 'scored',
          actualRuns,
          actualBucket,
          points,
        },
      ]);
      expect((await own())[0]!.scoredAt).not.toBeNull();
    });

    it('counts every run of the over, and only when the sixth legal ball is bowled', async () => {
      await predict(app, fan, 0, '6-10');
      await predict(app, other, 1, '0-5');
      await bowlAll(app, [
        wide,
        runs(1),
        (ball) => ({ ...ball, ...PLAIN, noBalls: 1, runsOffBat: 2 }),
        dot,
        (ball) => ({ ...ball, ...PLAIN, byes: 1 }),
        (ball) => ({ ...ball, ...PLAIN, legByes: 1 }),
        dot,
      ]);
      // Seven balls, five of them legal.
      expect(await results()).toMatchObject([{ status: 'locked', points: null }]);

      await bowl(app, dot);
      expect(await results()).toMatchObject([{ status: 'scored', actualRuns: 7, points: 10 }]);
      expect(await results(other)).toMatchObject([{ status: 'submitted' }]);
      const [innings] = await dataSource.query<object[]>('SELECT total_runs FROM innings');
      expect(innings).toEqual({ total_runs: 7 });
    });

    it('agrees with the stored balls over a whole match', async () => {
      for (const innings of [1, 2]) {
        for (let over = 0; over < 20; over += 1) {
          await predict(app, fan, over, RUNS_BUCKETS[over % 3], innings);
        }
        // The second innings opens with the first ball.
        if (innings === 1) await bowl(app);
      }
      while ((await matchStatus()).status !== 'completed') await bowl(app);

      const wrong = await dataSource.query<object[]>(`
        WITH overs AS (
          SELECT innings_id, over_number,
                 sum(runs_off_bat + wides + no_balls + byes + leg_byes) AS runs,
                 count(*) FILTER (WHERE wides = 0 AND no_balls = 0) AS legal_balls
          FROM balls GROUP BY innings_id, over_number
        )
        SELECT * FROM predictions LEFT JOIN overs USING (innings_id, over_number)
        WHERE (coalesce(legal_balls, 0) = 6) <> (status = 'scored')
          OR status NOT IN ('scored', 'void')
          OR actual_runs <> runs`);
      expect(wrong).toEqual([]);
      expect(await count('predictions')).toBe(40);
    });

    it('happens once, even when it is asked for again', async () => {
      await predict(app, fan, 0, '6-10');
      await bowlOver(app, 8);
      const before = await own();
      const events = await count('prediction_events');

      await dataSource.transaction(async (manager) => {
        const scorer = app.get(MatchScorer);
        const match = (await scorer.lock(manager, 'demo'))!;
        const { state } = await scorer.position(manager, match, () => match.homeTeamId);
        const [innings] = await manager.query<{ id: string }[]>('SELECT id FROM innings');
        const over = state.overs[0]!;
        for (const total of [over.runs, 20]) {
          await settlePredictions(manager, {
            innings: { id: innings!.id, matchId: 'demo', round: 1, number: 1 },
            before: { ...state, overs: [{ ...over, legalBalls: 5 }] },
            after: { ...state, overs: [{ ...over, runs: total }] },
          });
        }
      });

      expect(await own()).toEqual(before);
      expect(await count('prediction_events')).toBe(events);
    });

    it('is stored together with the ball that causes it, or not at all', async () => {
      await predict(app, fan, 0, '6-10');
      await bowlAll(app, [runs(6), dot, dot, dot, dot]);
      await dataSource.query(
        `ALTER TABLE prediction_events ADD CONSTRAINT planted CHECK (type::text <> 'scored')`,
      );
      try {
        await expect(bowl(app, dot)).rejects.toThrow('planted');
      } finally {
        await dataSource.query('ALTER TABLE prediction_events DROP CONSTRAINT planted');
      }
      expect(await count('balls')).toBe(5);
      expect(await results()).toMatchObject([{ status: 'locked', points: null }]);

      await bowl(app, dot);
      expect(await results()).toMatchObject([{ status: 'scored', actualRuns: 6, points: 10 }]);
    });

    it('leaves out an over that is cut short, and overs that are never bowled', async () => {
      await predict(app, fan, 0);
      await predict(app, fan, 1);
      await predict(app, fan, 9);
      await bowl(app, wicket);
      await predict(app, fan, 1, '0-5', 2);
      // All out on the fourth ball of the second over.
      await bowlAll(app, wickets(9));

      expect(await results()).toEqual([
        { innings: 2, over: 1, status: 'submitted', actualRuns: null, points: null },
        { innings: 1, over: 9, status: 'void', actualRuns: null, points: null },
        { innings: 1, over: 1, status: 'void', actualRuns: null, points: null },
        { innings: 1, over: 0, status: 'scored', actualRuns: 0, points: 10 },
      ]);

      // And a chase that ends in the middle of an over, here with its first ball.
      await bowl(app, runs(4));
      expect(await results()).toMatchObject([{ innings: 2, over: 1, status: 'void' }, {}, {}, {}]);
    });

    it('counts an over whose last ball ends the innings', async () => {
      await predict(app, fan, 1);
      await bowlAll(app, [dot, ...wickets(5), runs(2), ...wickets(5)]);

      const [innings] = await dataSource.query<object[]>(
        'SELECT closed_at IS NOT NULL AS closed, legal_balls, wickets FROM innings',
      );
      expect(innings).toEqual({ closed: true, legal_balls: 12, wickets: 10 });
      expect(await results()).toMatchObject([{ over: 1, status: 'scored', actualRuns: 2 }]);
    });

    it('cannot be got wrong in the database', async () => {
      await predict(app, fan, 0, '0-5');
      await bowlOver(app, 8);

      for (const [change, constraint] of [
        [`points = 10`, 'predictions_points_follow_rule'],
        [`actual_bucket = '0-5', points = 10`, 'predictions_bucket_matches_runs'],
        [`points = NULL`, 'predictions_result_complete'],
        [`status = 'void'`, 'predictions_result_complete'],
        [`innings_id = NULL`, 'predictions_started_has_innings'],
      ]) {
        await expect(dataSource.query(`UPDATE predictions SET ${change}`)).rejects.toThrow(
          constraint,
        );
      }
      await expect(dataSource.query('DELETE FROM innings')).rejects.toThrow(
        'predictions_innings_id_match_id_fkey',
      );
    });
  });
});
