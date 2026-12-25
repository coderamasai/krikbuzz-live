import { z } from 'zod';
import { matchIdSchema, MAX_SEQUENCE } from './matches.js';

/**
 * The push services of the browsers that support Web Push: Firebase Cloud Messaging for
 * Chrome, Android, Opera and Samsung Internet; Mozilla's for Firefox; Windows Push Notification
 * Services for Edge; and Apple's for Safari. The API sends a request to the address of every
 * subscription, so it accepts only addresses at these hosts, or below them.
 */
export const PUSH_SERVICE_HOSTS = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'push.services.mozilla.com',
  'notify.windows.com',
  'push.apple.com',
] as const;

/** Longest subscription address that is accepted. Real ones are about 200 characters. */
export const PUSH_ENDPOINT_MAX_LENGTH = 1_000;

/**
 * An https address with a plain host name: no user, password or port, no whitespace, no
 * backslash and no fragment. Push services use a path, and Windows' a query too.
 */
const ENDPOINT_PATTERN = /^https:\/\/([A-Za-z0-9.-]+)(?:[/?][^\s\\#]*)?$/;

/** An https address on the standard port, at one of {@link PUSH_SERVICE_HOSTS} or below it. */
export function isPushServiceEndpoint(value: string): boolean {
  const host = ENDPOINT_PATTERN.exec(value)?.[1]?.toLowerCase();
  if (!host || host.split('.').some((label) => label === '')) return false;
  return PUSH_SERVICE_HOSTS.some((service) => host === service || host.endsWith(`.${service}`));
}

/**
 * A P-256 public key in base64url, uncompressed: 65 bytes that start with 4, so 87 characters
 * that start with B. That is the shape of a VAPID public key and of a browser's `p256dh` key.
 */
export const P256_PUBLIC_KEY_PATTERN = /^B[A-Za-z0-9_-]{86}$/;
/** The 16 random bytes of a browser's `auth` secret, in base64url. */
const AUTH_SECRET_PATTERN = /^[A-Za-z0-9_-]{22}$/;

/** Browsers send base64url without padding; padding is accepted and dropped. */
const unpadded = (pattern: RegExp, message: string) =>
  z
    .string()
    .max(100)
    .transform((value) => value.replace(/=+$/, ''))
    .pipe(z.string().regex(pattern, message));

/**
 * Request body of `POST /api/matches/:id/push-subscriptions`: what `PushSubscription.toJSON()`
 * gives in the browser.
 */
export const pushSubscriptionRequestSchema = z.strictObject({
  endpoint: z
    .string()
    .max(PUSH_ENDPOINT_MAX_LENGTH)
    .refine(isPushServiceEndpoint, 'must be the https address of a browser push service'),
  expirationTime: z.number().nullable().optional(),
  keys: z.strictObject({
    p256dh: unpadded(P256_PUBLIC_KEY_PATTERN, 'must be a P-256 public key in base64url'),
    auth: unpadded(AUTH_SECRET_PATTERN, 'must be 16 bytes in base64url'),
  }),
});
export type PushSubscriptionRequest = z.infer<typeof pushSubscriptionRequestSchema>;

/** Response body of `POST /api/matches/:id/push-subscriptions`, with status 201. */
export const pushSubscriptionResponseSchema = z.object({
  matchId: matchIdSchema,
  subscribed: z.literal(true),
});
export type PushSubscriptionResponse = z.infer<typeof pushSubscriptionResponseSchema>;

/** Request body of `DELETE /api/matches/:id/push-subscriptions`. Answered with 204. */
export const pushUnsubscribeRequestSchema = z.strictObject({
  endpoint: z.string().min(1).max(PUSH_ENDPOINT_MAX_LENGTH),
});
export type PushUnsubscribeRequest = z.infer<typeof pushUnsubscribeRequestSchema>;

/** Response body of `GET /api/push/key`: the VAPID public key, for `pushManager.subscribe`. */
export const pushKeyResponseSchema = z.object({
  publicKey: z.string().regex(P256_PUBLIC_KEY_PATTERN),
});
export type PushKeyResponse = z.infer<typeof pushKeyResponseSchema>;

/** Subscribing and unsubscribing, together, for each user. */
export const PUSH_RATE_LIMIT = { requests: 10, seconds: 60 } as const;

/** The newest subscriptions of a user for one match that are kept: one for each browser. */
export const PUSH_SUBSCRIPTIONS_PER_USER = 5;

/** The `code` of push errors, next to the usual `statusCode` and `message`. */
export const PUSH_ERROR_CODES = {
  /** 503: this server has no VAPID keys, so it sends no push notifications. */
  unavailable: 'PUSH_UNAVAILABLE',
  /** 429: too many changes. The Retry-After header says for how long. */
  rateLimited: 'RATE_LIMITED',
} as const;
export type PushErrorCode = (typeof PUSH_ERROR_CODES)[keyof typeof PUSH_ERROR_CODES];

/**
 * What a wicket notification carries to the service worker. Only facts of the match, which
 * everybody can see: never anything about the fan who receives it.
 */
export const wicketAlertPayloadSchema = z.object({
  type: z.literal('wicket'),
  matchId: matchIdSchema,
  /** The ball on which the wicket fell. Also the notification's tag, so it shows once. */
  sequence: z.number().int().min(1).max(MAX_SEQUENCE),
  title: z.string().min(1).max(120),
  body: z.string().min(1).max(240),
});
export type WicketAlertPayload = z.infer<typeof wicketAlertPayloadSchema>;
