import type { Prediction as PredictionView } from '@krikbuzz/shared';
import type { Prediction } from './prediction.entity.js';

/** Lists each field on purpose, so a new column is never exposed by accident. */
export function toPredictionView(prediction: Prediction): PredictionView {
  return {
    id: prediction.id,
    matchId: prediction.matchId,
    round: prediction.round,
    innings: prediction.inningsNumber,
    over: prediction.overNumber,
    bucket: prediction.predictedBucket,
    status: prediction.status,
    actualRuns: prediction.actualRuns,
    actualBucket: prediction.actualBucket,
    points: prediction.points,
    scoredAt: prediction.scoredAt?.toISOString() ?? null,
    createdAt: prediction.createdAt.toISOString(),
  };
}
