import { z } from 'zod';
import { chatMessageSchema } from './chat.js';
import { COMMENTARY_MAX_LENGTH } from './commentary.js';
import { ballSchema, MAX_SEQUENCE, matchDetailSchema, matchIdSchema } from './matches.js';
import {
  leaderboardSchema,
  overRefSchema,
  predictionSchema,
  runsBucketSchema,
  standingSchema,
} from './predictions.js';
import { inningsHighlightsSchema, summarySeqSchema } from './summaries.js';

/** Where the live updates of a match are, as in `/ws?matchId=demo&since=25`. Outside of `/api`. */
export const LIVE_PATH = '/ws';

/** What a client can ask for in addition to the balls. */
export const LIVE_TOPICS = ['match', 'predictions', 'chat', 'commentary', 'summaries'] as const;
export type LiveTopic = (typeof LIVE_TOPICS)[number];

/**
 * Query string of a live connection. A sequence number has to be written in digits
 * only: a client that sends nonsense is told so, and not given the whole history.
 */
const sequenceParam = z
  .string()
  .regex(/^\d{1,10}$/)
  .transform(Number)
  .pipe(z.number().max(MAX_SEQUENCE));

export const liveQuerySchema = z.object({
  matchId: matchIdSchema,
  /** The last sequence number already received. 0 asks for the whole history. */
  since: sequenceParam.default(0),
  /**
   * With `chat`: the sequence number of the last chat message already received, a counter
   * of its own. Every message after it is sent, then each new one. Without it, only the
   * messages that are stored after the connection was opened are sent.
   */
  chatSince: sequenceParam.optional(),
  /**
   * With `commentary`: the `commentarySeq` of the last AI commentary message already
   * received, a counter of its own and not the number of a ball. Every message after it is
   * sent, then each new one. Without it, only lines finished after connecting are sent.
   */
  commentarySince: sequenceParam.optional(),
  /**
   * With `summaries`: the `summarySeq` of the last AI innings summary event already received, a
   * counter of its own. Every event after it is sent, then each new one. Without it, only
   * summaries finished after connecting are sent.
   */
  summarySince: sequenceParam.optional(),
  /**
   * Topics separated by commas, as in `match,predictions`. `match` asks for
   * {@link matchMessageSchema} messages, `predictions` for everything about
   * predictions and the leaderboard, `chat` for the fan chat of the match,
   * `commentary` for its AI commentary, and `summaries` for the AI summary of each innings.
   * Without it, balls are all that is sent.
   */
  include: z
    .string()
    .transform((value) => value.split(','))
    .pipe(z.array(z.enum(LIVE_TOPICS)))
    .default([]),
});
export type LiveQuery = z.infer<typeof liveQuerySchema>;

/**
 * One delivery. Every ball after `since` arrives exactly once and in ascending order,
 * first those that were missed and then each new one as soon as it is stored.
 */
export const ballMessageSchema = z.object({
  type: z.literal('ball'),
  /** The sequence number of the ball, for the next `since`. */
  seq: ballSchema.shape.sequence,
  matchId: matchIdSchema,
  ball: ballSchema,
});
export type BallMessage = z.infer<typeof ballMessageSchema>;

/**
 * The match with its scorecards, as `GET /api/matches/:id` returns it. Sent only on
 * request: once after the missed balls, and then after every change. It never
 * counts a ball that the client has not received yet.
 */
export const matchMessageSchema = z.object({
  type: z.literal('match'),
  matchId: matchIdSchema,
  match: matchDetailSchema,
});
export type MatchMessage = z.infer<typeof matchMessageSchema>;

/** A prediction was stored. Sent only to the connections of the user who made it. */
export const predictionSubmittedSchema = z.object({
  type: z.literal('prediction:submitted'),
  matchId: matchIdSchema,
  prediction: predictionSchema,
});

/** The first ball of an over with predictions was bowled. No more are accepted for it. */
export const predictionLockedSchema = overRefSchema.extend({
  type: z.literal('prediction:locked'),
  matchId: matchIdSchema,
});

/** The predictions for an over have their result. */
export const predictionScoredSchema = overRefSchema.extend({
  type: z.literal('prediction:scored'),
  matchId: matchIdSchema,
  /** `void` if the innings ended before the over was complete. */
  status: z.enum(['scored', 'void']),
  /** Null if the predictions are void. */
  actualRuns: z.number().int().min(0).nullable(),
  actualBucket: runsBucketSchema.nullable(),
  /** The user's own prediction. Null for guests, and for users who made none. */
  prediction: predictionSchema.nullable(),
});

/** Follows the scoring of an over that somebody predicted. */
export const leaderboardUpdatedSchema = z.object({
  type: z.literal('leaderboard:updated'),
  matchId: matchIdSchema,
  /** The first page, as `GET /api/matches/:id/leaderboard` returns it. */
  leaderboard: leaderboardSchema,
  /** How the user is doing, on whichever page that is. Null for guests. */
  standing: standingSchema.nullable(),
});

/**
 * Everything about predictions. Sent on request, each event once, and after the change
 * has been committed. There is no replay: a client that has just connected reads the
 * current state from the REST API, and is told about every change after that.
 */
export const predictionMessageSchema = z.discriminatedUnion('type', [
  predictionSubmittedSchema,
  predictionLockedSchema,
  predictionScoredSchema,
  leaderboardUpdatedSchema,
]);
export type PredictionMessage = z.infer<typeof predictionMessageSchema>;

/**
 * A chat message that passed moderation. Sent on request, each one once and in the order of
 * `message.sequence`: first those after `chatSince`, then each new one as soon as it is stored.
 */
export const chatMessageEventSchema = z.object({
  type: z.literal('chat:message'),
  matchId: matchIdSchema,
  message: chatMessageSchema,
});
export type ChatMessageEvent = z.infer<typeof chatMessageEventSchema>;

const commentarySeqSchema = z.number().int().min(1).max(MAX_SEQUENCE);

/**
 * The AI commentary line of a ball, sent once it has been stored. Never before the ball itself
 * on the same connection. Lines are sent in the order of `commentarySeq`, which is the order in
 * which they were finished; `ballSeq` says which ball each one is about.
 */
export const commentaryMessageSchema = z.object({
  type: z.literal('commentary'),
  matchId: matchIdSchema,
  ballSeq: ballSchema.shape.sequence,
  text: z.string().min(1).max(COMMENTARY_MAX_LENGTH),
  /** For the next `commentarySeq`. */
  commentarySeq: commentarySeqSchema,
});
export type CommentaryMessage = z.infer<typeof commentaryMessageSchema>;

/**
 * No line could be written for this ball in time, for example because the AI provider was
 * unavailable. Nothing is made up instead. Counted with the lines, by `commentarySeq`.
 */
export const commentaryUnavailableMessageSchema = z.object({
  type: z.literal('commentary:unavailable'),
  matchId: matchIdSchema,
  ballSeq: ballSchema.shape.sequence,
  commentarySeq: commentarySeqSchema,
});
export type CommentaryUnavailableMessage = z.infer<typeof commentaryUnavailableMessageSchema>;

export const commentaryEventSchema = z.discriminatedUnion('type', [
  commentaryMessageSchema,
  commentaryUnavailableMessageSchema,
]);
export type CommentaryEvent = z.infer<typeof commentaryEventSchema>;

/**
 * The AI summary of an innings, sent once it has been stored with exactly three highlights.
 * Never before the ball that ended the innings, on the same connection. Summaries are sent in
 * the order of `summarySeq`, which is the order in which they were finished.
 */
export const inningsSummaryMessageSchema = z.object({
  type: z.literal('innings:summary'),
  matchId: matchIdSchema,
  inningsId: z.uuid(),
  highlights: inningsHighlightsSchema,
  /** For the next `summarySince`. */
  summarySeq: summarySeqSchema,
});
export type InningsSummaryMessage = z.infer<typeof inningsSummaryMessageSchema>;

/**
 * No summary could be written for this innings from its data, for example because the AI
 * provider was unavailable for too long. Nothing is made up instead. Counted with the summaries.
 */
export const inningsSummaryUnavailableMessageSchema = z.object({
  type: z.literal('innings:summary:unavailable'),
  matchId: matchIdSchema,
  inningsId: z.uuid(),
  summarySeq: summarySeqSchema,
});
export type InningsSummaryUnavailableMessage = z.infer<
  typeof inningsSummaryUnavailableMessageSchema
>;

export const inningsSummaryEventSchema = z.discriminatedUnion('type', [
  inningsSummaryMessageSchema,
  inningsSummaryUnavailableMessageSchema,
]);
export type InningsSummaryEvent = z.infer<typeof inningsSummaryEventSchema>;

/** Everything that the server sends. Clients have nothing to send. */
export const liveMessageSchema = z.discriminatedUnion('type', [
  ballMessageSchema,
  matchMessageSchema,
  ...predictionMessageSchema.options,
  chatMessageEventSchema,
  commentaryMessageSchema,
  commentaryUnavailableMessageSchema,
  inningsSummaryMessageSchema,
  inningsSummaryUnavailableMessageSchema,
]);
export type LiveMessage = z.infer<typeof liveMessageSchema>;
