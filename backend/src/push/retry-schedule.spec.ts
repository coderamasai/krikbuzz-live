import { describe, expect, it } from '@jest/globals';
import { MAX_DELIVERY_ATTEMPTS, retryDelaySeconds } from './retry-schedule.js';

describe('retryDelaySeconds', () => {
  it('waits twice as long after each failure, but never more than five minutes', () => {
    const delays = Array.from({ length: 9 }, (_, index) => retryDelaySeconds(index + 1));

    expect(delays).toEqual([5, 10, 20, 40, 80, 160, 300, 300, 300]);
  });

  it('spreads all attempts over less than the hour in which a wicket is news', () => {
    let total = 0;
    for (let attempt = 1; attempt < MAX_DELIVERY_ATTEMPTS; attempt += 1) {
      total += retryDelaySeconds(attempt);
    }

    expect(total).toBe(3_015);
  });

  it('waits longer if the push service asks for it, within limits', () => {
    expect(retryDelaySeconds(1, 120)).toBe(120);
    expect(retryDelaySeconds(1, 86_400)).toBe(900);
    // It never makes a retry come sooner.
    expect(retryDelaySeconds(5, 1)).toBe(80);
  });
});
