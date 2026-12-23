import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import {
  ballHistorySchema,
  matchDetailSchema,
  matchListSchema,
  type BallHistory,
  type MatchDetail,
} from '@krikbuzz/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { bowl, PLAIN } from './bowl.js';
import { createTestApp, resetDemoMatch, type TestApp } from './test-app.js';

describe('matches API', () => {
  let app: TestApp;
  let dataSource: DataSource;

  const get = (path: string) => request(app.getHttpServer()).get(`/api/matches${path}`);
  /** Also fails when the response has a field that the contract does not name. */
  const getDetail = async (): Promise<MatchDetail> => {
    const response = await get('/demo');
    expect(response.status).toBe(200);
    const detail = matchDetailSchema.parse(response.body);
    expect(response.body).toEqual(detail);
    return detail;
  };
  const getBalls = async (since?: number): Promise<BallHistory> => {
    const response = await get(`/demo/balls${since === undefined ? '' : `?since=${since}`}`);
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('application/json; charset=utf-8');
    const history = ballHistorySchema.parse(response.body);
    expect(response.body).toEqual(history);
    return history;
  };
  const sequences = (history: BallHistory) => history.balls.map((ball) => ball.sequence);
  const range = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, index) => from + index);

  beforeAll(async () => {
    app = await createTestApp();
    dataSource = app.get(DataSource);
  });

  beforeEach(async () => {
    await resetDemoMatch(dataSource);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('has the demo match, not started and marked as simulated', async () => {
    const response = await get('');

    expect(response.status).toBe(200);
    const { matches } = matchListSchema.parse(response.body);
    expect(response.body).toEqual({ matches });
    expect(matches).toMatchObject([
      {
        id: 'demo',
        format: 't20',
        oversPerInnings: 20,
        status: 'scheduled',
        startsAt: null,
        innings: [],
        result: null,
        simulation: { running: false, round: 1, previousResult: null },
        lastSequence: 0,
      },
    ]);
    expect(await getDetail()).toMatchObject({ scorecards: [], firstSequence: null });
    expect(await getBalls()).toEqual({ lastSequence: 0, balls: [] });
  });

  it('reports every kind of ball in the scorecard and in the history', async () => {
    await bowl(app, (ball) => ({ ...ball, ...PLAIN, runsOffBat: 4, boundary: true }));
    await bowl(app, (ball) => ({ ...ball, ...PLAIN, wides: 1 }));
    await bowl(app, (ball) => ({ ...ball, ...PLAIN, noBalls: 1, runsOffBat: 1 }));
    await bowl(app, (ball) => ({ ...ball, ...PLAIN, legByes: 1 }));
    await bowl(app, (ball) => ({
      ...ball,
      ...PLAIN,
      wicket: { kind: 'caught', dismissedId: ball.strikerId, fielderId: ball.bowlerId },
    }));

    const detail = await getDetail();
    expect(detail).toMatchObject({
      status: 'live',
      lastSequence: 5,
      firstSequence: 1,
      innings: [
        { number: 1, runs: 8, wickets: 1, legalBalls: 3, overs: '0.3', runRate: 16, target: null },
      ],
    });
    const [card] = detail.scorecards;
    expect(card).toMatchObject({
      runs: 8,
      wickets: 1,
      extras: { wides: 1, noBalls: 1, byes: 0, legByes: 1, total: 3 },
      overSummaries: [{ runs: 8, wickets: 1, legalBalls: 3 }],
      partnership: { runs: 0, balls: 0 },
      chase: null,
    });
    expect(card!.batting).toMatchObject([
      { runs: 5, balls: 3, fours: 1, strikeRate: 166.67, out: true },
      { runs: 0, balls: 1, status: 'not out', out: false },
    ]);
    const bowler = card!.bowling[0]!;
    expect(bowler).toMatchObject({ overs: '0.3', runs: 7, wickets: 1, wides: 1, noBalls: 1 });
    const surname = bowler.player.name.split(' ')[1];
    expect(card!.batting[0]!.status).toBe(`c & b ${surname}`);

    const { balls } = await getBalls();
    expect(balls.map(({ over, ball, runs, legal }) => [over, ball, runs, legal])).toEqual([
      [0, 1, 4, true],
      [0, 2, 1, false],
      [0, 2, 2, false],
      [0, 2, 1, true],
      [0, 3, 0, true],
    ]);
    expect(balls[4]).toMatchObject({
      sequence: 5,
      round: 1,
      innings: 1,
      bowler: bowler.player,
      wicket: { kind: 'caught', fielder: bowler.player },
      commentary: 'A line of commentary.',
    });
  });

  it('plays both innings, gives a result and starts again without losing a ball', async () => {
    // The scorer writes the match's status and round in the transaction of every ball, so
    // reading them after each ball tells which ball ended the round: none can go by unseen,
    // however short the match.
    const stateAfter = async () => {
      const [state] = await dataSource.query<{ status: string; round: number }[]>(
        `SELECT status::text AS status, round FROM matches WHERE id = 'demo'`,
      );
      return state!;
    };
    expect(await stateAfter()).toEqual({ status: 'scheduled', round: 1 });
    // Two innings of 20 overs, with every extra the simulator bowls, stay far below this.
    const mostBalls = 1_000;
    let bowled = 0;
    let state = { status: 'live', round: 1 };
    while (state.status !== 'completed' && bowled < mostBalls) {
      bowled = await bowl(app);
      state = await stateAfter();
      expect(state).toEqual({ status: expect.stringMatching(/^(live|completed)$/), round: 1 });
    }
    expect(state.status).toBe('completed');

    // The last look at the first round, taken right after the ball that ended it.
    const before = await getDetail();
    expect(before.lastSequence).toBe(bowled);
    expect(before.simulation).toMatchObject({ round: 1 });
    expect(before.status).toBe('completed');
    expect(before.innings).toMatchObject([
      { number: 1, closed: true, target: null },
      { number: 2, closed: true, target: before.innings[0]!.runs + 1 },
    ]);
    expect(before.innings[0]!.battingTeamId).not.toBe(before.innings[1]!.battingTeamId);
    expect(before.result).toMatch(/ won by \d+ (run|wicket)s?$|^Match tied$/);
    // The scorecards come from the balls, the innings from the stored totals.
    before.innings.forEach((innings, index) => {
      expect(before.scorecards[index]).toMatchObject(innings);
    });

    // The first look at the second round, after its first ball.
    bowled = await bowl(app);
    const detail = await getDetail();
    expect(detail).toMatchObject({
      status: 'live',
      result: null,
      simulation: { round: 2, previousResult: before.result },
      lastSequence: bowled,
      firstSequence: before.lastSequence + 1,
    });
    const history = await getBalls(0);
    expect(sequences(history)).toEqual(range(1, bowled));
    expect(history.balls.at(-1)).toMatchObject({ round: 2, innings: 1, over: 0, ball: 1 });
  });

  it('adds up to the same totals in SQL', async () => {
    for (let ball = 0; ball < 150; ball += 1) await bowl(app);

    const stored = await dataSource.query<Record<string, unknown>[]>(`
      SELECT number, total_runs, wickets, legal_balls FROM innings ORDER BY number`);
    const counted = await dataSource.query<Record<string, unknown>[]>(`
      SELECT number,
        sum(runs_off_bat + wides + no_balls + byes + leg_byes)::int AS total_runs,
        count(wicket)::int AS wickets,
        (count(*) FILTER (WHERE wides = 0 AND no_balls = 0))::int AS legal_balls
      FROM balls JOIN innings ON innings.id = innings_id GROUP BY number ORDER BY number`);
    expect(counted.length).toBeGreaterThan(0);
    expect(stored).toEqual(counted);
  });

  describe('GET /api/matches/:id/balls?since', () => {
    it('returns every later ball in ascending order', async () => {
      for (let ball = 0; ball < 20; ball += 1) await bowl(app);
      const all = await getBalls(0);
      expect(sequences(all)).toEqual(range(1, 20));

      for (const since of [1, 7, 19, 20, 5_000]) {
        const later = await getBalls(since);
        expect(later.lastSequence).toBe(20);
        expect(later.balls).toEqual(all.balls.slice(since));
      }
    });

    it('leaves nothing out when the history is longer than one page', async () => {
      // 1,200 stored balls: more than two pages of 500.
      await bowl(app, (ball) => ({ ...ball, ...PLAIN }));
      await dataSource.query(`
        INSERT INTO balls (match_id, sequence, innings_id, over_number, ball_in_over,
          striker_id, non_striker_id, bowler_id)
        SELECT match_id, number, innings_id, over_number, ball_in_over,
          striker_id, non_striker_id, bowler_id
        FROM balls, generate_series(2, 1200) AS number WHERE sequence = 1`);
      await dataSource.query('UPDATE matches SET last_sequence = 1200');

      expect(sequences(await getBalls(0))).toEqual(range(1, 1200));
      expect(sequences(await getBalls(200))).toEqual(range(201, 1200));
      expect(sequences(await getBalls(700))).toEqual(range(701, 1200));
    });
  });

  it.each([
    ['/unknown', 404],
    ['/unknown/balls', 404],
    ['/Not%20an%20ID', 400],
    ['/demo%00', 400],
    [`/${'a'.repeat(65)}`, 400],
    ['/demo/balls?since=-1', 400],
    ['/demo/balls?since=abc', 400],
    ['/demo/balls?since=1.5', 400],
    ['/demo/balls?since=99999999999', 400],
    ['/demo/balls?since=1&limit=5', 400],
  ])('answers GET %s with %i', async (path, status) => {
    expect((await get(path)).status).toBe(status);
  });

  it('never gives two balls the same number, even when they are bowled at once', async () => {
    const given = await Promise.all(Array.from({ length: 25 }, () => bowl(app)));

    expect(given.sort((a, b) => a - b)).toEqual(range(1, 25));
    expect(sequences(await getBalls(0))).toEqual(range(1, 25));
  });
});
