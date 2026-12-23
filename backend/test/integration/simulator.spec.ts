import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import type { LoggerService } from '@nestjs/common';
import {
  authResponseSchema,
  ballHistorySchema,
  matchDetailSchema,
  simulateResponseSchema,
  type MatchDetail,
} from '@krikbuzz/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { MatchScorer } from '../../src/matches/match-scorer.service.js';
import { SimulatorService } from '../../src/simulator/simulator.service.js';
import { setUserRole } from '../../src/users/set-user-role.js';
import { createTestApp, resetDemoMatch, SIMULATOR_INTERVAL_MS, type TestApp } from './test-app.js';

describe('simulator', () => {
  let app: TestApp;
  let dataSource: DataSource;
  let adminToken: string;
  let fanToken: string;
  /** Applications that a test started itself, as if they were other server processes. */
  let others: TestApp[] = [];
  const logs: string[] = [];
  const record = (...parts: unknown[]) => {
    logs.push(parts.map(String).join(' '));
  };
  const logger: LoggerService = { log: record, warn: record, error: record };

  const signUp = async (name: string): Promise<string> => {
    const response = await request(app.getHttpServer())
      .post('/api/auth/signup')
      .send({ email: `${name}@example.com`, password: 'correct horse battery', name });
    return authResponseSchema.parse(response.body).token;
  };
  const simulate = (body?: object, token = adminToken, on = app, matchId = 'demo') =>
    request(on.getHttpServer())
      .post(`/api/matches/${matchId}/simulate`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  const start = async (on = app) => {
    const response = await simulate({ action: 'start' }, adminToken, on);
    expect(response.status).toBe(200);
    return simulateResponseSchema.parse(response.body);
  };
  const stop = async (on = app) => {
    const response = await simulate({ action: 'stop' }, adminToken, on);
    expect(response.status).toBe(200);
    return simulateResponseSchema.parse(response.body);
  };
  const detail = async (): Promise<MatchDetail> =>
    matchDetailSchema.parse((await request(app.getHttpServer()).get('/api/matches/demo')).body);
  const history = async () =>
    ballHistorySchema.parse(
      (await request(app.getHttpServer()).get('/api/matches/demo/balls')).body,
    ).balls;

  const lastSequence = async (): Promise<number> => {
    const [row] = await dataSource.query<{ last_sequence: number }[]>(
      `SELECT last_sequence FROM matches WHERE id = 'demo'`,
    );
    return row!.last_sequence;
  };
  const leaseOwner = async (): Promise<string | null> => {
    const [row] = await dataSource.query<{ lease_owner: string | null }[]>(
      'SELECT lease_owner FROM match_simulations',
    );
    return row!.lease_owner;
  };
  const waitFor = async (what: string, condition: () => Promise<boolean>) => {
    const deadline = Date.now() + 25_000;
    while (!(await condition())) {
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
      await sleep(10);
    }
  };
  const waitForSequence = (sequence: number) =>
    waitFor(`ball ${sequence}`, async () => (await lastSequence()) >= sequence);

  /** The stored balls have no gap or duplicate, and add up to the stored totals. */
  const expectIntactMatch = async () => {
    const [counts] = await dataSource.query<Record<string, number>[]>(`
      SELECT count(*)::int AS balls, min(sequence) AS first, max(sequence) AS last FROM balls`);
    expect(counts).toEqual({ balls: counts!['last'], first: 1, last: await lastSequence() });

    const wrong = await dataSource.query<unknown[]>(`
      SELECT innings.id FROM innings LEFT JOIN balls ON innings.id = innings_id
      GROUP BY innings.id HAVING
        total_runs <> sum(runs_off_bat + wides + no_balls + byes + leg_byes)
        OR wickets <> count(wicket)
        OR legal_balls <> count(*) FILTER (WHERE wides = 0 AND no_balls = 0)
        OR count(balls.sequence) = 0`);
    expect(wrong).toEqual([]);
  };

  beforeAll(async () => {
    app = await createTestApp({ logger });
    dataSource = app.get(DataSource);
    adminToken = await signUp('admin');
    fanToken = await signUp('fan');
    await setUserRole(dataSource, 'admin@example.com', 'admin');
  });

  beforeEach(async () => {
    await stop();
    await resetDemoMatch(dataSource);
    logs.length = 0;
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await Promise.all(others.map((other) => other.close()));
    others = [];
  });

  afterAll(async () => {
    await app?.close();
  });

  const startAnotherProcess = async () => {
    const other = await createTestApp({ logger, keepData: true });
    others.push(other);
    return other;
  };

  describe('POST /api/matches/:id/simulate', () => {
    it('is for administrators only', async () => {
      const anonymous = await request(app.getHttpServer()).post('/api/matches/demo/simulate');
      expect(anonymous.status).toBe(401);
      expect((await simulate({ action: 'start' }, fanToken)).status).toBe(403);

      await sleep(5 * SIMULATOR_INTERVAL_MS);
      expect(await lastSequence()).toBe(0);
    });

    it('starts and stops', async () => {
      expect(await start()).toEqual({ matchId: 'demo', running: true, changed: true });
      await waitForSequence(5);
      expect((await detail()).simulation?.running).toBe(true);

      expect(await stop()).toEqual({ matchId: 'demo', running: false, changed: true });
      const stoppedAt = await lastSequence();
      await sleep(10 * SIMULATOR_INTERVAL_MS);

      expect(await lastSequence()).toBe(stoppedAt);
      expect(await detail()).toMatchObject({ status: 'live', simulation: { running: false } });
      await expectIntactMatch();
    });

    it('goes on where it stopped', async () => {
      await start();
      await waitForSequence(5);
      await stop();
      const before = await history();

      await start();
      await waitForSequence(before.length + 5);
      await stop();

      expect((await history()).slice(0, before.length)).toEqual(before);
      await expectIntactMatch();
    });

    it('starts without a request body', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ matchId: 'demo', running: true, changed: true });
    });

    it('changes nothing when the match is in that state already', async () => {
      expect(await stop()).toMatchObject({ running: false, changed: false });
      await start();
      expect(await start()).toMatchObject({ running: true, changed: false });
    });

    it.each([[{ action: 'pause' }], [{ action: 'start', speed: 9 }], [[]]])(
      'rejects %j',
      async (body) => {
        expect((await simulate(body)).status).toBe(400);
      },
    );

    it('answers 404 for an unknown match and 409 for one that people play', async () => {
      expect((await simulate({}, adminToken, app, 'unknown')).status).toBe(404);

      await dataSource.query(`
        INSERT INTO matches (id, format, competition, venue, home_team_id, away_team_id)
        SELECT 'real', format, competition, venue, home_team_id, away_team_id FROM matches`);
      try {
        expect((await simulate({}, adminToken, app, 'real')).status).toBe(409);
      } finally {
        await dataSource.query(`DELETE FROM matches WHERE id = 'real'`);
      }
    });
  });

  it('plays a whole match and begins the next one', async () => {
    await start();
    await waitFor('the second round', async () => (await detail()).simulation?.round === 2);
    await stop();

    const balls = await history();
    expect(new Set(balls.map((ball) => `${ball.round}.${ball.innings}`))).toEqual(
      new Set(['1.1', '1.2', '2.1']),
    );
    await expectIntactMatch();
  });

  describe('with several server processes', () => {
    it('bowls each match in one of them only', async () => {
      const other = await startAnotherProcess();
      const changed = await Promise.all([start(app), start(other), start(app), start(other)]);
      expect(changed.filter((response) => response.changed)).toHaveLength(1);

      await waitForSequence(1);
      const owner = await leaseOwner();
      const first = { sequence: await lastSequence(), at: performance.now() };
      while ((await lastSequence()) < 40) {
        expect(await leaseOwner()).toBe(owner);
        await sleep(5);
      }
      const elapsed = performance.now() - first.at;
      await stop();

      // Two simulators at work would need half of this time.
      expect(elapsed).toBeGreaterThan((39 - first.sequence) * SIMULATOR_INTERVAL_MS * 0.8);
      await expectIntactMatch();
    });

    it('can be stopped through any of them', async () => {
      const other = await startAnotherProcess();
      await start(app);
      await waitForSequence(3);

      await stop(other);
      const stoppedAt = await lastSequence();
      await sleep(10 * SIMULATOR_INTERVAL_MS);

      expect(await lastSequence()).toBe(stoppedAt);
    });

    it('hands over at once when the process that bowls shuts down', async () => {
      const other = await startAnotherProcess();
      const [thisProcess, otherProcess] = [app, other].map(
        (each) => each.get(SimulatorService)['processId'],
      );
      // The other process has the match for a whole minute. It cannot store a ball, so
      // it does not renew the lease either, which would make it a short one.
      jest.spyOn(other.get(MatchScorer), 'record').mockRejectedValue(new Error('Stuck'));
      await dataSource.query(
        `UPDATE match_simulations SET state = 'running', lease_owner = $1,
           lease_expires_at = now() + interval '1 minute'`,
        [otherProcess],
      );
      await sleep(10 * SIMULATOR_INTERVAL_MS);
      expect(await lastSequence()).toBe(0);
      expect(await leaseOwner()).toBe(otherProcess);

      await other.close();
      others = [];
      await waitForSequence(3);

      expect(await leaseOwner()).toBe(thisProcess);
      await expectIntactMatch();
    });

    it('waits for a process that may still be alive, and then replaces it', async () => {
      const crashed = randomUUID();
      await dataSource.query(
        `UPDATE match_simulations SET state = 'running', lease_owner = $1,
           lease_expires_at = now() + interval '400 milliseconds'`,
        [crashed],
      );

      await sleep(200);
      expect(await lastSequence()).toBe(0);
      expect(await leaseOwner()).toBe(crashed);

      await waitForSequence(3);
      expect(await leaseOwner()).not.toBe(crashed);
    });
  });

  it('continues after a restart of the server, without being told to', async () => {
    await start();
    await waitForSequence(5);
    await app.close();

    app = await createTestApp({ logger, keepData: true });
    dataSource = app.get(DataSource);
    const played = await history();
    expect(played.length).toBeGreaterThanOrEqual(5);
    await waitForSequence(played.length + 5);
    await stop();

    expect((await history()).slice(0, played.length)).toEqual(played);
    await expectIntactMatch();
  });

  it('survives errors without a trace in the score', async () => {
    const scorer = app.get(MatchScorer);
    const original = scorer.record.bind(scorer);
    let calls = 0;
    // Every third ball fails after it was written, and before the transaction is committed.
    jest.spyOn(scorer, 'record').mockImplementation(async (...args) => {
      const sequence = await original(...args);
      calls += 1;
      if (calls % 3 === 0) throw new Error(`Planted failure ${calls}`);
      return sequence;
    });

    await start();
    await waitForSequence(30);
    await stop();

    expect(calls).toBeGreaterThan(40);
    await expectIntactMatch();
    const failures = logs.filter((line) => line.includes('Planted failure'));
    expect(failures.length).toBeGreaterThan(5);
    expect(logs.some((line) => line.includes('Works again (demo)'))).toBe(true);
  });

  it('logs a problem that lasts only once', async () => {
    jest.spyOn(app.get(MatchScorer), 'record').mockRejectedValue(new Error('Always the same'));

    await start();
    await sleep(20 * SIMULATOR_INTERVAL_MS);

    expect(logs.filter((line) => line.includes('Always the same'))).toHaveLength(1);
    expect(await lastSequence()).toBe(0);
  });
});
