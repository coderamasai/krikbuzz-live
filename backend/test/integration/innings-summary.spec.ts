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
import {
  DEMO_MATCH_ID,
  inningsAiSummarySchema,
  inningsSummaryPath,
  matchDetailSchema,
  matchPath,
  type InningsHighlight,
} from '@krikbuzz/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { UnconfiguredLanguageModel } from '../../src/ai/language-model.js';
import { MatchChanges } from '../../src/matches/match-changes.service.js';
import { MatchesService } from '../../src/matches/matches.service.js';
import {
  enqueueInningsSummary,
  InningsSummaryJobs,
} from '../../src/summaries/innings-summary-jobs.js';
import { bowl, bowlAll, bowlWith, dot, runs, wicket, type Change } from './bowl.js';
import {
  answerSummary,
  factsOf,
  FakeLanguageModel,
  plainHighlights,
} from './fake-language-model.js';
import {
  connectPlain,
  connectSocketIo,
  portOf,
  until,
  type Connect,
  type LiveClient,
  type LiveOptions,
} from './live-client.js';
import { createTestApp, resetDemoMatch, type TestApp } from './test-app.js';

interface SummaryRow {
  innings_id: string;
  innings_number: number;
  last_ball_sequence: number;
  status: 'pending' | 'generating' | 'ready' | 'unavailable';
  highlights: InningsHighlight[] | null;
  sequence: number | null;
  attempts: number;
  last_error: string | null;
  provider: string | null;
  model: string | null;
}

/** Ten wickets among some runs: 16/10 in 2.4 overs, all out. */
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
/** 18 from three balls, which is more than the 17 that the chase of 16 needs. */
const CHASE: Change[] = [runs(6), runs(6), runs(6)];

const transports: [string, Connect][] = [
  ['plain WebSocket', connectPlain],
  ['Socket.IO', connectSocketIo],
];

describe('AI innings summaries', () => {
  let app: TestApp;
  let dataSource: DataSource;
  const model = new FakeLanguageModel();
  let clients: LiveClient[] = [];
  let others: TestApp[] = [];

  const summaries = () =>
    dataSource.query<SummaryRow[]>(
      `SELECT innings_id, innings_number, last_ball_sequence, status, highlights, sequence,
              attempts, last_error, provider, model
       FROM innings_summaries ORDER BY created_at`,
    );
  const innings = () =>
    dataSource.query<{ id: string; number: number; closed: boolean }[]>(
      `SELECT id, number, closed_at IS NOT NULL AS closed FROM innings ORDER BY round, number`,
    );
  const lastBall = async () =>
    (
      await dataSource.query<{ last_sequence: number }[]>(
        'SELECT last_sequence FROM matches WHERE id = $1',
        [DEMO_MATCH_ID],
      )
    )[0]!.last_sequence;
  const summaryRequests = (of = model) =>
    of.requests.filter((each) => each.schemaName === 'innings_summary');
  /** Waits until this many summaries exist, and every one is ready or unavailable. */
  const settled = async (count: number, timeoutMs = 20_000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const rows = await summaries();
      const done = rows.filter((row) => row.status === 'ready' || row.status === 'unavailable');
      if (rows.length >= count && done.length === rows.length) return rows;
      if (Date.now() > deadline) throw new Error(`Timed out: ${JSON.stringify(rows)}`);
      await sleep(20);
    }
  };
  /** Waits until the job has been tried this many times, and waits for its next attempt. */
  const waiting = async (attempts: number, timeoutMs = 20_000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const [row] = await summaries();
      if (row?.status === 'pending' && row.attempts === attempts) return row;
      if (Date.now() > deadline) throw new Error(`Timed out: ${JSON.stringify(row)}`);
      await sleep(20);
    }
  };
  /** Makes a job that waits for its next attempt due now, instead of in a few seconds. */
  const hurry = async () => {
    await dataSource.query(
      `UPDATE innings_summaries SET next_attempt_at = now() WHERE status = 'pending'`,
    );
    app.get(MatchChanges).announce(DEMO_MATCH_ID);
  };
  const connect = async (connectTo: Connect, options: LiveOptions = {}) => {
    const client = await connectTo(portOf(app), { include: 'summaries', ...options });
    clients.push(client);
    return client;
  };

  beforeAll(async () => {
    app = await createTestApp({ summaryModel: model });
    await app.listen(0);
    dataSource = app.get(DataSource);
  });

  beforeEach(async () => {
    await resetDemoMatch(dataSource);
    model.respond = new FakeLanguageModel().respond;
    model.requests.length = 0;
    model.pausedTill = 0;
  });

  afterEach(async () => {
    for (const client of clients) client.disconnect();
    clients = [];
    for (const other of others) await other.close();
    others = [];
    // A summary that is still being written would otherwise be settled during the next test.
    model.pausedTill = Date.now() + 60_000;
    model.respond = new FakeLanguageModel().respond;
    await sleep(50);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('jobs', () => {
    it('stores no job while the innings goes on', async () => {
      model.pausedTill = Date.now() + 60_000;
      await bowlAll(app, ALL_OUT.slice(0, -1));

      expect(await summaries()).toEqual([]);
      expect((await innings()).map(({ closed }) => closed)).toEqual([false]);
    });

    it('stores exactly one job when the innings ends, with the ball that ended it', async () => {
      model.pausedTill = Date.now() + 60_000;
      await bowlAll(app, ALL_OUT);

      const [first] = await innings();
      expect(first).toMatchObject({ number: 1, closed: true });
      expect(await summaries()).toEqual([
        {
          innings_id: first!.id,
          innings_number: 1,
          last_ball_sequence: 16,
          status: 'pending',
          highlights: null,
          sequence: null,
          attempts: 0,
          last_error: null,
          provider: null,
          model: null,
        },
      ]);
    });

    it('gives each innings of a match its own job, and the match no more', async () => {
      model.pausedTill = Date.now() + 60_000;
      await bowlAll(app, [...ALL_OUT, ...CHASE]);

      const rows = await summaries();
      const played = await innings();
      expect(rows.map((row) => row.innings_id)).toEqual(played.map(({ id }) => id));
      expect(rows.map((row) => [row.innings_number, row.last_ball_sequence])).toEqual([
        [1, 16],
        [2, 19],
      ]);
    });

    it('ignores the end of an innings that is reported twice', async () => {
      model.pausedTill = Date.now() + 60_000;
      await bowlAll(app, ALL_OUT);
      const [first] = await innings();
      const again = {
        matchId: DEMO_MATCH_ID,
        inningsId: first!.id,
        inningsNumber: 1,
        lastBallSequence: 15,
      };

      await dataSource.transaction(async (manager) => {
        await enqueueInningsSummary(manager, again);
        await enqueueInningsSummary(manager, again);
      });

      expect((await summaries()).map((row) => row.last_ball_sequence)).toEqual([16]);
    });

    it('gives an innings whose last ball is rolled back no job', async () => {
      model.pausedTill = Date.now() + 60_000;
      await bowlAll(app, ALL_OUT.slice(0, -1));

      await expect(
        dataSource.transaction(async (manager) => {
          await bowlWith(app, manager, wicket);
          throw new Error('rolled back on purpose');
        }),
      ).rejects.toThrow('rolled back on purpose');

      expect(await summaries()).toEqual([]);
      expect((await innings())[0]!.closed).toBe(false);
      await bowl(app, wicket);
      expect(await summaries()).toHaveLength(1);
    });

    it('lets one claim win when two processes want the same job, and settles it once', async () => {
      model.pausedTill = Date.now() + 60_000;
      await bowlAll(app, ALL_OUT);
      const first = new InningsSummaryJobs(dataSource, 60);
      const second = new InningsSummaryJobs(dataSource, 60);

      const claims = await Promise.all([first.claim(3, 600), second.claim(3, 600)]);

      const won = claims.filter((claim) => claim !== null);
      expect(won).toHaveLength(1);
      const job = won[0]!;
      const outcome = { status: 'ready', highlights: THREE, provider: 'p', model: 'm' } as const;
      expect(await first.finish({ ...job, attempts: job.attempts + 1 }, outcome)).toBeNull();
      expect(await first.finish(job, outcome)).toBe(1);
      expect(await second.finish(job, outcome)).toBeNull();
      const [row] = await summaries();
      expect(row).toMatchObject({ status: 'ready', sequence: 1, attempts: 1 });
    });

    it('takes over the job of a process that died while it wrote the summary', async () => {
      model.pausedTill = Date.now() + 60_000;
      await bowlAll(app, ALL_OUT);
      const dead = new InningsSummaryJobs(dataSource, 1);
      const lost = await dead.claim(3, 600);
      expect(lost).not.toBeNull();

      const alive = new InningsSummaryJobs(dataSource, 60);
      expect(await alive.claim(3, 600)).toBeNull();
      await sleep(1_100);
      const taken = await alive.claim(3, 600);

      expect(taken).toMatchObject({ inningsId: lost!.inningsId, attempts: 2 });
      const outcome = {
        status: 'unavailable',
        reason: 'test',
        provider: null,
        model: null,
      } as const;
      expect(await dead.finish(lost!, outcome)).toBeNull();
      expect(await alive.finish(taken!, outcome)).toBe(1);
    });
  });

  describe('writing', () => {
    it('writes three checked highlights from the facts of the innings alone', async () => {
      await bowlAll(app, ALL_OUT);

      const [row] = await settled(1);

      const [sent] = summaryRequests();
      const facts = factsOf(sent!);
      expect(facts).toMatchObject({
        innings: 1,
        total: { runs: 16, wickets: 10, overs: '2.4', score: '16/10' },
        howItEnded: 'all out',
        targetSet: 17,
      });
      expect(row).toMatchObject({
        status: 'ready',
        highlights: plainHighlights(facts),
        sequence: 1,
        attempts: 1,
        last_error: null,
        provider: 'fake',
        model: 'fake-model',
      });
      expect(row!.highlights).toHaveLength(3);
      expect(summaryRequests()).toHaveLength(1);
    });

    it('summarises the chase with the result, once the match is over', async () => {
      await bowlAll(app, [...ALL_OUT, ...CHASE]);

      const rows = await settled(2);

      expect(rows.map((row) => [row.status, row.sequence])).toEqual([
        ['ready', 1],
        ['ready', 2],
      ]);
      const chase = summaryRequests()
        .map(factsOf)
        .find((facts) => facts.innings === 2);
      expect(chase).toMatchObject({ result: expect.stringMatching(/ won by 10 wickets$/) });
    });

    it('tries an answer that fails the check again, and stores nothing made up', async () => {
      let calls = 0;
      model.respond = (sent) => {
        calls += 1;
        const highlights = plainHighlights(factsOf(sent));
        return JSON.stringify({ highlights: calls === 1 ? highlights.slice(0, 2) : highlights });
      };
      await bowlAll(app, ALL_OUT);

      expect(await waiting(1)).toMatchObject({
        status: 'pending',
        highlights: null,
        sequence: null,
        attempts: 1,
        last_error: 'rejected: 2 highlights, not 3',
      });
      await hurry();
      const [row] = await settled(1);

      expect(row).toMatchObject({ status: 'ready', attempts: 2, sequence: 1, last_error: null });
      expect(row!.highlights).toHaveLength(3);
      expect(calls).toBe(2);
    });

    it('gives up after three answers that fail the check, and the innings has no summary', async () => {
      model.respond = (sent) =>
        JSON.stringify({
          highlights: [...plainHighlights(factsOf(sent)), { title: 'x', description: 'y' }],
        });
      await bowlAll(app, ALL_OUT);

      for (let attempt = 1; attempt < 3; attempt += 1) {
        await waiting(attempt);
        await hurry();
      }
      const [row] = await settled(1);

      expect(row).toMatchObject({
        status: 'unavailable',
        highlights: null,
        attempts: 3,
        sequence: 1,
        last_error: 'rejected: 4 highlights, not 3',
      });
      expect(summaryRequests()).toHaveLength(3);
    });

    it.each([
      ['a timeout', 'timed out'],
      ['an outage', 'HTTP 503'],
    ])('tries again after %s, and waits longer each time', async (_name, reason) => {
      let calls = 0;
      model.respond = (sent) => {
        calls += 1;
        if (calls === 1) return FakeLanguageModel.unavailable(reason);
        return JSON.stringify({ highlights: plainHighlights(factsOf(sent)) });
      };
      await bowlAll(app, ALL_OUT);

      expect(await waiting(1)).toMatchObject({ status: 'pending', last_error: reason });
      const [wait] = await dataSource.query<{ seconds: string }[]>(
        `SELECT extract(epoch FROM next_attempt_at - now()) AS seconds FROM innings_summaries`,
      );
      // The first retry waits 5 seconds: the provider is not asked again at once.
      expect(Number(wait!.seconds)).toBeGreaterThan(3);
      await hurry();
      const [row] = await settled(1);

      expect(row).toMatchObject({ status: 'ready', attempts: 2 });
    });

    it('gives up at once when the provider refuses the request', async () => {
      model.respond = () => FakeLanguageModel.unavailable('HTTP 401', false);
      await bowlAll(app, ALL_OUT);

      const [row] = await settled(1);

      expect(row).toMatchObject({
        status: 'unavailable',
        attempts: 1,
        highlights: null,
        last_error: 'HTTP 401',
        provider: 'fake',
      });
    });

    it('waits while the quota is used up, and asks nothing meanwhile', async () => {
      model.pausedTill = Date.now() + 60_000;
      await bowlAll(app, ALL_OUT);
      await sleep(500);

      expect(summaryRequests()).toHaveLength(0);
      expect(await summaries()).toMatchObject([{ status: 'pending', attempts: 0 }]);
      model.pausedTill = 0;
      app.get(MatchChanges).announce(DEMO_MATCH_ID);
      expect(await settled(1)).toMatchObject([{ status: 'ready' }]);
    });

    it('keeps scoring while the model does not answer', async () => {
      const held: (() => void)[] = [];
      model.respond = (sent) =>
        new Promise((resolve) => {
          held.push(() => resolve(answerSummary(sent)));
        });
      await bowlAll(app, ALL_OUT);
      await until('the request', () => held.length === 1);

      await bowlAll(app, CHASE);

      expect(await lastBall()).toBe(19);
      expect((await innings()).every(({ closed }) => closed)).toBe(true);
      expect((await summaries()).map((row) => row.status)).toEqual(['generating', 'pending']);
      model.respond = new FakeLanguageModel().respond;
      held[0]!();
      expect((await settled(2)).map((row) => row.status)).toEqual(['ready', 'ready']);
    });

    it('writes a summary once, however many processes there are', async () => {
      const otherModel = new FakeLanguageModel();
      const other = await createTestApp({ keepData: true, summaryModel: otherModel });
      others.push(other);

      await bowlAll(app, ALL_OUT);
      const [row] = await settled(1);
      await sleep(300);

      expect(row).toMatchObject({ status: 'ready', sequence: 1, attempts: 1 });
      expect(summaryRequests().length + summaryRequests(otherModel).length).toBe(1);
    });

    it('finishes the summaries of a server that stopped, after a restart', async () => {
      // This process takes no part: the quota of its model is used up.
      model.pausedTill = Date.now() + 60_000;
      // A server that stops while it waits for the model: its claim is left behind.
      const stopping = new FakeLanguageModel();
      stopping.respond = () => new Promise<string>(() => undefined);
      const stopped = await createTestApp({ keepData: true, summaryModel: stopping });
      await bowlAll(app, [...ALL_OUT, ...CHASE]);
      await until('the request', () => summaryRequests(stopping).length === 1);
      await stopped.close();
      expect((await summaries()).map((row) => [row.status, row.attempts])).toEqual([
        ['generating', 1],
        ['pending', 0],
      ]);
      // As when its lease of two minutes has run out.
      await dataSource.query(
        `UPDATE innings_summaries SET next_attempt_at = now() WHERE status = 'generating'`,
      );

      const restarted = new FakeLanguageModel();
      others.push(await createTestApp({ keepData: true, summaryModel: restarted }));
      const rows = await settled(2);

      expect(rows.map((row) => [row.status, row.attempts])).toEqual([
        ['ready', 2],
        ['ready', 1],
      ]);
      // Numbered in the order they were finished, which is the order they were due in.
      expect(rows.map((row) => row.sequence).sort()).toEqual([1, 2]);
      expect(summaryRequests(restarted)).toHaveLength(2);
      expect(summaryRequests(stopping)).toHaveLength(1);
      expect(summaryRequests()).toHaveLength(0);
    });
  });

  describe('constraints', () => {
    const ready = (highlights: unknown) => JSON.stringify(highlights);
    let inningsId: string;

    beforeEach(async () => {
      model.pausedTill = Date.now() + 60_000;
      await bowlAll(app, ALL_OUT);
      inningsId = (await innings())[0]!.id;
    });

    const insert = (columns: Record<string, unknown>) => {
      const all = {
        match_id: DEMO_MATCH_ID,
        innings_id: inningsId,
        innings_number: 1,
        last_ball_sequence: 16,
        ...columns,
      };
      const names = Object.keys(all);
      return dataSource.query(
        `INSERT INTO innings_summaries (${names.join(', ')})
         VALUES (${names.map((_name, index) => `$${index + 1}`).join(', ')})`,
        Object.values(all),
      );
    };
    const settle = (columns: string, values: unknown[]) =>
      dataSource.query(`UPDATE innings_summaries SET ${columns}`, values);

    it('allows one summary for each innings', async () => {
      await expect(insert({})).rejects.toThrow('innings_summaries_innings_id_key');
    });

    it('allows a summary only of an innings of the same match, after one of its balls', async () => {
      await dataSource.query('DELETE FROM innings_summaries');
      await expect(insert({ match_id: 'another-match' })).rejects.toThrow(
        /innings_summaries_\w+_fkey/,
      );
      await expect(insert({ last_ball_sequence: 999 })).rejects.toThrow(
        'innings_summaries_last_ball_fkey',
      );
    });

    it.each([
      [
        'two highlights',
        [
          { title: 'a', description: 'b' },
          { title: 'c', description: 'd' },
        ],
      ],
      [
        'four highlights',
        Array.from({ length: 4 }, (_, index) => ({ title: `t${index}`, description: 'd' })),
      ],
      [
        'an empty title',
        [
          { title: ' ', description: 'b' },
          { title: 'c', description: 'd' },
          { title: 'e', description: 'f' },
        ],
      ],
      [
        'a description that is not text',
        [
          { title: 'a', description: 3 },
          { title: 'c', description: 'd' },
          { title: 'e', description: 'f' },
        ],
      ],
      [
        'a title that is too long',
        [
          { title: 'x'.repeat(61), description: 'b' },
          { title: 'c', description: 'd' },
          { title: 'e', description: 'f' },
        ],
      ],
      ['no list', { title: 'a', description: 'b' }],
    ])('refuses highlights with %s', async (_name, highlights) => {
      await expect(
        settle(
          `status = 'ready', sequence = 1, highlights = $1::jsonb, provider = 'p', model = 'm',
           completed_at = now()`,
          [ready(highlights)],
        ),
      ).rejects.toThrow('innings_summaries_three_highlights');
    });

    it('refuses a ready summary without highlights, a number or a model', async () => {
      const three = ready(THREE);
      await expect(
        settle(
          `status = 'ready', sequence = 1, provider = 'p', model = 'm', completed_at = now()`,
          [],
        ),
      ).rejects.toThrow('innings_summaries_ready_has_highlights');
      await expect(
        settle(
          `status = 'ready', highlights = $1::jsonb, provider = 'p', model = 'm', completed_at = now()`,
          [three],
        ),
      ).rejects.toThrow('innings_summaries_finished_has_sequence');
      await expect(
        settle(`status = 'ready', sequence = 1, highlights = $1::jsonb, completed_at = now()`, [
          three,
        ]),
      ).rejects.toThrow('innings_summaries_ready_has_model');
      await expect(
        settle(
          `status = 'ready', sequence = 1, highlights = $1::jsonb, provider = 'p', model = 'm'`,
          [three],
        ),
      ).rejects.toThrow('innings_summaries_finished_has_time');
    });

    it('refuses highlights on a summary that is not ready, and a claim without a lease', async () => {
      await expect(settle(`highlights = $1::jsonb`, [ready(THREE)])).rejects.toThrow(
        'innings_summaries_ready_has_highlights',
      );
      await expect(settle(`status = 'generating'`, [])).rejects.toThrow(
        'innings_summaries_generating_has_lease',
      );
    });
  });

  describe('the API', () => {
    const get = (matchId: string, inningsId: string) =>
      request(app.getHttpServer()).get(`/api/${inningsSummaryPath(matchId, inningsId)}`);

    it('tells that the innings is still being played, and gives no summary', async () => {
      await bowlAll(app, ALL_OUT.slice(0, 3));
      const [open] = await innings();

      const response = await get(DEMO_MATCH_ID, open!.id).expect(200);

      expect(inningsAiSummarySchema.parse(response.body)).toMatchObject({
        inningsId: open!.id,
        innings: 1,
        round: 1,
        score: { runs: 5, wickets: 1, legalBalls: 3, overs: '0.3' },
        status: 'in_progress',
        highlights: null,
        summarySeq: null,
        generatedAt: null,
      });
      expect(response.headers['cache-control']).toBe('no-cache');
    });

    it('tells that the summary is being written', async () => {
      model.pausedTill = Date.now() + 60_000;
      await bowlAll(app, ALL_OUT);
      const [first] = await innings();

      const response = await get(DEMO_MATCH_ID, first!.id).expect(200);

      expect(response.body).toMatchObject({
        status: 'pending',
        highlights: null,
        summarySeq: null,
      });
    });

    it('gives the stored summary, with the innings and its final score', async () => {
      await bowlAll(app, ALL_OUT);
      const [row] = await settled(1);
      const detail = matchDetailSchema.parse(
        (await request(app.getHttpServer()).get(`/api/${matchPath(DEMO_MATCH_ID)}`)).body,
      );
      const first = detail.innings[0]!;

      const response = await get(DEMO_MATCH_ID, first.id).expect(200);

      const summary = inningsAiSummarySchema.parse(response.body);
      expect(summary).toMatchObject({
        matchId: DEMO_MATCH_ID,
        inningsId: row!.innings_id,
        innings: 1,
        battingTeam: { id: first.battingTeamId },
        score: { runs: 16, wickets: 10, legalBalls: 16, overs: '2.4' },
        status: 'ready',
        highlights: row!.highlights,
        summarySeq: 1,
      });
      expect(Date.parse(summary.generatedAt!)).toBeGreaterThan(Date.now() - 60_000);
    });

    it('tells that the innings has no summary when none could be written', async () => {
      model.respond = () => FakeLanguageModel.unavailable('HTTP 401', false);
      await bowlAll(app, ALL_OUT);
      await settled(1);
      const [first] = await innings();

      const response = await get(DEMO_MATCH_ID, first!.id).expect(200);

      expect(response.body).toMatchObject({
        status: 'unavailable',
        highlights: null,
        summarySeq: 1,
        generatedAt: null,
      });
    });

    it('knows no innings of another match, no unknown innings and no unknown match', async () => {
      await bowlAll(app, ALL_OUT.slice(0, 3));
      const [open] = await innings();

      expect((await get('no-such-match', open!.id).expect(404)).body).toMatchObject({
        message: 'Match not found',
      });
      expect(
        (await get(DEMO_MATCH_ID, '6f1d4c2e-8a3b-4c5d-9e6f-7a8b9c0d1e2f').expect(404)).body,
      ).toMatchObject({ message: 'Innings not found' });
    });

    it.each([['not-a-uuid'], ['1'], ["'%20OR%201=1"]])(
      'turns down the innings ID %s',
      async (id) => {
        await get(DEMO_MATCH_ID, id).expect(400);
      },
    );
  });

  describe('live', () => {
    /** Every summary event came after the ball that ended its innings, on the same connection. */
    const expectBallFirst = async (client: LiveClient) => {
      const rows = await summaries();
      for (const [index, message] of client.messages.entries()) {
        if (message.type !== 'innings:summary' && message.type !== 'innings:summary:unavailable') {
          continue;
        }
        const row = rows.find((each) => each.innings_id === message.inningsId)!;
        const ballAt = client.messages.findIndex(
          (other) => other.type === 'ball' && other.seq === row.last_ball_sequence,
        );
        expect(ballAt).toBeGreaterThanOrEqual(0);
        expect(ballAt).toBeLessThan(index);
      }
    };

    it.each(transports)(
      'sends the summary over %s once it is stored, after the ball that ended the innings',
      async (_name, connectTo) => {
        const client = await connect(connectTo);
        await bowlAll(app, ALL_OUT);

        await until('the summary', () => client.summaryEvents.length === 1);

        const [row] = await summaries();
        expect(client.summaryEvents).toEqual([
          {
            type: 'innings:summary',
            matchId: DEMO_MATCH_ID,
            inningsId: row!.innings_id,
            highlights: row!.highlights,
            summarySeq: row!.sequence,
          },
        ]);
        expect(row!.status).toBe('ready');
        await expectBallFirst(client);
      },
    );

    it('sends nothing while the innings goes on', async () => {
      const client = await connect(connectPlain);
      await bowlAll(app, ALL_OUT.slice(0, -1));
      await sleep(1_200);

      expect(client.balls).toHaveLength(15);
      expect(client.summaryEvents).toEqual([]);
    });

    it('holds a summary back until the client has the ball that ended the innings', async () => {
      await bowlAll(app, ALL_OUT);
      await settled(1);

      // From the first ball: the summary is ready, but the client has none of the balls yet.
      const client = await connect(connectPlain, { since: 0, summarySince: 0 });
      await until('the summary', () => client.summaryEvents.length === 1);

      expect(client.balls).toEqual(Array.from({ length: 16 }, (_, index) => index + 1));
      await expectBallFirst(client);
    });

    it.each(transports)(
      'shows the end of an innings in the first score of a client that connects just after it, over %s',
      async (_name, connectTo) => {
        // Somebody follows the match, so the server knows its score already.
        const first = await connect(connectTo, { include: 'match,summaries' });
        await bowlAll(app, ALL_OUT.slice(0, -1));
        await until('the score after 15 balls', () =>
          first.messages.some(
            (message) => message.type === 'match' && message.match.lastSequence === 15,
          ),
        );
        // The ball that ends the innings, the last wicket of ALL_OUT, is stored, and the server
        // does not hear of it: it is not announced, and the check for missed changes finds
        // nothing new.
        const matches = app.get(MatchesService);
        const known = await matches.versions([DEMO_MATCH_ID]);
        const versions = jest.spyOn(matches, 'versions').mockResolvedValue(known);
        try {
          await dataSource.transaction((manager) => bowlWith(app, manager, wicket));
          // Its summary is finished before the next client connects, which is sent only the
          // summaries finished after that.
          const [row] = await settled(1);
          const late = await connect(connectTo, { include: 'match,summaries', since: 15 });
          await until('a score', () => late.messages.some(({ type }) => type === 'match'));
          await sleep(600);

          const scores = late.messages.flatMap((message) =>
            message.type === 'match' ? [message.match] : [],
          );
          // The first score already shows the innings over, so the client reads its summary from
          // the API instead of waiting for news that will not come.
          expect(scores[0]).toMatchObject({ lastSequence: 16 });
          expect(scores[0]!.innings).toContainEqual(
            expect.objectContaining({ id: row!.innings_id, closed: true }),
          );
          expect(late.summaryEvents).toEqual([]);
        } finally {
          versions.mockRestore();
        }
      },
    );

    it('tells the client when an innings will have no summary', async () => {
      model.respond = () => FakeLanguageModel.unavailable('HTTP 401', false);
      const client = await connect(connectSocketIo);
      await bowlAll(app, ALL_OUT);

      await until('the news', () => client.summaryEvents.length === 1);

      const [row] = await summaries();
      expect(client.summaryEvents).toEqual([
        {
          type: 'innings:summary:unavailable',
          matchId: DEMO_MATCH_ID,
          inningsId: row!.innings_id,
          summarySeq: 1,
        },
      ]);
    });

    it.each(transports)(
      'brings a client that was away over %s every summary it missed, each once',
      async (_name, connectTo) => {
        const first = await connect(connectTo);
        await bowlAll(app, ALL_OUT);
        await until('the first summary', () => first.summaries.length === 1);
        const since = first.balls.at(-1)!;
        first.disconnect();

        await bowlAll(app, CHASE);
        await settled(2);
        const back = await connect(connectTo, { since, summarySince: 1 });
        await until('the missed summary', () => back.summaries.length === 1);
        await sleep(600);

        expect(back.summaries).toEqual([2]);
        expect(back.summaryEvents[0]).toMatchObject({ type: 'innings:summary' });
        await expectBallFirst(back);
        // Nothing twice for a client that has everything.
        const current = await connect(connectTo, { since: await lastBall(), summarySince: 2 });
        await sleep(600);
        expect(current.summaryEvents).toEqual([]);
      },
    );

    it('sends summaries only to clients that ask for them', async () => {
      const other = await connect(connectPlain, { include: 'match,commentary,chat,predictions' });
      const asking = await connect(connectPlain);
      await bowlAll(app, ALL_OUT);

      await until('the summary', () => asking.summaryEvents.length === 1);
      await sleep(300);

      expect(other.summaryEvents).toEqual([]);
      expect(other.balls).toHaveLength(16);
    });
  });
});

describe('AI innings summaries without a model', () => {
  let app: TestApp;
  let dataSource: DataSource;

  beforeAll(async () => {
    app = await createTestApp({ summaryModel: new UnconfiguredLanguageModel() });
    dataSource = app.get(DataSource);
  });

  afterAll(async () => {
    await app.close();
  });

  it('marks every summary unavailable, and still ends the innings and the match', async () => {
    await resetDemoMatch(dataSource);
    await bowlAll(app, [...ALL_OUT, ...CHASE]);

    const deadline = Date.now() + 10_000;
    let rows: { status: string; last_error: string | null; highlights: unknown }[] = [];
    while (Date.now() < deadline) {
      rows = await dataSource.query('SELECT status, last_error, highlights FROM innings_summaries');
      if (rows.length === 2 && rows.every((row) => row.status === 'unavailable')) break;
      await sleep(50);
    }

    expect(rows).toEqual([
      { status: 'unavailable', last_error: 'summaries are off', highlights: null },
      { status: 'unavailable', last_error: 'summaries are off', highlights: null },
    ]);
    const [match] = await dataSource.query<{ status: string }[]>(
      'SELECT status FROM matches WHERE id = $1',
      [DEMO_MATCH_ID],
    );
    expect(match!.status).toBe('completed');
  });
});

/** Three highlights that keep to the rules of the table, for rows that are written by hand. */
const THREE: InningsHighlight[] = [
  { title: 'First', description: 'The first highlight.' },
  { title: 'Second', description: 'The second highlight.' },
  { title: 'Third', description: 'The third highlight.' },
];
