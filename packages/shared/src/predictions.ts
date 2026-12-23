import { z } from 'zod';
import { matchIdSchema } from './matches.js';

/** How many runs an over brings, in ascending order. */
export const RUNS_BUCKETS = ['0-5', '6-10', '11+'] as const;
export const runsBucketSchema = z.enum(RUNS_BUCKETS);
export type RunsBucket = z.infer<typeof runsBucketSchema>;

/** What a prediction earns: for the right bucket, for the one next to it, and for any other. */
export const PREDICTION_POINTS = { exact: 10, adjacent: 3, other: 0 } as const;

/**
 * `submitted` until the first ball of the over, `locked` while the over is bowled, and then
 * `scored`. `void` if the innings ended before the over was complete.
 */
export const PREDICTION_STATUSES = ['submitted', 'locked', 'scored', 'void'] as const;
export const predictionStatusSchema = z.enum(PREDICTION_STATUSES);
export type PredictionStatus = z.infer<typeof predictionStatusSchema>;

const count = z.number().int().min(0);

/** Which over of a match is meant. The same numbers as in `ballSchema`. */
export const overRefSchema = z.object({
  /** A simulated match is played again and again. Each playing is one round. */
  round: z.number().int().min(1),
  innings: z.number().int().min(1).max(4),
  /** Counted from 0: over 5 is the one with the balls 5.1 to 5.6. */
  over: z.number().int().min(0).max(49),
});
export type OverRef = z.infer<typeof overRefSchema>;

/**
 * Request body of `POST /api/matches/:id/predictions`, about an over of the current round.
 * Strict, so an attempt to set points or a time is rejected and not silently ignored.
 */
export const predictionRequestSchema = z.strictObject({
  innings: overRefSchema.shape.innings,
  over: overRefSchema.shape.over,
  bucket: runsBucketSchema,
});
export type PredictionRequest = z.infer<typeof predictionRequestSchema>;

/** A prediction as shown to the user who made it. Also the response body of a submission. */
export const predictionSchema = overRefSchema.extend({
  id: z.uuid(),
  matchId: matchIdSchema,
  bucket: runsBucketSchema,
  status: predictionStatusSchema,
  /** What the over brought, extras included. This and the three below are null until it is scored. */
  actualRuns: count.nullable(),
  actualBucket: runsBucketSchema.nullable(),
  points: count.nullable(),
  scoredAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type Prediction = z.infer<typeof predictionSchema>;

/** How a user is doing in a match. Only scored predictions count. */
export const standingSchema = z.object({
  /** Users with the same points share a rank, and the ranks after it are skipped: 1, 2, 2, 4. */
  rank: z.number().int().min(1),
  totalPoints: count,
  /** Predictions of exactly the right bucket. */
  correctPredictions: count,
  totalPredictions: count,
});
export type Standing = z.infer<typeof standingSchema>;

/** The user is given by an ID and the name they chose, and by nothing else. */
export const leaderboardEntrySchema = standingSchema.extend({
  user: z.strictObject({ id: z.uuid(), name: z.string() }),
});
export type LeaderboardEntry = z.infer<typeof leaderboardEntrySchema>;

export const LEADERBOARD_PAGE_SIZE = 20;
export const LARGEST_PAGE = 100;

const pageQuery = (defaultLimit: number) =>
  z.strictObject({
    limit: z.coerce.number().int().min(1).max(LARGEST_PAGE).default(defaultLimit),
    offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  });

/** Query string of `GET /api/matches/:id/leaderboard`. */
export const leaderboardQuerySchema = pageQuery(LEADERBOARD_PAGE_SIZE);
export type PageQuery = z.infer<typeof leaderboardQuerySchema>;

/** Response body of `GET /api/matches/:id/leaderboard`, best first, over all rounds of the match. */
export const leaderboardSchema = z.object({
  matchId: matchIdSchema,
  /** How many users are ranked, on this page and all others. */
  total: count,
  entries: z.array(leaderboardEntrySchema),
});
export type Leaderboard = z.infer<typeof leaderboardSchema>;

/** Query string of `GET /api/matches/:id/predictions/me`. By default, more than one round. */
export const ownPredictionsQuerySchema = pageQuery(50);

/** Response body of `GET /api/matches/:id/predictions/me`, latest over first. */
export const ownPredictionsSchema = z.object({
  matchId: matchIdSchema,
  total: count,
  predictions: z.array(predictionSchema),
  /** Null until a prediction has been scored. */
  standing: standingSchema.nullable(),
});
export type OwnPredictions = z.infer<typeof ownPredictionsSchema>;
