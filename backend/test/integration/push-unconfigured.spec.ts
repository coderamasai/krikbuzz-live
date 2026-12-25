import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import {
  API_ROUTES,
  DEMO_MATCH_ID,
  matchPushSubscriptionsPath,
  PUSH_ERROR_CODES,
} from '@krikbuzz/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { PushSender, UnconfiguredPushSender } from '../../src/push/push-sender.js';
import { bowl, dot, wicket } from './bowl.js';
import { createFans, type Fan } from './fans.js';
import { createTestApp, type TestApp } from './test-app.js';

/**
 * A server without VAPID keys, as the environment chooses: it starts, scores and broadcasts as
 * usual, refuses subscriptions with 503, and sends nothing.
 */
describe('wicket alerts without VAPID settings', () => {
  let app: TestApp;
  let dataSource: DataSource;
  let fan: Fan;

  beforeAll(async () => {
    // Empty is the same as unset; set here so that a developer's own keys change nothing.
    process.env['VAPID_PUBLIC_KEY'] = '';
    process.env['VAPID_PRIVATE_KEY'] = '';
    process.env['VAPID_SUBJECT'] = '';
    app = await createTestApp({ pushSender: null });
    dataSource = app.get(DataSource);
    [fan] = (await createFans(app, 'Hopeful Subscriber')) as [Fan];
  });

  afterAll(async () => {
    await app?.close();
  });

  it('starts with a sender that sends nothing', () => {
    expect(app.get(PushSender)).toBeInstanceOf(UnconfiguredPushSender);
  });

  it('answers 503 for the public key and for subscribing', async () => {
    const key = await request(app.getHttpServer())
      .get(`/api/${API_ROUTES.pushKey}`)
      .set('Authorization', `Bearer ${fan.token}`)
      .expect(503);
    const subscribe = await request(app.getHttpServer())
      .post(`/api/${matchPushSubscriptionsPath(DEMO_MATCH_ID)}`)
      .set('Authorization', `Bearer ${fan.token}`)
      .send({
        endpoint: `https://fcm.googleapis.com/fcm/send/${randomUUID()}`,
        keys: {
          p256dh: Buffer.concat([Buffer.from([4]), randomBytes(64)]).toString('base64url'),
          auth: randomBytes(16).toString('base64url'),
        },
      })
      .expect(503);

    for (const response of [key, subscribe]) {
      expect(response.body).toMatchObject({ statusCode: 503, code: PUSH_ERROR_CODES.unavailable });
    }
    expect(await dataSource.query('SELECT 1 FROM push_subscriptions')).toEqual([]);
  });

  it('still lets a fan take a browser off, so that nothing is left behind', async () => {
    await request(app.getHttpServer())
      .delete(`/api/${matchPushSubscriptionsPath(DEMO_MATCH_ID)}`)
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ endpoint: 'https://fcm.googleapis.com/fcm/send/gone' })
      .expect(204);
  });

  it('scores wickets as usual, and skips the alerts of subscriptions made before', async () => {
    // A subscription from when the server had keys.
    await dataSource.query(
      `INSERT INTO push_subscriptions (user_id, match_id, endpoint, p256dh, auth)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        fan.id,
        DEMO_MATCH_ID,
        `https://fcm.googleapis.com/fcm/send/${randomUUID()}`,
        Buffer.concat([Buffer.from([4]), randomBytes(64)]).toString('base64url'),
        randomBytes(16).toString('base64url'),
      ],
    );

    await bowl(app, dot);
    const sequence = await bowl(app, wicket);

    const deadline = Date.now() + 10_000;
    let rows: { ball_sequence: number; status: string }[] = [];
    while (Date.now() < deadline) {
      rows = await dataSource.query(`SELECT ball_sequence, status FROM wicket_alerts`);
      if (rows.every((row) => row.status === 'skipped') && rows.length === 1) break;
      await sleep(20);
    }
    expect(rows).toEqual([{ ball_sequence: sequence, status: 'skipped' }]);
    const [match] = await dataSource.query<{ last_sequence: number }[]>(
      'SELECT last_sequence FROM matches WHERE id = $1',
      [DEMO_MATCH_ID],
    );
    expect(match).toEqual({ last_sequence: sequence });
  });
});
