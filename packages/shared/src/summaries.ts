import { z } from 'zod';
import { MAX_SEQUENCE, matchIdSchema, teamSchema } from './matches.js';

/** Every AI summary of an innings has exactly this many highlights: never fewer, never more. */
export const INNINGS_SUMMARY_HIGHLIGHTS = 3;
/** A few words, short enough for one line on a phone. */
export const HIGHLIGHT_TITLE_MAX_LENGTH = 60;
/** One sentence. */
export const HIGHLIGHT_DESCRIPTION_MAX_LENGTH = 200;

/** One highlight of an innings, written by AI from the innings' recorded data. */
export const inningsHighlightSchema = z.object({
  title: z.string().min(1).max(HIGHLIGHT_TITLE_MAX_LENGTH),
  description: z.string().min(1).max(HIGHLIGHT_DESCRIPTION_MAX_LENGTH),
});
export type InningsHighlight = z.infer<typeof inningsHighlightSchema>;

export const inningsHighlightsSchema = z
  .array(inningsHighlightSchema)
  .length(INNINGS_SUMMARY_HIGHLIGHTS);

/**
 * `in_progress` while the innings is being played: a summary is only ever written after it has
 * ended. Then `pending` until the summary is written, and `ready`, or `unavailable` if it could
 * not be written from the data in time. Nothing is ever made up in place of a summary.
 */
export const INNINGS_SUMMARY_STATUSES = ['in_progress', 'pending', 'ready', 'unavailable'] as const;
export const inningsSummaryStatusSchema = z.enum(INNINGS_SUMMARY_STATUSES);
export type InningsSummaryStatus = z.infer<typeof inningsSummaryStatusSchema>;

/** Path parameters of `/api/matches/:id/innings/:inningsId/summary`. */
export const inningsSummaryParamsSchema = z.strictObject({
  id: matchIdSchema,
  inningsId: z.uuid(),
});
export type InningsSummaryParams = z.infer<typeof inningsSummaryParamsSchema>;

/** Counts the finished summaries of a match in the order they were finished. */
export const summarySeqSchema = z.number().int().min(1).max(MAX_SEQUENCE);

const count = z.number().int().min(0);

/** Response body of `GET /api/matches/:id/innings/:inningsId/summary`. */
export const inningsAiSummarySchema = z.object({
  matchId: matchIdSchema,
  inningsId: z.uuid(),
  /** 1 for the side that bats first, 2 for the chase. */
  innings: z.number().int().min(1).max(4),
  /** A simulated match is played again and again. Each playing is a round. */
  round: z.number().int().min(1),
  battingTeam: teamSchema,
  /** The final score once the innings has ended, the score so far before. */
  score: z.object({
    runs: count,
    wickets: count,
    legalBalls: count,
    /** Overs and balls, counted from legal deliveries only: 75 legal balls are `12.3`. */
    overs: z.string().regex(/^\d+\.[0-5]$/),
  }),
  status: inningsSummaryStatusSchema,
  /** Exactly three, set exactly when the status is `ready`. */
  highlights: inningsHighlightsSchema.nullable(),
  /**
   * Where the summary stands in the order in which the match's summaries were finished, for
   * `summarySince`. Null until it is ready or unavailable.
   */
  summarySeq: summarySeqSchema.nullable(),
  /** When the summary was written. Null unless it is ready. */
  generatedAt: z.iso.datetime().nullable(),
});
export type InningsAiSummary = z.infer<typeof inningsAiSummarySchema>;
