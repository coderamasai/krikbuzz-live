import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import {
  API_ROUTES,
  DEMO_MATCH_ID,
  matchPushSubscriptionsPath,
  PUSH_ERROR_CODES,
  PUSH_RATE_LIMIT,
  PUSH_SUBSCRIPTIONS_PER_USER,
  wicketAlertPayloadSchema,
} from '@krikbuzz/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import type { PushOutcome } from '../../src/push/push-sender.js';
import { MAX_DELIVERY_ATTEMPTS } from '../../src/push/retry-schedule.js';
import { WicketAlertWorker } from '../../src/push/wicket-alert.worker.js';
import { enqueueWicketAlert } from '../../src/push/wicket-alerts.js';
import { bowl, bowlAll, dot, runs, wicket, wide } from './bowl.js';
import { createFans, type Fan } from './fans.js';
import { FAKE_VAPID_PUBLIC_KEY, FakePushSender } from './fake-push-sender.js';
import { connectPlain, portOf, until, type LiveClient } from './live-client.js';
import { createTestApp, resetDemoMatch, type TestApp } from './test-app.js';

interface SubscriptionBody {
  endpoint: string;
  expirationTime: null;
  keys: { p256dh: string; auth: string };
}

interface AlertRow {
  ball_sequence: number;
  status: string;
  delivered: number;
  failed: number;
  removed: number;
}

interface DeliveryRow {
  ball_sequence: number;
  endpoint: string;
  status: string;
  attempts: number;
  last_error: string | null;
  /** Until the next attempt; negative once it is due. */
  due_in: number;
}

/** What a browser's `PushSubscription.toJSON()` gives: a P-256 point starts with 0x04. */
const browserSubscription = (host = 'fcm.googleapis.com'): SubscriptionBody => ({
  endpoint: `https://${host}/fcm/send/${randomUUID()}`,
  expirationTime: null,
  keys: {
    p256dh: Buffer.concat([Buffer.from([4]), randomBytes(64)]).toString('base64url'),
    auth: randomBytes(16).toString('base64url'),
  },
});

const path = (matchId = DEMO_MATCH_ID) => `/api/${matchPushSubscriptionsPath(matchId)}`;

/** Waits for an answer from the database. */
async function eventually<T>(
  what: string,
  read: () => Promise<T>,
  isDone: (value: T) => boolean,
  timeoutMs = 10_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (isDone(value)) return value;
    if (Date.now() > deadline)
      throw new Error(`Timed out waiting for ${what}: ${JSON.stringify(value)}`);
    await sleep(20);
  }
}

describe('wicket alerts by Web Push', () => {
  let app: TestApp;
  let dataSource: DataSource;
  const sender = new FakePushSender();
  let others: TestApp[] = [];
  let clients: LiveClient[] = [];
  let letGo: (() => void)[] = [];
  /** A push service that does not answer until the test is over. */
  const silence = () =>
    new Promise<PushOutcome>((resolve) => {
      letGo.push(() => resolve({ status: 'failed', reason: 'let go' }));
    });

  const subscribe = (fan: Pick<Fan, 'token'> | null, body: object, matchId = DEMO_MATCH_ID) => {
    const call = request(app.getHttpServer()).post(path(matchId));
    return (fan ? call.set('Authorization', `Bearer ${fan.token}`) : call).send(body);
  };
  const unsubscribe = (fan: Pick<Fan, 'token'> | null, body: object, matchId = DEMO_MATCH_ID) => {
    const call = request(app.getHttpServer()).delete(path(matchId));
    return (fan ? call.set('Authorization', `Bearer ${fan.token}`) : call).send(body);
  };
  const stored = () =>
    dataSource.query<
      { user_id: string; match_id: string; endpoint: string; p256dh: string; auth: string }[]
    >(
      `SELECT user_id, match_id, endpoint, p256dh, auth FROM push_subscriptions
       ORDER BY created_at, id`,
    );
  const alerts = () =>
    dataSource.query<AlertRow[]>(
      `SELECT ball_sequence, status, delivered, failed, removed FROM wicket_alerts
       ORDER BY ball_sequence`,
    );
  /** Waits until every alert is finished, and there are this many. */
  const finished = (count: number) =>
    eventually(
      `${count} finished alerts`,
      alerts,
      (rows) =>
        rows.length === count &&
        rows.every((row) => row.status !== 'pending' && row.status !== 'sending'),
    );
  const deliveries = () =>
    dataSource.query<DeliveryRow[]>(
      `SELECT ball_sequence, endpoint, status, attempts, last_error,
              extract(epoch FROM next_attempt_at - clock_timestamp())::float8 AS due_in
       FROM wicket_alert_deliveries
       JOIN push_subscriptions ON push_subscriptions.id = subscription_id
       ORDER BY ball_sequence, push_subscriptions.created_at`,
    );
  /** Waits until the deliveries have come to these states, in the order of the browsers. */
  const deliveriesAre = (...states: [status: string, attempts: number][]) =>
    eventually(
      `deliveries ${JSON.stringify(states)}`,
      deliveries,
      (rows) =>
        JSON.stringify(rows.map(({ status, attempts }) => [status, attempts])) ===
        JSON.stringify(states),
    );
  /** Lets the time until the next attempt pass at once. */
  const passRetryDelay = async () => {
    await dataSource.query(
      `UPDATE wicket_alert_deliveries SET next_attempt_at = now() WHERE status = 'pending'`,
    );
    app.get(WicketAlertWorker).poke();
  };
  /** What a crashed process leaves behind, once its lease has ended. */
  const endLeases = () =>
    dataSource.query(
      `UPDATE wicket_alert_deliveries SET lease_until = now() - interval '1 second'
       WHERE status = 'sending'`,
    );
  /** How often each browser was sent each wicket. */
  const copies = () => {
    const counts = new Map<string, number>();
    for (const { endpoint, notificationId } of sender.sent) {
      const key = `${notificationId} ${endpoint}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  };
  /**
   * The alert of a wicket that fell some time ago, as a server leaves it that crashed right
   * after the ball: stored, and nothing else. Its followers, or only the given one, were there
   * before it.
   */
  const alertFromBefore = async (age: string, onlyFollower?: Fan) => {
    const sequence = await bowl(app, dot);
    await dataSource.query(
      `UPDATE balls SET wicket = 'bowled', dismissed_player_id = striker_id
       WHERE match_id = $1 AND sequence = $2`,
      [DEMO_MATCH_ID, sequence],
    );
    await dataSource.query(
      `UPDATE push_subscriptions SET created_at = created_at - $1::interval - interval '1 minute'
       WHERE $2::uuid IS NULL OR user_id = $2`,
      [age, onlyFollower?.id ?? null],
    );
    await dataSource.query(
      `INSERT INTO wicket_alerts (match_id, ball_sequence, created_at)
       VALUES ($1, $2, now() - $3::interval)`,
      [DEMO_MATCH_ID, sequence, age],
    );
    return sequence;
  };
  const lastSequence = async () =>
    (
      await dataSource.query<{ last_sequence: number }[]>(
        'SELECT last_sequence FROM matches WHERE id = $1',
        [DEMO_MATCH_ID],
      )
    )[0]!.last_sequence;
  /** Two fans, each with a browser that follows the demo match. */
  const twoFollowers = async () => {
    const fans = await createFans(app, 'Amaya Follower', 'Bram Follower');
    const browsers = [
      browserSubscription(),
      browserSubscription('updates.push.services.mozilla.com'),
    ];
    for (const [index, fan] of fans.entries()) {
      await subscribe(fan, browsers[index]!).expect(201);
    }
    return { fans, browsers };
  };

  beforeAll(async () => {
    app = await createTestApp({ pushSender: sender });
    await app.listen(0);
    dataSource = app.get(DataSource);
  });

  beforeEach(async () => {
    await resetDemoMatch(dataSource);
    sender.sent.length = 0;
    sender.behaviour = () => ({ status: 'delivered' });
  });

  afterEach(async () => {
    for (const client of clients) client.disconnect();
    clients = [];
    for (const release of letGo) release();
    letGo = [];
    for (const other of others) await other.close();
    others = [];
    sender.behaviour = () => ({ status: 'delivered' });
    // An alert that is still being sent would otherwise finish during the next test.
    await passRetryDelay();
    await eventually('no alert in flight', alerts, (rows) =>
      rows.every((row) => row.status !== 'sending' && row.status !== 'pending'),
    );
  });

  afterAll(async () => {
    await app.close();
  });

  describe('the public key', () => {
    it('is for signed-in fans only', async () => {
      await request(app.getHttpServer()).get(`/api/${API_ROUTES.pushKey}`).expect(401);
    });

    it('is the VAPID public key, never cached', async () => {
      const [fan] = await createFans(app, 'Key Reader');
      const response = await request(app.getHttpServer())
        .get(`/api/${API_ROUTES.pushKey}`)
        .set('Authorization', `Bearer ${fan!.token}`)
        .expect(200);

      expect(response.body).toEqual({ publicKey: FAKE_VAPID_PUBLIC_KEY });
      expect(response.headers['cache-control']).toBe('no-store');
    });
  });

  describe('subscribing', () => {
    it('is for signed-in fans only, and stores nothing otherwise', async () => {
      await subscribe(null, browserSubscription()).expect(401);
      await request(app.getHttpServer())
        .post(path())
        .set('Authorization', 'Bearer not-a-token')
        .send(browserSubscription())
        .expect(401);

      expect(await stored()).toEqual([]);
    });

    it('stores the browser for the fan and the match, and answers without its secrets', async () => {
      const [fan] = await createFans(app, 'Subscriber');
      const browser = browserSubscription();

      const response = await subscribe(fan!, browser).expect(201);

      expect(response.body).toEqual({ matchId: DEMO_MATCH_ID, subscribed: true });
      expect(response.headers['cache-control']).toBe('no-store');
      expect(await stored()).toEqual([
        {
          user_id: fan!.id,
          match_id: DEMO_MATCH_ID,
          endpoint: browser.endpoint,
          p256dh: browser.keys.p256dh,
          auth: browser.keys.auth,
        },
      ]);
    });

    it('keeps one row for a browser that subscribes again, with its newest keys', async () => {
      const [fan] = await createFans(app, 'Resubscriber');
      const browser = browserSubscription();
      await subscribe(fan!, browser).expect(201);
      const renewed = { ...browserSubscription(), endpoint: browser.endpoint };

      await subscribe(fan!, renewed).expect(201);

      expect(await stored()).toEqual([
        expect.objectContaining({ endpoint: browser.endpoint, p256dh: renewed.keys.p256dh }),
      ]);
    });

    it('gives a shared browser to the fan who subscribed it last', async () => {
      const [first, second] = await createFans(app, 'First Fan', 'Second Fan');
      const browser = browserSubscription();
      await subscribe(first!, browser).expect(201);

      await subscribe(second!, browser).expect(201);

      expect((await stored()).map(({ user_id }) => user_id)).toEqual([second!.id]);
    });

    it(`keeps the newest ${PUSH_SUBSCRIPTIONS_PER_USER} browsers of a fan for a match`, async () => {
      const [fan] = await createFans(app, 'Many Browsers');
      const browsers = Array.from({ length: PUSH_SUBSCRIPTIONS_PER_USER + 1 }, () =>
        browserSubscription(),
      );
      for (const browser of browsers) await subscribe(fan!, browser).expect(201);

      expect((await stored()).map(({ endpoint }) => endpoint).sort()).toEqual(
        browsers
          .slice(1)
          .map(({ endpoint }) => endpoint)
          .sort(),
      );
    });

    it.each([
      ['an address that is not a push service', { endpoint: 'https://attacker.example/collect' }],
      ['a push service over http', { endpoint: 'http://fcm.googleapis.com/fcm/send/x' }],
      [
        'a push service on another port',
        { endpoint: 'https://fcm.googleapis.com:8443/fcm/send/x' },
      ],
      ['an address with a user', { endpoint: 'https://user@fcm.googleapis.com/fcm/send/x' }],
      [
        'a host that only ends like a push service',
        { endpoint: 'https://evilfcm.googleapis.com.example/x' },
      ],
      ['an address on the local network', { endpoint: 'https://127.0.0.1/fcm/send/x' }],
      [
        'a key that is no P-256 point',
        { keys: { p256dh: 'not-a-key', auth: randomBytes(16).toString('base64url') } },
      ],
      [
        'an auth secret of the wrong size',
        { keys: { p256dh: browserSubscription().keys.p256dh, auth: 'short' } },
      ],
      ['no keys', { keys: undefined }],
      ['an unknown field', { extra: true }],
    ])('refuses %s with 400', async (_case, change) => {
      const [fan] = await createFans(app, 'Bad Subscriber');

      const response = await subscribe(fan!, { ...browserSubscription(), ...change }).expect(400);

      expect(response.body).toMatchObject({ statusCode: 400 });
      expect(await stored()).toEqual([]);
    });

    it('answers 404 for a match that does not exist', async () => {
      const [fan] = await createFans(app, 'Lost Subscriber');

      const response = await subscribe(fan!, browserSubscription(), 'no-such-match').expect(404);

      expect(response.body).toMatchObject({ statusCode: 404, message: 'Match not found' });
      expect(await stored()).toEqual([]);
    });

    it(`allows ${PUSH_RATE_LIMIT.requests} changes a minute for each fan, then answers 429`, async () => {
      const [fan, other] = await createFans(app, 'Busy Subscriber', 'Calm Subscriber');
      for (let attempt = 0; attempt < PUSH_RATE_LIMIT.requests; attempt += 1) {
        if (attempt % 2 === 0) await subscribe(fan!, browserSubscription()).expect(201);
        else await unsubscribe(fan!, { endpoint: browserSubscription().endpoint }).expect(204);
      }

      const refused = await subscribe(fan!, browserSubscription()).expect(429);

      expect(refused.body).toMatchObject({ statusCode: 429, code: PUSH_ERROR_CODES.rateLimited });
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
      // Counted for each fan.
      await subscribe(other!, browserSubscription()).expect(201);
    });
  });

  describe('unsubscribing', () => {
    it('is for signed-in fans only', async () => {
      const [fan] = await createFans(app, 'Leaver');
      const browser = browserSubscription();
      await subscribe(fan!, browser).expect(201);

      await unsubscribe(null, { endpoint: browser.endpoint }).expect(401);

      expect(await stored()).toHaveLength(1);
    });

    it('removes the browser of the fan, and is no error the second time', async () => {
      const [fan] = await createFans(app, 'Leaver');
      const browser = browserSubscription();
      const kept = browserSubscription();
      await subscribe(fan!, browser).expect(201);
      await subscribe(fan!, kept).expect(201);

      await unsubscribe(fan!, { endpoint: browser.endpoint }).expect(204);
      await unsubscribe(fan!, { endpoint: browser.endpoint }).expect(204);

      expect((await stored()).map(({ endpoint }) => endpoint)).toEqual([kept.endpoint]);
    });

    it("never removes another fan's browser", async () => {
      const [owner, stranger] = await createFans(app, 'Owner', 'Stranger');
      const browser = browserSubscription();
      await subscribe(owner!, browser).expect(201);

      await unsubscribe(stranger!, { endpoint: browser.endpoint }).expect(204);

      expect((await stored()).map(({ user_id }) => user_id)).toEqual([owner!.id]);
    });

    it('validates the body and the match', async () => {
      const [fan] = await createFans(app, 'Careless Leaver');

      await unsubscribe(fan!, {}).expect(400);
      await unsubscribe(fan!, { endpoint: 'x', extra: 1 }).expect(400);
      await unsubscribe(fan!, { endpoint: 'x' }, 'no-such-match').expect(404);
    });

    it('may be sent by the web client from its own origin, as in production', async () => {
      const preflight = await request(app.getHttpServer())
        .options(path())
        .set('Origin', 'http://localhost:5173')
        .set('Access-Control-Request-Method', 'DELETE')
        .set('Access-Control-Request-Headers', 'authorization,content-type');

      expect(preflight.status).toBe(204);
      expect(preflight.headers['access-control-allow-origin']).toBe('http://localhost:5173');
      expect(preflight.headers['access-control-allow-methods']).toContain('DELETE');
      expect(preflight.headers['access-control-allow-headers']).toContain('authorization');
    });
  });

  describe('alerts', () => {
    it('sends one alert for a wicket to every browser of the match, with facts of the match only', async () => {
      const { fans, browsers } = await twoFollowers();
      const [home] = await dataSource.query<{ name: string; code: string }[]>(
        `SELECT teams.name, teams.code FROM matches JOIN teams ON teams.id = matches.home_team_id
         WHERE matches.id = $1`,
        [DEMO_MATCH_ID],
      );

      await bowlAll(app, [dot, runs(4)]);
      const sequence = await bowl(app, wicket);

      expect(await finished(1)).toEqual([
        { ball_sequence: sequence, status: 'sent', delivered: 2, failed: 0, removed: 0 },
      ]);
      expect(sender.sent.map(({ endpoint }) => endpoint).sort()).toEqual(
        browsers.map(({ endpoint }) => endpoint).sort(),
      );
      const [ball] = await dataSource.query<{ dismissed: string; bowler: string }[]>(
        `SELECT dismissed.name AS dismissed, bowler.name AS bowler FROM balls
         JOIN players dismissed ON dismissed.id = balls.dismissed_player_id
         JOIN players bowler ON bowler.id = balls.bowler_id
         WHERE match_id = $1 AND sequence = $2`,
        [DEMO_MATCH_ID, sequence],
      );
      const bowlerSurname = ball!.bowler.split(' ').at(-1)!;
      for (const { payload } of sender.sent) {
        expect(JSON.parse(payload)).toEqual({
          type: 'wicket',
          matchId: DEMO_MATCH_ID,
          sequence,
          title: `Wicket! ${home!.code} 4/1`,
          body: `${ball!.dismissed} b ${bowlerSurname}. ${home!.name} are 4/1 after 0.3 overs.`,
        });
        expect(wicketAlertPayloadSchema.parse(JSON.parse(payload))).toBeTruthy();
        // Nothing about the fans or their browsers.
        for (const fan of fans) {
          expect(payload).not.toContain(fan.name);
          expect(payload).not.toContain(fan.id);
        }
        for (const browser of browsers) {
          expect(payload).not.toContain(browser.endpoint);
          expect(payload).not.toContain(browser.keys.auth);
        }
      }
    });

    it('sends nothing for balls without a wicket', async () => {
      await twoFollowers();

      await bowlAll(app, [dot, runs(1), runs(4), runs(6), wide]);
      await sleep(300);

      expect(await alerts()).toEqual([]);
      expect(sender.sent).toEqual([]);
    });

    it('stores no alert when nobody follows the match', async () => {
      await bowl(app, wicket);
      await sleep(300);

      expect(await alerts()).toEqual([]);
      expect(sender.sent).toEqual([]);
    });

    it('sends each wicket once, however often it is stored and however many servers send', async () => {
      await twoFollowers();
      const other = await createTestApp({ keepData: true, pushSender: sender });
      others.push(other);

      const first = await bowl(app, wicket);
      const second = await bowl(app, wicket);
      // A second attempt to store the alert of the same ball changes nothing.
      const again = await dataSource.transaction((manager) =>
        enqueueWicketAlert(manager, { matchId: DEMO_MATCH_ID, sequence: first }),
      );

      expect(again).toBe(false);
      expect(
        (await finished(2)).map(({ ball_sequence, status }) => [ball_sequence, status]),
      ).toEqual([
        [first, 'sent'],
        [second, 'sent'],
      ]);
      await sleep(300);
      const sequences = sender.sent.map(
        ({ payload }) => (JSON.parse(payload) as { sequence: number }).sequence,
      );
      expect(sequences.sort((a, b) => a - b)).toEqual([first, first, second, second]);
    });

    it('removes a subscription that the push service no longer knows, and keeps the others', async () => {
      const { fans, browsers } = await twoFollowers();
      const expired = browsers[0]!.endpoint;
      sender.behaviour = ({ endpoint }) =>
        endpoint === expired ? { status: 'gone' } : { status: 'delivered' };

      const sequence = await bowl(app, wicket);

      expect(await finished(1)).toEqual([
        { ball_sequence: sequence, status: 'sent', delivered: 1, failed: 0, removed: 1 },
      ]);
      expect((await stored()).map(({ user_id }) => user_id)).toEqual([fans[1]!.id]);
    });

    it('takes what still waits for a browser away with its subscription', async () => {
      const { browsers } = await twoFollowers();
      const expired = browsers[0]!.endpoint;
      sender.behaviour = ({ endpoint }) =>
        endpoint === expired ? { status: 'failed', reason: 'HTTP 503' } : { status: 'delivered' };
      await bowl(app, wicket);
      await deliveriesAre(['pending', 1], ['sent', 1]);

      sender.behaviour = ({ endpoint }) =>
        endpoint === expired ? { status: 'gone' } : { status: 'delivered' };
      await bowl(app, wicket);

      expect(
        (await finished(2)).map(({ status, delivered, failed, removed }) => [
          status,
          delivered,
          failed,
          removed,
        ]),
      ).toEqual([
        ['sent', 1, 0, 0],
        ['sent', 1, 0, 1],
      ]);
      expect((await stored()).map(({ endpoint }) => endpoint)).toEqual([browsers[1]!.endpoint]);
    });

    it('does not send a wicket to a browser that followed the match only after it', async () => {
      const [early, late] = await createFans(app, 'Early Follower', 'Late Follower');
      const browser = browserSubscription();
      await subscribe(early!, browser).expect(201);
      await subscribe(late!, browserSubscription()).expect(201);
      const sequence = await alertFromBefore('1 minute', early);

      expect(await finished(1)).toEqual([
        { ball_sequence: sequence, status: 'sent', delivered: 1, failed: 0, removed: 0 },
      ]);
      expect(sender.sent.map(({ endpoint }) => endpoint)).toEqual([browser.endpoint]);
    });

    it('never holds up scoring or the live broadcast, however slow or broken the push service is', async () => {
      await twoFollowers();
      const client = await connectPlain(portOf(app), {});
      clients.push(client);
      let release: () => void = () => undefined;
      const blocked = new Promise<void>((resolve) => {
        release = resolve;
      });
      // The first alert hangs until the test lets it go; the other one throws at first.
      let calls = 0;
      let isBroken = true;
      sender.behaviour = async () => {
        calls += 1;
        if (calls <= 2) {
          await blocked;
          return { status: 'delivered' };
        }
        if (isBroken) throw new Error('push service on fire');
        return { status: 'delivered' };
      };

      const started = Date.now();
      const first = await bowl(app, wicket);
      await eventually(
        'the alert to be sent',
        () => Promise.resolve(calls),
        (count) => count >= 1,
      );
      const later = [await bowl(app, dot), await bowl(app, runs(4)), await bowl(app, wicket)];
      const bowled = Date.now() - started;

      // Every ball was stored and broadcast while the push service still held the first alert.
      await until('the live balls', () =>
        later.every((sequence) => client.balls.includes(sequence)),
      );
      expect(client.balls).toEqual(expect.arrayContaining([first, ...later]));
      expect(await lastSequence()).toBe(later.at(-1));
      expect(bowled).toBeLessThan(5_000);
      expect((await alerts()).map(({ status }) => status)).not.toContain('sent');
      // The second alert does not wait for the first, and its failures wait for another try.
      const rows = await deliveriesAre(
        ['sending', 1],
        ['sending', 1],
        ['pending', 1],
        ['pending', 1],
      );
      expect(rows.map(({ last_error }) => last_error)).toEqual([
        null,
        null,
        'sender error',
        'sender error',
      ]);

      release();
      isBroken = false;
      await passRetryDelay();
      expect(
        (await finished(2)).map(({ status, delivered, failed }) => [status, delivered, failed]),
      ).toEqual([
        ['sent', 2, 0],
        ['sent', 2, 0],
      ]);
    });

    it('scores the ball even when the alert cannot be stored', async () => {
      await twoFollowers();
      await dataSource.query('ALTER TABLE wicket_alerts RENAME TO wicket_alerts_away');
      let sequence: number;
      try {
        sequence = await bowl(app, wicket);
      } finally {
        await dataSource.query('ALTER TABLE wicket_alerts_away RENAME TO wicket_alerts');
      }

      expect(await lastSequence()).toBe(sequence);
      const [ball] = await dataSource.query<{ wicket: string }[]>(
        'SELECT wicket FROM balls WHERE match_id = $1 AND sequence = $2',
        [DEMO_MATCH_ID, sequence],
      );
      expect(ball).toEqual({ wicket: 'bowled' });
      expect(await alerts()).toEqual([]);
      // And the next one is alerted as usual.
      const next = await bowl(app, wicket);
      expect((await finished(1)).map(({ ball_sequence }) => ball_sequence)).toEqual([next]);
    });

    it('scores the ball and keeps its alert when the deliveries cannot be stored', async () => {
      await twoFollowers();
      await dataSource.query(
        'ALTER TABLE wicket_alert_deliveries RENAME TO wicket_alert_deliveries_away',
      );
      let sequence: number;
      try {
        sequence = await bowl(app, wicket);
        await bowl(app, dot);
        expect(await lastSequence()).toBe(sequence + 1);
        expect((await alerts()).map(({ status }) => status)).toEqual(['pending']);
      } finally {
        await dataSource.query(
          'ALTER TABLE wicket_alert_deliveries_away RENAME TO wicket_alert_deliveries',
        );
      }

      expect(await finished(1)).toEqual([
        { ball_sequence: sequence, status: 'sent', delivered: 2, failed: 0, removed: 0 },
      ]);
    });

    it('gives up on a wicket that is no longer news', async () => {
      await twoFollowers();
      // No server was running for the last two hours.
      await alertFromBefore('2 hours');

      expect(await finished(1)).toEqual([
        expect.objectContaining({ status: 'expired', delivered: 0 }),
      ]);
      expect(sender.sent).toEqual([]);
    });

    it('goes with the fan account that is deleted', async () => {
      const { fans } = await twoFollowers();

      await dataSource.query('DELETE FROM users WHERE id = $1', [fans[0]!.id]);

      expect((await stored()).map(({ user_id }) => user_id)).toEqual([fans[1]!.id]);
    });
  });

  describe('retries', () => {
    it('tries a browser again until its push service takes the message, and only that browser', async () => {
      const { browsers } = await twoFollowers();
      const failing = browsers[0]!.endpoint;
      sender.behaviour = ({ endpoint }) =>
        endpoint === failing ? { status: 'failed', reason: 'HTTP 503' } : { status: 'delivered' };

      const sequence = await bowl(app, wicket);

      const [first] = await deliveriesAre(['pending', 1], ['sent', 1]);
      expect(first!.last_error).toBe('HTTP 503');
      expect(first!.due_in).toBeGreaterThan(1);
      expect(first!.due_in).toBeLessThanOrEqual(5);
      expect((await alerts()).map(({ status }) => status)).toEqual(['sending']);

      await passRetryDelay();
      const [second] = await deliveriesAre(['pending', 2], ['sent', 1]);
      expect(second!.due_in).toBeGreaterThan(5);
      expect(second!.due_in).toBeLessThanOrEqual(10);

      sender.behaviour = () => ({ status: 'delivered' });
      await passRetryDelay();
      expect(await finished(1)).toEqual([
        { ball_sequence: sequence, status: 'sent', delivered: 2, failed: 0, removed: 0 },
      ]);
      expect((await deliveries()).map(({ last_error }) => last_error)).toEqual([null, null]);
      const id = `wicket-${DEMO_MATCH_ID}-${sequence}`;
      expect(Object.fromEntries(copies())).toEqual({
        [`${id} ${failing}`]: 3,
        [`${id} ${browsers[1]!.endpoint}`]: 1,
      });
      // Every attempt carries the same message.
      expect(new Set(sender.sent.map(({ payload }) => payload)).size).toBe(1);
      expect(await stored()).toHaveLength(2);
    });

    it('waits as long as the push service asks', async () => {
      await twoFollowers();
      sender.behaviour = () => ({ status: 'failed', reason: 'HTTP 429', retryAfterSeconds: 120 });

      await bowl(app, wicket);

      for (const { due_in } of await deliveriesAre(['pending', 1], ['pending', 1])) {
        expect(due_in).toBeGreaterThan(110);
        expect(due_in).toBeLessThanOrEqual(120);
      }
    });

    it(`stops after ${MAX_DELIVERY_ATTEMPTS} attempts, and never waits more than five minutes`, async () => {
      await twoFollowers();
      sender.behaviour = () => ({ status: 'failed', reason: 'ETIMEDOUT' });
      await bowl(app, wicket);
      await deliveriesAre(['pending', 1], ['pending', 1]);

      await dataSource.query('UPDATE wicket_alert_deliveries SET attempts = $1', [
        MAX_DELIVERY_ATTEMPTS - 2,
      ]);
      await passRetryDelay();
      const before = MAX_DELIVERY_ATTEMPTS - 1;
      for (const { due_in } of await deliveriesAre(['pending', before], ['pending', before])) {
        expect(due_in).toBeGreaterThan(290);
        expect(due_in).toBeLessThanOrEqual(300);
      }

      await passRetryDelay();
      expect(await finished(1)).toEqual([
        expect.objectContaining({ status: 'failed', delivered: 0, failed: 2 }),
      ]);
      const rows = await deliveriesAre(
        ['failed', MAX_DELIVERY_ATTEMPTS],
        ['failed', MAX_DELIVERY_ATTEMPTS],
      );
      expect(rows.map(({ last_error }) => last_error)).toEqual(['ETIMEDOUT', 'ETIMEDOUT']);
      // The browsers stay: the next wicket may reach them.
      expect(await stored()).toHaveLength(2);
    });

    it('never repeats a message that was refused for good, and keeps the subscription', async () => {
      const { browsers } = await twoFollowers();
      const refusing = browsers[0]!.endpoint;
      sender.behaviour = ({ endpoint }) =>
        endpoint === refusing ? { status: 'refused', reason: 'HTTP 413' } : { status: 'delivered' };

      const sequence = await bowl(app, wicket);

      expect(await finished(1)).toEqual([
        { ball_sequence: sequence, status: 'sent', delivered: 1, failed: 1, removed: 0 },
      ]);
      await passRetryDelay();
      await sleep(300);
      const [refused] = await deliveriesAre(['failed', 1], ['sent', 1]);
      expect(refused!.last_error).toBe('HTTP 413');
      expect([...copies().values()]).toEqual([1, 1]);
      expect(await stored()).toHaveLength(2);
    });

    it('gives up on a retry when the wicket is no longer news', async () => {
      await twoFollowers();
      sender.behaviour = () => ({ status: 'failed', reason: 'HTTP 503' });
      await bowl(app, wicket);
      await deliveriesAre(['pending', 1], ['pending', 1]);

      await dataSource.query(
        `UPDATE wicket_alerts SET created_at = created_at - interval '2 hours'`,
      );

      expect(await finished(1)).toEqual([
        expect.objectContaining({ status: 'failed', delivered: 0, failed: 2 }),
      ]);
      await deliveriesAre(['expired', 1], ['expired', 1]);
      expect(sender.sent).toHaveLength(2);
    });
  });

  describe('after a crash', () => {
    it('sends an alert that was stored but not handed out', async () => {
      await twoFollowers();
      // Longer ago than the five minutes after which such alerts used to be dropped.
      const sequence = await alertFromBefore('10 minutes');

      expect(await finished(1)).toEqual([
        { ball_sequence: sequence, status: 'sent', delivered: 2, failed: 0, removed: 0 },
      ]);
      expect([...copies().values()]).toEqual([1, 1]);
    });

    it('takes up what was being sent, and leaves alone what had arrived', async () => {
      const { browsers } = await twoFollowers();
      const interrupted = browsers[0]!.endpoint;
      // The first process never hears back about this browser.
      sender.behaviour = ({ endpoint }) =>
        endpoint === interrupted ? silence() : { status: 'delivered' };
      const sequence = await bowl(app, wicket);
      await deliveriesAre(['sending', 1], ['sent', 1]);
      // Its lease protects it: another server does not send a second copy meanwhile.
      const other = await createTestApp({ keepData: true, pushSender: sender });
      others.push(other);
      await sleep(300);
      expect([...copies().values()]).toEqual([1, 1]);

      sender.behaviour = () => ({ status: 'delivered' });
      await endLeases();

      expect(await finished(1)).toEqual([
        { ball_sequence: sequence, status: 'sent', delivered: 2, failed: 0, removed: 0 },
      ]);
      await deliveriesAre(['sent', 2], ['sent', 1]);
      const id = `wicket-${DEMO_MATCH_ID}-${sequence}`;
      expect(Object.fromEntries(copies())).toEqual({
        [`${id} ${interrupted}`]: 2,
        [`${id} ${browsers[1]!.endpoint}`]: 1,
      });
    });

    it('ignores the late failure of an attempt that another one has taken over', async () => {
      const [fan] = await createFans(app, 'Patient Follower');
      await subscribe(fan!, browserSubscription()).expect(201);
      let failLate: () => void = () => undefined;
      const late = new Promise<{ status: 'failed'; reason: string }>((resolve) => {
        failLate = () => resolve({ status: 'failed', reason: 'HTTP 500' });
      });
      let finishSecond: () => void = () => undefined;
      const second = new Promise<{ status: 'delivered' }>((resolve) => {
        finishSecond = () => resolve({ status: 'delivered' });
      });
      sender.behaviour = () => (sender.sent.length === 1 ? late : second);
      await bowl(app, wicket);
      await deliveriesAre(['sending', 1]);
      await endLeases();
      await deliveriesAre(['sending', 2]);

      failLate();
      await sleep(300);
      // Still the second attempt's, which goes on undisturbed.
      await deliveriesAre(['sending', 2]);
      finishSecond();

      expect(await finished(1)).toEqual([
        expect.objectContaining({ status: 'sent', delivered: 1, failed: 0 }),
      ]);
    });

    it('sends no third copy when a slow attempt succeeds after its lease', async () => {
      const [fan] = await createFans(app, 'Slow Follower');
      await subscribe(fan!, browserSubscription()).expect(201);
      let succeedLate: () => void = () => undefined;
      const late = new Promise<{ status: 'delivered' }>((resolve) => {
        succeedLate = () => resolve({ status: 'delivered' });
      });
      sender.behaviour = () =>
        sender.sent.length === 1 ? late : { status: 'failed', reason: 'HTTP 503' };
      await bowl(app, wicket);
      await deliveriesAre(['sending', 1]);
      await endLeases();
      await deliveriesAre(['pending', 2]);

      succeedLate();

      expect(await finished(1)).toEqual([
        expect.objectContaining({ status: 'sent', delivered: 1, failed: 0 }),
      ]);
      await passRetryDelay();
      await sleep(300);
      expect(sender.sent).toHaveLength(2);
    });

    it('counts an interrupted attempt, so that a message cannot crash the server for ever', async () => {
      await twoFollowers();
      sender.behaviour = silence;
      await bowl(app, wicket);
      await deliveriesAre(['sending', 1], ['sending', 1]);

      await dataSource.query('UPDATE wicket_alert_deliveries SET attempts = $1', [
        MAX_DELIVERY_ATTEMPTS,
      ]);
      await endLeases();

      expect(await finished(1)).toEqual([
        expect.objectContaining({ status: 'failed', delivered: 0, failed: 2 }),
      ]);
      expect((await deliveries()).map(({ last_error }) => last_error)).toEqual([
        'interrupted',
        'interrupted',
      ]);
    });

    it('loses nothing and repeats nothing when a server is stopped in the ordinary way', async () => {
      await twoFollowers();
      const other = await createTestApp({ keepData: true, pushSender: sender });
      sender.behaviour = async () => {
        await sleep(300);
        return { status: 'delivered' };
      };
      await bowl(app, wicket);
      await eventually(
        'both to be on their way',
        () => Promise.resolve(sender.sent.length),
        (count) => count === 2,
      );

      // Whichever server is sending: this one waits for its answers before it stops.
      await other.close();

      expect(await finished(1)).toEqual([
        expect.objectContaining({ status: 'sent', delivered: 2 }),
      ]);
      expect([...copies().values()]).toEqual([1, 1]);
    });
  });

  describe('several servers', () => {
    it('send each wicket to each browser once', async () => {
      const { browsers } = await twoFollowers();
      others.push(
        await createTestApp({ keepData: true, pushSender: sender }),
        await createTestApp({ keepData: true, pushSender: sender }),
      );
      sender.behaviour = async () => {
        await sleep(20);
        return { status: 'delivered' };
      };

      const sequences: number[] = [];
      for (let ball = 0; ball < 6; ball += 1) {
        sequences.push(await bowl(app, wicket));
        for (const server of [app, ...others]) server.get(WicketAlertWorker).poke();
      }

      expect((await finished(6)).map(({ delivered }) => delivered)).toEqual([2, 2, 2, 2, 2, 2]);
      await sleep(300);
      const expected = sequences.flatMap((sequence) =>
        browsers.map(({ endpoint }) => [`wicket-${DEMO_MATCH_ID}-${sequence} ${endpoint}`, 1]),
      );
      expect(Object.fromEntries(copies())).toEqual(Object.fromEntries(expected));
    });
  });
});
