import { createHash } from 'node:crypto';
import webpush, { type PushSubscription, type RequestOptions } from 'web-push';
import { PushSender, type PushOutcome, type PushTarget } from './push-sender.js';

export interface VapidDetails {
  publicKey: string;
  privateKey: string;
  /** A mailto: address or an https URL, for the push services. */
  subject: string;
}

/**
 * How long a push service keeps a notification for a browser that is offline. A wicket from
 * more than a few minutes ago is no longer news.
 */
export const WICKET_ALERT_TTL_SECONDS = 300;
/** For each request to a push service. */
const PUSH_TIMEOUT_MS = 10_000;

type SendNotification = typeof webpush.sendNotification;

/** A kind of failure that is safe to log: a system error code, never a message or an address. */
function kindOf(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[A-Z_]{2,40}$/.test(code) ? code : 'request failed';
}

/**
 * Answers that say "not now": a timeout, too early, too many requests. Every 5xx is one too.
 * Any other refusal, such as 400 or 413, is about the message itself, and would only repeat.
 */
const TRANSIENT_STATUSES: readonly number[] = [408, 425, 429];

/** A Retry-After header: seconds, or a date. Undefined if there is none that makes sense. */
function retryAfterSeconds(headers: unknown): number | undefined {
  const value = (headers as Record<string, unknown> | null | undefined)?.['retry-after'];
  if (typeof value !== 'string') return undefined;
  const seconds = /^\d{1,9}$/.test(value.trim())
    ? Number(value)
    : Math.ceil((Date.parse(value) - Date.now()) / 1000);
  return seconds > 0 ? seconds : undefined;
}

/**
 * The notification's name for the push service (the Topic of RFC 8030, section 5.4): a message
 * replaces one with the same topic that its browser has not picked up yet. A topic has at most
 * 32 characters of base64url and is readable to the push service, so it is a hash of the ID.
 */
const topicOf = (notificationId: string) =>
  createHash('sha256').update(notificationId).digest('base64url').slice(0, 32);

/**
 * Sends Web Push messages with the `web-push` library: signed with the server's VAPID key
 * (RFC 8292) and encrypted for the browser's keys (RFC 8291, aes128gcm), so that the push
 * service can read neither the message nor who sent it unsigned.
 */
export class WebPushSender extends PushSender {
  readonly publicKey: string;

  constructor(
    private readonly vapid: VapidDetails,
    private readonly sendNotification: SendNotification = webpush.sendNotification,
  ) {
    super();
    this.publicKey = vapid.publicKey;
  }

  /** The options of every request: also what a test checks the signature and encryption of. */
  options(notificationId: string): RequestOptions {
    return {
      vapidDetails: this.vapid,
      TTL: WICKET_ALERT_TTL_SECONDS,
      urgency: 'high',
      topic: topicOf(notificationId),
      contentEncoding: 'aes128gcm',
      timeout: PUSH_TIMEOUT_MS,
    };
  }

  async send(target: PushTarget, payload: string, notificationId: string): Promise<PushOutcome> {
    const subscription: PushSubscription = {
      endpoint: target.endpoint,
      keys: { p256dh: target.p256dh, auth: target.auth },
    };
    try {
      await this.sendNotification(subscription, payload, this.options(notificationId));
      return { status: 'delivered' };
    } catch (error) {
      if (error instanceof webpush.WebPushError) {
        // The browser unsubscribed, or its subscription expired: it will never take one again.
        if (error.statusCode === 404 || error.statusCode === 410) return { status: 'gone' };
        const reason = `HTTP ${error.statusCode}`;
        if (error.statusCode < 500 && !TRANSIENT_STATUSES.includes(error.statusCode)) {
          return { status: 'refused', reason };
        }
        const wait = retryAfterSeconds(error.headers);
        return {
          status: 'failed',
          reason,
          ...(wait === undefined ? {} : { retryAfterSeconds: wait }),
        };
      }
      const reason = kindOf(error);
      // The browser's key is no key, so no message can be encrypted for it. Everything else,
      // such as a connection that broke or a timeout, may work the next time.
      return { status: reason.startsWith('ERR_CRYPTO') ? 'refused' : 'failed', reason };
    }
  }
}
