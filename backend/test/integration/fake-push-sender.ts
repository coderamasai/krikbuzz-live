import { PushSender, type PushOutcome, type PushTarget } from '../../src/push/push-sender.js';

/** Has the shape of a VAPID public key, and belongs to no key pair. */
export const FAKE_VAPID_PUBLIC_KEY = `B${'A'.repeat(86)}`;

/** What the fake was asked to send. */
export interface SentPush {
  endpoint: string;
  payload: string;
  /** The same for every attempt at the same wicket. */
  notificationId: string;
}

/** Decides what becomes of each message. Delivered by default. */
export type PushBehaviour = (target: PushTarget) => PushOutcome | Promise<PushOutcome>;

/**
 * Takes the place of Web Push in tests: nothing leaves the machine. It records every message,
 * and answers as a push service would, or as one that is broken.
 */
export class FakePushSender extends PushSender {
  readonly sent: SentPush[] = [];
  behaviour: PushBehaviour = () => ({ status: 'delivered' });

  constructor(readonly publicKey: string | null = FAKE_VAPID_PUBLIC_KEY) {
    super();
  }

  async send(target: PushTarget, payload: string, notificationId: string): Promise<PushOutcome> {
    this.sent.push({ endpoint: target.endpoint, payload, notificationId });
    return this.behaviour(target);
  }
}
