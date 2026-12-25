import { describe, expect, it } from '@jest/globals';
import {
  isPushServiceEndpoint,
  pushKeyResponseSchema,
  pushSubscriptionRequestSchema,
  pushUnsubscribeRequestSchema,
  wicketAlertPayloadSchema,
} from './push.js';
import { API_ROUTES, matchPushSubscriptionsPath } from './routes.js';

/** 0x04 and 64 bytes, in base64url: the shape of a browser's p256dh key. */
const P256DH = `B${'Ab9_-'.repeat(17)}x`;
const AUTH = 'abcdefghijABCDEFGHIJ_-';

describe('isPushServiceEndpoint', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc:APA91bXyz',
    'https://updates.push.services.mozilla.com/wpush/v2/gAAAAABk',
    'https://wns2-par02p.notify.windows.com/w/?token=BQYAAAB%2f',
    'https://web.push.apple.com/QGuQyavXutnMH',
    'https://FCM.googleapis.com/fcm/send/x',
  ])('accepts the push service address %s', (endpoint) => {
    expect(isPushServiceEndpoint(endpoint)).toBe(true);
  });

  it.each([
    ['plain http', 'http://fcm.googleapis.com/fcm/send/x'],
    ['another host', 'https://example.com/fcm/send/x'],
    ['a host that ends like one, without a dot', 'https://evilfcm.googleapis.com.example/x'],
    ['a look-alike', 'https://fcm.googleapis.com.attacker.example/x'],
    ['a port', 'https://fcm.googleapis.com:444/x'],
    ['a user', 'https://me@fcm.googleapis.com/x'],
    ['an address', 'https://169.254.169.254/latest'],
    ['a fragment', 'https://fcm.googleapis.com/x#y'],
    ['whitespace', 'https://fcm.googleapis.com/x y'],
    ['a backslash', 'https://fcm.googleapis.com\\@attacker.example/x'],
    ['an empty label', 'https://.fcm.googleapis.com/x'],
    ['nothing', ''],
  ])('refuses %s', (_case, endpoint) => {
    expect(isPushServiceEndpoint(endpoint)).toBe(false);
  });
});

describe('pushSubscriptionRequestSchema', () => {
  const subscription = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
    expirationTime: null,
    keys: { p256dh: P256DH, auth: AUTH },
  };

  it('accepts what PushSubscription.toJSON() gives', () => {
    expect(pushSubscriptionRequestSchema.parse(subscription)).toEqual(subscription);
  });

  it('drops the padding of keys', () => {
    const padded = { ...subscription, keys: { p256dh: `${P256DH}=`, auth: `${AUTH}==` } };

    expect(pushSubscriptionRequestSchema.parse(padded).keys).toEqual({
      p256dh: P256DH,
      auth: AUTH,
    });
  });

  it.each([
    ['a key that is not a P-256 point', { keys: { p256dh: `A${P256DH.slice(1)}`, auth: AUTH } }],
    ['an auth secret of the wrong size', { keys: { p256dh: P256DH, auth: `${AUTH}A` } }],
    ['standard base64', { keys: { p256dh: P256DH, auth: 'abcdefghijABCDEFGHIJ+/' } }],
    ['an unknown key', { keys: { p256dh: P256DH, auth: AUTH, extra: 'x' } }],
    ['an unknown field', { extra: true }],
    ['an endpoint elsewhere', { endpoint: 'https://example.com/x' }],
    ['a very long endpoint', { endpoint: `https://fcm.googleapis.com/${'x'.repeat(1_000)}` }],
  ])('refuses %s', (_case, change) => {
    expect(pushSubscriptionRequestSchema.safeParse({ ...subscription, ...change }).success).toBe(
      false,
    );
  });

  it('asks for nothing but the endpoint to unsubscribe', () => {
    expect(pushUnsubscribeRequestSchema.safeParse({ endpoint: 'x' }).success).toBe(true);
    expect(pushUnsubscribeRequestSchema.safeParse({}).success).toBe(false);
    expect(pushUnsubscribeRequestSchema.safeParse({ endpoint: 'x', keys: {} }).success).toBe(false);
  });

  it('describes a VAPID public key as a P-256 point', () => {
    expect(pushKeyResponseSchema.safeParse({ publicKey: P256DH }).success).toBe(true);
    expect(pushKeyResponseSchema.safeParse({ publicKey: 'short' }).success).toBe(false);
  });
});

describe('wicketAlertPayloadSchema', () => {
  it('carries facts of the match only', () => {
    const alert = {
      type: 'wicket',
      matchId: 'demo',
      sequence: 42,
      title: 'Wicket! HCH 87/3',
      body: 'Ari Thessel c Marr b Pellow. Harbour City are 87/3 after 9.4 overs.',
    };

    expect(wicketAlertPayloadSchema.parse(alert)).toEqual(alert);
    expect(wicketAlertPayloadSchema.safeParse({ ...alert, sequence: 0 }).success).toBe(false);
    expect(wicketAlertPayloadSchema.safeParse({ ...alert, title: '' }).success).toBe(false);
  });
});

describe('push routes', () => {
  it('hangs subscriptions below the match', () => {
    expect(matchPushSubscriptionsPath('demo')).toBe('matches/demo/push-subscriptions');
    expect(API_ROUTES.pushKey).toBe('push/key');
  });
});
