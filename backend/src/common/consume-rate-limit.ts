import { RateLimiterRes, type RateLimiterMemory } from 'rate-limiter-flexible';
import { RateLimitExceededException } from './rate-limit-exceeded.exception.js';

/** @throws {RateLimitExceededException} once `key` has used up what the limiter allows */
export async function consumeRateLimit(limiter: RateLimiterMemory, key: string): Promise<void> {
  try {
    await limiter.consume(key);
  } catch (rejection) {
    // The library rejects with a result object, not an Error, when the limit is reached.
    if (!(rejection instanceof RateLimiterRes)) throw rejection;
    throw new RateLimitExceededException(Math.ceil(rejection.msBeforeNext / 1000));
  }
}
