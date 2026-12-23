import { z } from 'zod';
import { MAX_SEQUENCE, matchIdSchema } from './matches.js';

/** One sentence, short enough to read while the next ball is being bowled. */
export const COMMENTARY_MAX_LENGTH = 160;

/** The balls that `GET /api/matches/:id/commentary` covers at most, about one round. */
export const COMMENTARY_LARGEST_PAGE = 300;

/**
 * `pending` until the AI line is written, then `ready`, or `unavailable` if it could not be
 * written in time. Nothing is ever made up in place of a line that could not be written.
 */
export const COMMENTARY_STATUSES = ['pending', 'ready', 'unavailable'] as const;
export const commentaryStatusSchema = z.enum(COMMENTARY_STATUSES);
export type CommentaryStatus = z.infer<typeof commentaryStatusSchema>;

const ballSequenceSchema = z.number().int().min(1).max(MAX_SEQUENCE);
/** Counts the lines of a match in the order they were finished: not the ball's number. */
const commentarySequenceSchema = z.number().int().min(1).max(MAX_SEQUENCE);

/** The AI commentary of one ball. */
export const commentaryEntrySchema = z.object({
  /** The `sequence` of the ball that the line is about. */
  ballSeq: ballSequenceSchema,
  innings: z.number().int().min(1).max(4),
  status: commentaryStatusSchema,
  /** Set exactly when the status is `ready`. */
  text: z.string().min(1).max(COMMENTARY_MAX_LENGTH).nullable(),
  /**
   * Where the line stands in the order in which lines were finished, for `commentarySince`.
   * Null while it is pending.
   */
  commentarySeq: commentarySequenceSchema.nullable(),
  /** When the line was written. Null unless it is ready. */
  generatedAt: z.iso.datetime().nullable(),
});
export type CommentaryEntry = z.infer<typeof commentaryEntrySchema>;

const cursorSchema = z.coerce.number().int().min(0).max(MAX_SEQUENCE);

/** Query string of `GET /api/matches/:id/commentary`. */
export const commentaryQuerySchema = z.strictObject({
  /** The ball sequence number after which to start. 0 for the first ball of the match. */
  since: cursorSchema.default(0),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(COMMENTARY_LARGEST_PAGE)
    .default(COMMENTARY_LARGEST_PAGE),
});
export type CommentaryQuery = z.infer<typeof commentaryQuerySchema>;

/** Response body of `GET /api/matches/:id/commentary`, as of one moment. */
export const commentaryPageSchema = z.object({
  matchId: matchIdSchema,
  /** One for each ball after `since` that has a line or is waiting for one, in ball order. */
  entries: z.array(commentaryEntrySchema),
  /** Whether more balls with lines follow this page. */
  hasMore: z.boolean(),
  /**
   * The newest `commentarySeq` of the match, 0 if there is none. A live connection with
   * `commentarySince` set to this misses nothing that was finished after this answer.
   */
  lastSequence: z.number().int().min(0).max(MAX_SEQUENCE),
  /**
   * The newest ball at the same moment. Every ball up to it that has no entry here has no AI
   * line and will not get one: it was bowled before AI commentary began.
   */
  lastBall: z.number().int().min(0).max(MAX_SEQUENCE),
});
export type CommentaryPage = z.infer<typeof commentaryPageSchema>;
