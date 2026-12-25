/** The first retry comes this soon. Each further one waits twice as long as the one before. */
const FIRST_RETRY_SECONDS = 5;
/** Retries never get further apart than this. */
const LONGEST_RETRY_SECONDS = 300;
/** A push service may ask for more time than that with Retry-After, up to this. */
const LONGEST_RETRY_AFTER_SECONDS = 900;

/**
 * Attempts at one notification for one browser, the first included. An attempt counts when it
 * starts, so a crash uses one up too: a message that brings the server down cannot do it for
 * ever. The waits between so many attempts add up to about 50 minutes.
 */
export const MAX_DELIVERY_ATTEMPTS = 16;

/**
 * How long to wait after an attempt that failed: 5, 10, 20, 40, 80 and 160 seconds, and then
 * 5 minutes each time. A longer Retry-After of the push service is respected.
 * @param attempt the attempt that failed; the first is 1
 */
export function retryDelaySeconds(attempt: number, retryAfterSeconds = 0): number {
  const backoff = Math.min(FIRST_RETRY_SECONDS * 2 ** (attempt - 1), LONGEST_RETRY_SECONDS);
  return Math.max(backoff, Math.min(retryAfterSeconds, LONGEST_RETRY_AFTER_SECONDS));
}
