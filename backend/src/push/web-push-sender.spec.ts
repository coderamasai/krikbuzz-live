import {
  createDecipheriv,
  createECDH,
  createPublicKey,
  hkdfSync,
  randomBytes,
  verify,
} from 'node:crypto';
import { describe, expect, it } from '@jest/globals';
import { ConfigService } from '@nestjs/config';
import webpush, { type RequestDetails } from 'web-push';
import { createPushSender } from './push.module.js';
import { UnconfiguredPushSender, type PushTarget } from './push-sender.js';
import { WebPushSender, WICKET_ALERT_TTL_SECONDS } from './web-push-sender.js';

type Send = typeof webpush.sendNotification;

const PAYLOAD = JSON.stringify({
  type: 'wicket',
  matchId: 'demo',
  sequence: 12,
  title: 'Wicket! HCH 40/2',
  body: 'Ari Thessel b Pellow. Harbour City are 40/2 after 4.1 overs.',
});

const NOTIFICATION_ID = 'wicket-demo-12';

/** A browser: its own P-256 key pair and authentication secret, as PushManager makes them. */
function browser(endpoint = 'https://fcm.googleapis.com/fcm/send/test-browser') {
  const keys = createECDH('prime256v1');
  keys.generateKeys();
  const auth = randomBytes(16);
  const target: PushTarget = {
    endpoint,
    p256dh: keys.getPublicKey().toString('base64url'),
    auth: auth.toString('base64url'),
  };
  return { keys, auth, target };
}

const hkdf = (salt: Buffer, ikm: Buffer, info: Buffer, length: number) =>
  Buffer.from(hkdfSync('sha256', ikm, salt, info, length));

/** What the browser does with a message: RFC 8291, aes128gcm, written out by hand. */
function decrypt(body: Buffer, receiver: ReturnType<typeof browser>): string {
  const salt = body.subarray(0, 16);
  const keyIdLength = body.readUInt8(20);
  const senderKey = body.subarray(21, 21 + keyIdLength);
  const record = body.subarray(21 + keyIdLength);
  const secret = receiver.keys.computeSecret(senderKey);
  const info = Buffer.concat([
    Buffer.from('WebPush: info\0'),
    receiver.keys.getPublicKey(),
    senderKey,
  ]);
  const ikm = hkdf(receiver.auth, secret, info, 32);
  const key = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const decipher = createDecipheriv('aes-128-gcm', key, nonce);
  decipher.setAuthTag(record.subarray(record.length - 16));
  const plain = Buffer.concat([
    decipher.update(record.subarray(0, record.length - 16)),
    decipher.final(),
  ]);
  // The last record ends with the delimiter 2 and any padding.
  const end = plain.lastIndexOf(2);
  return plain.subarray(0, end).toString('utf8');
}

/** A P-256 public key in base64url, as a key that node:crypto can verify with. */
function publicKeyOf(base64url: string) {
  const point = Buffer.from(base64url, 'base64url');
  return createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: point.subarray(1, 33).toString('base64url'),
      y: point.subarray(33, 65).toString('base64url'),
    },
    format: 'jwk',
  });
}

function sender(send: Send = () => Promise.resolve({ statusCode: 201, body: '', headers: {} })) {
  const keys = webpush.generateVAPIDKeys();
  const vapid = { ...keys, subject: 'mailto:alerts@example.com' };
  return { vapid, sender: new WebPushSender(vapid, send) };
}

describe('WebPushSender', () => {
  it('encrypts each message for the browser, so that only its keys can read it', async () => {
    const receiver = browser();
    let request: RequestDetails | undefined;
    const { sender: webPush } = sender((subscription, payload, options) => {
      request = webpush.generateRequestDetails(subscription, payload as string, options);
      return Promise.resolve({ statusCode: 201, body: '', headers: {} });
    });

    expect(await webPush.send(receiver.target, PAYLOAD, NOTIFICATION_ID)).toEqual({
      status: 'delivered',
    });

    const body = request!.body as Buffer;
    expect(body.includes(Buffer.from('Thessel'))).toBe(false);
    expect(decrypt(body, receiver)).toBe(PAYLOAD);
    expect(() => decrypt(body, browser())).toThrow();
    expect(request!.endpoint).toBe(receiver.target.endpoint);
    expect(request!.method).toBe('POST');
    expect(request!.headers).toMatchObject({
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: WICKET_ALERT_TTL_SECONDS,
      Urgency: 'high',
    });
  });

  it('signs each request with the VAPID key, for the push service of the browser only', async () => {
    let request: RequestDetails | undefined;
    const { vapid, sender: webPush } = sender((subscription, payload, options) => {
      request = webpush.generateRequestDetails(subscription, payload as string, options);
      return Promise.resolve({ statusCode: 201, body: '', headers: {} });
    });

    await webPush.send(browser().target, PAYLOAD, NOTIFICATION_ID);

    const authorization = String(request!.headers['Authorization']);
    const [, token, key] = /^vapid t=([^,]+), k=(.+)$/.exec(authorization) ?? [];
    expect(key).toBe(vapid.publicKey);
    const [header, claims, signature] = token!.split('.') as [string, string, string];
    expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({
      typ: 'JWT',
      alg: 'ES256',
    });
    const claimed = JSON.parse(Buffer.from(claims, 'base64url').toString()) as {
      aud: string;
      exp: number;
      sub: string;
    };
    expect(claimed.aud).toBe('https://fcm.googleapis.com');
    expect(claimed.sub).toBe(vapid.subject);
    expect(claimed.exp * 1000).toBeGreaterThan(Date.now());
    expect(claimed.exp * 1000).toBeLessThanOrEqual(Date.now() + 24 * 60 * 60 * 1000);
    const signed = verify(
      'sha256',
      Buffer.from(`${header}.${claims}`),
      { key: publicKeyOf(vapid.publicKey), dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64url'),
    );
    expect(signed).toBe(true);
    // The private key never travels.
    expect(JSON.stringify(request)).not.toContain(vapid.privateKey);
  });

  it('gives each request a time limit', () => {
    expect(sender().sender.options(NOTIFICATION_ID)).toMatchObject({
      timeout: 10_000,
      contentEncoding: 'aes128gcm',
    });
  });

  it.each([404, 410])('reports a subscription as gone on %i', async (status) => {
    const target = browser().target;
    const { sender: webPush } = sender(() =>
      Promise.reject(new webpush.WebPushError('gone', status, {}, '', target.endpoint)),
    );

    expect(await webPush.send(target, PAYLOAD, NOTIFICATION_ID)).toEqual({ status: 'gone' });
  });

  it('gives every attempt at a notification the same topic, and no other one that topic', async () => {
    const topics: unknown[] = [];
    const { sender: webPush } = sender((subscription, payload, options) => {
      const request = webpush.generateRequestDetails(subscription, payload as string, options);
      topics.push(request.headers['Topic']);
      return Promise.resolve({ statusCode: 201, body: '', headers: {} });
    });
    const { target } = browser();

    await webPush.send(target, PAYLOAD, NOTIFICATION_ID);
    await webPush.send(target, PAYLOAD, NOTIFICATION_ID);
    await webPush.send(target, PAYLOAD, 'wicket-demo-13');

    // RFC 8030: at most 32 characters of base64url. The push service can read it, so it does
    // not say what the notification is about.
    expect(topics[0]).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(topics[1]).toBe(topics[0]);
    expect(topics[2]).not.toBe(topics[0]);
  });

  it.each([408, 425, 429, 500, 502, 503, 504])(
    'reports a failure that may pass on %i, and keeps the subscription',
    async (status) => {
      const target = browser().target;
      const { sender: webPush } = sender(() =>
        Promise.reject(new webpush.WebPushError('no', status, {}, '', target.endpoint)),
      );

      expect(await webPush.send(target, PAYLOAD, NOTIFICATION_ID)).toEqual({
        status: 'failed',
        reason: `HTTP ${status}`,
      });
    },
  );

  it.each([400, 401, 403, 413])(
    'reports a refusal that would only repeat on %i',
    async (status) => {
      const target = browser().target;
      const { sender: webPush } = sender(() =>
        Promise.reject(new webpush.WebPushError('no', status, {}, '', target.endpoint)),
      );

      expect(await webPush.send(target, PAYLOAD, NOTIFICATION_ID)).toEqual({
        status: 'refused',
        reason: `HTTP ${status}`,
      });
    },
  );

  it.each([
    ['seconds', () => '120', 120],
    ['a date', () => new Date(Date.now() + 90_000).toUTCString(), 90],
    ['a date that has passed', () => new Date(Date.now() - 90_000).toUTCString(), undefined],
    ['nonsense', () => 'soon', undefined],
  ])('passes on how long to wait, given as %s', async (_case, header, seconds) => {
    const target = browser().target;
    const { sender: webPush } = sender(() =>
      Promise.reject(
        new webpush.WebPushError('busy', 429, { 'retry-after': header() }, '', target.endpoint),
      ),
    );

    const outcome = await webPush.send(target, PAYLOAD, NOTIFICATION_ID);

    expect(outcome).toMatchObject({ status: 'failed', reason: 'HTTP 429' });
    const wait = outcome.status === 'failed' ? outcome.retryAfterSeconds : undefined;
    if (seconds === undefined) expect(wait).toBeUndefined();
    else {
      expect(wait).toBeGreaterThan(seconds - 3);
      expect(wait).toBeLessThanOrEqual(seconds);
    }
  });

  it('refuses a browser whose key is no point of the curve, without sending anything', async () => {
    const target = {
      ...browser().target,
      p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString('base64url'),
    };
    // The library itself: it fails before it opens a connection.
    const { sender: webPush } = sender(webpush.sendNotification);

    expect(await webPush.send(target, PAYLOAD, NOTIFICATION_ID)).toEqual({
      status: 'refused',
      reason: 'ERR_CRYPTO_ECDH_INVALID_PUBLIC_KEY',
    });
  });

  it('reports a network failure by its kind, never with the address', async () => {
    const target = browser().target;
    const timeout = Object.assign(new Error(`connect ETIMEDOUT ${target.endpoint}`), {
      code: 'ETIMEDOUT',
    });
    const odd = new Error(`Something about ${target.endpoint}`);
    const { sender: timingOut } = sender(() => Promise.reject(timeout));
    const { sender: failing } = sender(() => Promise.reject(odd));

    expect(await timingOut.send(target, PAYLOAD, NOTIFICATION_ID)).toEqual({
      status: 'failed',
      reason: 'ETIMEDOUT',
    });
    expect(await failing.send(target, PAYLOAD, NOTIFICATION_ID)).toEqual({
      status: 'failed',
      reason: 'request failed',
    });
  });
});

describe('createPushSender', () => {
  const config = (values: Record<string, string | undefined>) =>
    new ConfigService(values) as unknown as Parameters<typeof createPushSender>[0];

  it('sends nothing without VAPID keys', () => {
    const unconfigured = createPushSender(config({}));

    expect(unconfigured).toBeInstanceOf(UnconfiguredPushSender);
    expect(unconfigured.publicKey).toBeNull();
  });

  it('uses Web Push with all three settings', () => {
    const keys = webpush.generateVAPIDKeys();
    const configured = createPushSender(
      config({
        VAPID_PUBLIC_KEY: keys.publicKey,
        VAPID_PRIVATE_KEY: keys.privateKey,
        VAPID_SUBJECT: 'mailto:alerts@example.com',
      }),
    );

    expect(configured).toBeInstanceOf(WebPushSender);
    expect(configured.publicKey).toBe(keys.publicKey);
  });
});

describe('UnconfiguredPushSender', () => {
  it('has no key, and sends nothing', async () => {
    const unconfigured = new UnconfiguredPushSender();

    expect(unconfigured.publicKey).toBeNull();
    expect(await unconfigured.send()).toEqual({ status: 'failed', reason: 'not configured' });
  });
});
