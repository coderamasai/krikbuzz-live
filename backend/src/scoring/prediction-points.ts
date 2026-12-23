import { PREDICTION_POINTS, RUNS_BUCKETS, type RunsBucket } from '@krikbuzz/shared';

/** The bucket that an over with this many runs belongs to. */
export function bucketOf(runs: number): RunsBucket {
  if (runs <= 5) return '0-5';
  return runs <= 10 ? '6-10' : '11+';
}

export function pointsFor(predicted: RunsBucket, actual: RunsBucket): number {
  const distance = Math.abs(RUNS_BUCKETS.indexOf(predicted) - RUNS_BUCKETS.indexOf(actual));
  if (distance === 0) return PREDICTION_POINTS.exact;
  return distance === 1 ? PREDICTION_POINTS.adjacent : PREDICTION_POINTS.other;
}
