import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  PUSH_RATE_LIMIT,
  PUSH_SUBSCRIPTIONS_PER_USER,
  type PushKeyResponse,
  type PushSubscriptionRequest,
  type PushSubscriptionResponse,
} from '@krikbuzz/shared';
import { DataSource } from 'typeorm';
import { consumeSlidingWindow } from '../common/sliding-window.js';
import type { User } from '../users/user.entity.js';
import { PushRateLimitedException, PushUnavailableException } from './push-errors.js';
import { PushSender } from './push-sender.js';

/**
 * The browsers that fans have signed up for the wickets of a match. A subscription belongs to
 * the fan who made it, and only that fan can take it back. Its address and keys are secrets of
 * the browser: they are stored to send it messages, and never answered or logged.
 */
@Injectable()
export class PushSubscriptionsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly sender: PushSender,
  ) {}

  /** @throws {PushUnavailableException} if this server sends no push notifications */
  publicKey(): PushKeyResponse {
    const { publicKey } = this.sender;
    if (publicKey === null) throw new PushUnavailableException();
    return { publicKey };
  }

  /**
   * Signs a browser up for the wickets of a match, or renews it. A browser is signed up once
   * for each match, for the fan who asked last. A fan keeps the newest few.
   */
  async subscribe(
    user: User,
    matchId: string,
    subscription: PushSubscriptionRequest,
  ): Promise<PushSubscriptionResponse> {
    this.publicKey();
    await this.limit(user);
    await this.dataSource.transaction(async (manager) => {
      const stored = await manager.query<unknown[]>(
        `INSERT INTO push_subscriptions (user_id, match_id, endpoint, p256dh, auth)
         SELECT $1, matches.id, $3, $4, $5 FROM matches WHERE matches.id = $2
         ON CONFLICT (match_id, endpoint) DO UPDATE
         SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth
         RETURNING id`,
        [user.id, matchId, subscription.endpoint, subscription.keys.p256dh, subscription.keys.auth],
      );
      if (stored.length === 0) throw new NotFoundException('Match not found');
      await manager.query(
        `DELETE FROM push_subscriptions WHERE id IN (
           SELECT id FROM push_subscriptions
           WHERE user_id = $1 AND match_id = $2
           ORDER BY updated_at DESC, created_at DESC, id
           OFFSET $3
         )`,
        [user.id, matchId, PUSH_SUBSCRIPTIONS_PER_USER],
      );
    });
    return { matchId, subscribed: true };
  }

  /**
   * Takes a browser off the wickets of a match. Only the fan's own subscription is removed,
   * and removing one that does not exist is no error, so a retry is harmless.
   */
  async unsubscribe(user: User, matchId: string, endpoint: string): Promise<void> {
    await this.limit(user);
    const [match] = await this.dataSource.query<unknown[]>('SELECT 1 FROM matches WHERE id = $1', [
      matchId,
    ]);
    if (!match) throw new NotFoundException('Match not found');
    await this.dataSource.query(
      `DELETE FROM push_subscriptions WHERE user_id = $1 AND match_id = $2 AND endpoint = $3`,
      [user.id, matchId, endpoint],
    );
  }

  private async limit(user: User): Promise<void> {
    const wait = await consumeSlidingWindow(
      this.dataSource,
      'push_rate_limits',
      user.id,
      PUSH_RATE_LIMIT.requests,
      PUSH_RATE_LIMIT.seconds,
    );
    if (wait !== null) throw new PushRateLimitedException(wait);
  }
}
