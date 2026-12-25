/** Where a browser's push service takes its messages, and the keys that encrypt them. */
export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/**
 * What became of one attempt to send a message.
 * - `delivered`: the push service has taken it.
 * - `gone`: the push service no longer knows the subscription (404 or 410), so it is deleted.
 * - `failed`: it may work later, such as after a timeout or a 5xx, so it is tried again.
 * - `refused`: it can never work, such as a message that is refused as malformed.
 *
 * The reason is a kind of failure, never an address or a key.
 */
export type PushOutcome =
  | { status: 'delivered' }
  | { status: 'gone' }
  | {
      status: 'failed';
      reason: string;
      /** How long the push service asks to be left alone, if it says so. */
      retryAfterSeconds?: number;
    }
  | { status: 'refused'; reason: string };

/** Sends Web Push messages. Provided by PushModule; tests put a fake in its place. */
export abstract class PushSender {
  /** The VAPID public key that browsers subscribe with. Null: this server sends no push. */
  abstract readonly publicKey: string | null;

  /**
   * Never throws: every failure is an outcome.
   * @param notificationId the same for every attempt at the same notification, so that a push
   * service that still holds an earlier copy replaces it instead of delivering both
   */
  abstract send(target: PushTarget, payload: string, notificationId: string): Promise<PushOutcome>;
}

/** For a server without VAPID keys. Subscriptions are refused, and nothing is ever sent. */
export class UnconfiguredPushSender extends PushSender {
  readonly publicKey = null;

  send(): Promise<PushOutcome> {
    return Promise.resolve({ status: 'failed', reason: 'not configured' });
  }
}
