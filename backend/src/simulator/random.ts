/** A number from 0 up to, but not including, 1. Passed in, so that tests can repeat a match. */
export type Random = () => number;

export function pick<T>(random: Random, options: readonly T[]): T {
  const option = options[Math.floor(random() * options.length)];
  if (option === undefined) throw new Error('There is nothing to pick from');
  return option;
}

/** Picks a key, as often as its weight says compared to the others. */
export function pickWeighted<K extends string>(random: Random, weights: Record<K, number>): K {
  const entries = Object.entries(weights) as [K, number][];
  let left = random() * entries.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [key, weight] of entries) {
    left -= weight;
    if (left < 0) return key;
  }
  // Only reached through rounding, when `left` ends at exactly 0.
  return pick(
    random,
    entries.map(([key]) => key),
  );
}
