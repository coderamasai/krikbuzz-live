import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import {
  leaderboardSchema,
  LEADERBOARD_PAGE_SIZE,
  ownPredictionsSchema,
  type Leaderboard,
} from '@krikbuzz/shared';
import { DataSource } from 'typeorm';
import { bowl, bowlAll, bowlOver, dot, runs, wicket } from './bowl.js';
import { createFans, getLeaderboard, getOwn, predict, type Fan } from './fans.js';
import { createTestApp, resetDemoMatch, type TestApp } from './test-app.js';

describe('leaderboard', () => {
  let app: TestApp;
  let dataSource: DataSource;

  const read = async (query = ''): Promise<Leaderboard> => {
    const response = await getLeaderboard(app, query);
    expect(response.status).toBe(200);
    const leaderboard = leaderboardSchema.parse(response.body);
    // Also fails when the response has a field that the contract does not name.
    expect(response.body).toEqual(leaderboard);
    return leaderboard;
  };
  const table = ({ entries }: Leaderboard) =>
    entries.map((entry) => [
      entry.rank,
      entry.user.name,
      entry.totalPoints,
      entry.correctPredictions,
      entry.totalPredictions,
    ]);
  const standingOf = async (fan: Fan) =>
    ownPredictionsSchema.parse((await getOwn(app, fan)).body).standing;

  /** Gives each user scored predictions, without bowling the overs. */
  const store = async (results: [Fan, ('right' | 'next' | 'far')[]][]) => {
    await bowl(app, dot);
    const rows = results.flatMap(([fan, all]) =>
      all.map((result, index) => ({ user: fan.id, place: index, result })),
    );
    await dataSource.query(
      `INSERT INTO predictions (user_id, match_id, round, innings_number, innings_id, over_number,
         predicted_bucket, status, actual_runs, actual_bucket, points, scored_at)
       SELECT given.user::uuid, 'demo', given.place / 40 + 1, given.place / 20 % 2 + 1, innings.id,
         given.place % 20,
         (CASE result WHEN 'right' THEN '6-10' ELSE '0-5' END)::runs_bucket, 'scored',
         CASE result WHEN 'far' THEN 12 ELSE 8 END,
         (CASE result WHEN 'far' THEN '11+' ELSE '6-10' END)::runs_bucket,
         CASE result WHEN 'right' THEN 10 WHEN 'next' THEN 3 ELSE 0 END, now()
       FROM innings, json_to_recordset($1) AS given ("user" text, place int, result text)`,
      [JSON.stringify(rows)],
    );
  };

  beforeAll(async () => {
    app = await createTestApp();
    await app.listen(0);
    dataSource = app.get(DataSource);
  });

  beforeEach(async () => {
    await resetDemoMatch(dataSource);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('adds up what the scoring has awarded, over all rounds', async () => {
    const [asha, ravi, mina] = (await createFans(app, 'Asha', 'Ravi', 'Mina')) as [Fan, Fan, Fan];
    expect(await read()).toEqual({ matchId: 'demo', total: 0, entries: [] });

    await predict(app, asha, 0, '0-5');
    await predict(app, ravi, 0, '6-10');
    await predict(app, mina, 0, '11+');
    await predict(app, asha, 1, '6-10');
    expect((await read()).total).toBe(0);

    await bowlOver(app, 4);
    expect(table(await read())).toEqual([
      [1, 'Asha', 10, 1, 1],
      [2, 'Ravi', 3, 0, 1],
      [3, 'Mina', 0, 0, 1],
    ]);
    // Neither of these gets a result: one over is cut short, and one is never bowled.
    await predict(app, ravi, 3, '0-5');
    await predict(app, ravi, 9, '0-5', 2);
    await bowlOver(app, 11);
    await bowlAll(app, [dot, ...Array.from({ length: 10 }, () => wicket)]);
    expect(table(await read())).toEqual([
      [1, 'Asha', 13, 1, 2],
      [2, 'Ravi', 3, 0, 1],
      [3, 'Mina', 0, 0, 1],
    ]);

    // The next round of the same match goes on from there.
    await bowl(app, runs(100));
    await bowl(app, dot);
    await predict(app, mina, 1, '11+');
    await bowlAll(app, [dot, dot, dot, dot, dot]);
    await bowlOver(app, 30);
    expect(table(await read())).toEqual([
      [1, 'Asha', 13, 1, 2],
      [2, 'Mina', 10, 1, 2],
      [3, 'Ravi', 3, 0, 1],
    ]);
    expect(await standingOf(mina)).toEqual({
      rank: 2,
      totalPoints: 10,
      correctPredictions: 1,
      totalPredictions: 2,
    });
  });

  it('gives equal points an equal rank, and lists them in a fixed order', async () => {
    const [a, b, c, d, e, f] = await createFans(app, 'A', 'B', 'C', 'D', 'E', 'F');
    await store([
      [a!, ['far', 'right']],
      // Thirty points each, but B got there with fewer correct ones.
      [b!, Array.from({ length: 10 }, () => 'next')],
      [c!, ['right', 'right', 'right']],
      [d!, ['right', 'right', 'right', 'far']],
      [e!, ['right', 'right', 'right', 'right']],
      [f!, ['right']],
    ]);

    const leaderboard = await read();
    expect(table(leaderboard)).toEqual([
      [1, 'E', 40, 4, 4],
      [2, 'C', 30, 3, 3],
      [2, 'D', 30, 3, 4],
      [2, 'B', 30, 0, 10],
      [5, 'F', 10, 1, 1],
      [5, 'A', 10, 1, 2],
    ]);
    expect(await read()).toEqual(leaderboard);
    expect((await standingOf(b!))?.rank).toBe(2);
    expect((await standingOf(a!))?.rank).toBe(5);
  });

  it('agrees with a plain calculation, page by page', async () => {
    const names = Array.from({ length: 73 }, (_, index) => `Fan ${index}`);
    const fans = await createFans(app, ...names);
    const outcomes = ['right', 'next', 'far'] as const;
    const results = fans.map((fan, index): [Fan, ('right' | 'next' | 'far')[]] => [
      fan,
      // Many ties, and the first ones have more than one round.
      Array.from({ length: (index * 7) % 50 }, (_, place) => outcomes[(place * index) % 3]!),
    ]);
    await store(results);

    const expected = results
      .filter(([, all]) => all.length > 0)
      .map(([{ id, name }, all]) => {
        const right = all.filter((result) => result === 'right').length;
        const next = all.filter((result) => result === 'next').length;
        return { user: { id, name }, points: right * 10 + next * 3, right, all: all.length };
      })
      .sort(
        (x, y) =>
          y.points - x.points ||
          y.right - x.right ||
          x.all - y.all ||
          (x.user.id < y.user.id ? -1 : 1),
      )
      .map(({ user, points, right, all }, _index, everybody) => ({
        rank: everybody.filter((each) => each.points > points).length + 1,
        user,
        totalPoints: points,
        correctPredictions: right,
        totalPredictions: all,
      }));

    const pages: Leaderboard[] = [];
    for (let offset = 0; offset < 80; offset += 9) {
      pages.push(await read(`?limit=9&offset=${offset}`));
    }
    expect(pages.flatMap(({ entries }) => entries)).toEqual(expected);
    // A page after the last one is empty, and still knows how many there are.
    expect(new Set(pages.map(({ total }) => total))).toEqual(new Set([expected.length]));
    expect((await read()).entries).toEqual(expected.slice(0, LEADERBOARD_PAGE_SIZE));
    for (const entry of [expected[0]!, expected.at(-1)!, expected[40]!]) {
      const fan = fans.find(({ id }) => id === entry.user.id)!;
      expect({ user: entry.user, ...(await standingOf(fan)) }).toEqual(entry);
    }
  });

  it('shows names, and nothing else about anybody', async () => {
    const [asha, gone] = (await createFans(app, 'Asha', 'Gone')) as [Fan, Fan];
    await store([
      [asha, ['right']],
      [gone, ['right', 'right']],
    ]);
    // A disabled account disappears, and those behind it move up.
    await dataSource.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [gone.id]);

    const response = await getLeaderboard(app);
    expect(response.body).toEqual({
      matchId: 'demo',
      total: 1,
      entries: [
        {
          rank: 1,
          user: { id: asha.id, name: 'Asha' },
          totalPoints: 10,
          correctPredictions: 1,
          totalPredictions: 1,
        },
      ],
    });
    expect(response.text).not.toMatch(/@|email|role|status/);
  });

  it.each(['?limit=0', '?limit=101', '?offset=-1', '?limit=ten', '?page=2'])(
    'rejects %s',
    async (query) => {
      const [fan] = (await createFans(app, 'Asha')) as [Fan];
      expect((await getLeaderboard(app, query)).status).toBe(400);
      expect((await getOwn(app, fan, query)).status).toBe(400);
    },
  );

  it('knows which matches exist', async () => {
    expect((await getLeaderboard(app, '', 'unknown')).status).toBe(404);
  });

  it('lists the predictions of the user alone, latest over first', async () => {
    const [asha, ravi] = (await createFans(app, 'Asha', 'Ravi')) as [Fan, Fan];
    // The second innings opens with the first ball.
    await bowl(app);
    for (const [innings, over] of [
      [1, 4],
      [2, 0],
      [1, 11],
      [2, 3],
    ] as const) {
      await predict(app, asha, over, '0-5', innings);
    }
    await predict(app, ravi, 5);

    const page = async (query: string) => {
      const { total, predictions } = ownPredictionsSchema.parse(
        (await getOwn(app, asha, query)).body,
      );
      return [total, predictions.map(({ innings, over }) => `${innings}/${over}`)];
    };
    expect(await page('')).toEqual([4, ['2/3', '2/0', '1/11', '1/4']]);
    expect(await page('?limit=2&offset=1')).toEqual([4, ['2/0', '1/11']]);
    expect(await standingOf(asha)).toBeNull();
  });
});
