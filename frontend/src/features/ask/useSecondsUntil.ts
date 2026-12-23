import { useEffect, useState } from 'react';

/**
 * Seconds left until `until`, a time in milliseconds, counting down. 0 once it has passed.
 * @param seconds how many there were when `until` was set, shown until the first tick
 */
export function useSecondsUntil(until: number | null, seconds: number): number {
  const [tick, setTick] = useState<{ until: number | null; left: number }>({
    until: null,
    left: 0,
  });
  useEffect(() => {
    if (until === null) return;
    const timer = setInterval(() => {
      const left = Math.max(0, Math.ceil((until - Date.now()) / 1_000));
      setTick({ until, left });
      if (left === 0) clearInterval(timer);
    }, 250);
    return () => clearInterval(timer);
  }, [until]);
  if (until === null) return 0;
  return tick.until === until ? tick.left : seconds;
}
