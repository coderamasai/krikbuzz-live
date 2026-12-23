import { Injectable } from '@nestjs/common';
import { RateLimiterMemory } from 'rate-limiter-flexible';
import { consumeRateLimit } from '../common/consume-rate-limit.js';
import { clientKey } from './client-key.js';

export const FAILED_LOGIN_LIMIT = 5;

const MINUTE = 60;

/**
 * Limits password guessing and the CPU cost of hashing. Counts are kept in
 * memory, so each API instance has its own.
 */
@Injectable()
export class AuthRateLimiter {
  private readonly signups = new RateLimiterMemory({ points: 20, duration: MINUTE });
  private readonly logins = new RateLimiterMemory({ points: 60, duration: MINUTE });

  /**
   * Counts per client and account together. Counting per account alone would let
   * anyone lock a stranger out by failing to log in as them.
   */
  private readonly failedLogins = new RateLimiterMemory({
    points: FAILED_LOGIN_LIMIT,
    duration: 15 * MINUTE,
  });

  async consumeSignup(ip: string): Promise<void> {
    await consumeRateLimit(this.signups, clientKey(ip));
  }

  /**
   * Counts the attempt as failed before the password is checked, so parallel
   * requests cannot slip past the limit. A success clears it again.
   */
  async consumeLogin(ip: string, email: string): Promise<void> {
    await consumeRateLimit(this.logins, clientKey(ip));
    await consumeRateLimit(this.failedLogins, accountKey(ip, email));
  }

  async loginSucceeded(ip: string, email: string): Promise<void> {
    await this.failedLogins.delete(accountKey(ip, email));
  }
}

const accountKey = (ip: string, email: string) => `${clientKey(ip)} ${email}`;
