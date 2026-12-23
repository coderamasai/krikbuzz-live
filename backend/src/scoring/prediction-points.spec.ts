import { describe, expect, it } from '@jest/globals';
import { RUNS_BUCKETS } from '@krikbuzz/shared';
import { bucketOf, pointsFor } from './prediction-points.js';

describe('bucketOf', () => {
  it.each([
    [0, '0-5'],
    [5, '0-5'],
    [6, '6-10'],
    [10, '6-10'],
    [11, '11+'],
    [36, '11+'],
    [77, '11+'],
  ])('puts %i runs into %s', (runs, bucket) => {
    expect(bucketOf(runs)).toBe(bucket);
  });
});

describe('pointsFor', () => {
  it('gives 10 points for the right bucket, 3 for the one next to it, and 0 for the other', () => {
    const table = RUNS_BUCKETS.map((predicted) =>
      RUNS_BUCKETS.map((actual) => pointsFor(predicted, actual)),
    );
    expect(table).toEqual([
      [10, 3, 0],
      [3, 10, 3],
      [0, 3, 10],
    ]);
  });
});
