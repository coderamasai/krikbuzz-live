import { z } from 'zod';

/** The match that the server-side simulator plays. */
export const DEMO_MATCH_ID = 'demo';

export const MATCH_FORMATS = ['test', 'odi', 't20'] as const;
export const matchFormatSchema = z.enum(MATCH_FORMATS);
export type MatchFormat = z.infer<typeof matchFormatSchema>;

export const MATCH_STATUSES = ['scheduled', 'live', 'completed'] as const;
export const matchStatusSchema = z.enum(MATCH_STATUSES);
export type MatchStatus = z.infer<typeof matchStatusSchema>;

export const PLAYER_ROLES = ['batter', 'wicket_keeper', 'all_rounder', 'bowler'] as const;
export type PlayerRole = (typeof PLAYER_ROLES)[number];

export const WICKET_KINDS = [
  'bowled',
  'caught',
  'lbw',
  'run_out',
  'stumped',
  'hit_wicket',
] as const;
export const wicketKindSchema = z.enum(WICKET_KINDS);
export type WicketKind = z.infer<typeof wicketKindSchema>;

export const MAX_SEQUENCE = 2_147_483_647;
const count = z.number().int().min(0);
const rate = z.number().min(0);
const sequence = z.number().int().min(1).max(MAX_SEQUENCE);

/** Lowercase words joined by hyphens, such as `demo`. */
export const matchIdSchema = z
  .string()
  .max(64)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

/** Path parameters of `/api/matches/:id` and everything below it. */
export const matchParamsSchema = z.strictObject({ id: matchIdSchema });
export type MatchParams = z.infer<typeof matchParamsSchema>;

export const teamSchema = z.object({ id: z.uuid(), name: z.string(), code: z.string() });
export type MatchTeam = z.infer<typeof teamSchema>;

export const playerRefSchema = z.object({ id: z.uuid(), name: z.string() });
export type PlayerRef = z.infer<typeof playerRefSchema>;

export const inningsScoreSchema = z.object({
  /** Identifies the innings, as in `/api/matches/:id/innings/:inningsId/summary`. */
  id: z.uuid(),
  /** 1 for the side that bats first, 2 for the chase. */
  number: z.number().int().min(1).max(4),
  battingTeamId: z.uuid(),
  runs: count,
  wickets: count,
  /** Wides and no-balls are not included. */
  legalBalls: count,
  /** Overs and balls, counted from legal deliveries only: 75 legal balls are `12.3`. */
  overs: z.string().regex(/^\d+\.[0-5]$/),
  /** Runs per six legal balls. Null until a legal ball has been bowled. */
  runRate: rate.nullable(),
  /** Runs needed to win. Null for the side that bats first. */
  target: count.nullable(),
  closed: z.boolean(),
});
export type InningsSummary = z.infer<typeof inningsScoreSchema>;

export const matchSummarySchema = z.object({
  id: matchIdSchema,
  format: matchFormatSchema,
  /** Null means unlimited overs. */
  oversPerInnings: z.number().int().min(1).nullable(),
  competition: z.string(),
  venue: z.string(),
  status: matchStatusSchema,
  /** Null until a start time is known. */
  startsAt: z.iso.datetime().nullable(),
  teams: z.tuple([teamSchema, teamSchema]),
  /** The innings of the current round, in the order they were played. */
  innings: z.array(inningsScoreSchema),
  /** Set once the match is completed. */
  result: z.string().nullable(),
  /**
   * Null for a match that people play. Otherwise the match is computer generated,
   * and `running` tells whether new balls are being bowled right now.
   */
  simulation: z
    .object({
      running: z.boolean(),
      /** A simulated match starts again when it ends. Each playing is one round. */
      round: z.number().int().min(1),
      /** How the round before this one ended. */
      previousResult: z.string().nullable(),
    })
    .nullable(),
  /** Sequence number of the newest ball, 0 before the first. */
  lastSequence: count,
});
export type MatchSummary = z.infer<typeof matchSummarySchema>;

/** Response body of `GET /api/matches`. */
export const matchListSchema = z.object({ matches: z.array(matchSummarySchema) });
export type MatchList = z.infer<typeof matchListSchema>;

export const batterScoreSchema = z.object({
  player: playerRefSchema,
  runs: count,
  /** Balls faced. A wide is not faced, a no-ball is. */
  balls: count,
  fours: count,
  sixes: count,
  /** Runs per 100 balls. Null until a ball has been faced. */
  strikeRate: rate.nullable(),
  /** `not out`, or how the batter was dismissed. */
  status: z.string(),
  out: z.boolean(),
  onStrike: z.boolean(),
});
export type BatterScore = z.infer<typeof batterScoreSchema>;

export const bowlerScoreSchema = z.object({
  player: playerRefSchema,
  legalBalls: count,
  overs: z.string(),
  maidens: count,
  /** Runs charged to the bowler, which leaves out byes and leg-byes. */
  runs: count,
  /** Wickets credited to the bowler, which leaves out run-outs. */
  wickets: count,
  wides: count,
  noBalls: count,
  /** Runs conceded per over. Null until a legal ball has been bowled. */
  economy: rate.nullable(),
  /** In the middle of an over right now. */
  bowling: z.boolean(),
});
export type BowlerScore = z.infer<typeof bowlerScoreSchema>;

export const scorecardSchema = inningsScoreSchema.extend({
  extras: z.object({
    wides: count,
    noBalls: count,
    byes: count,
    legByes: count,
    total: count,
  }),
  /** In the order they came in. Players still to bat are left out. */
  batting: z.array(batterScoreSchema),
  bowling: z.array(bowlerScoreSchema),
  partnership: z.object({ runs: count, balls: count }),
  /** One entry for each over that has started, the first over first. */
  overSummaries: z.array(z.object({ runs: count, wickets: count, legalBalls: count })),
  /** The next ball is a free hit. */
  freeHit: z.boolean(),
  /** Null for the side that bats first, and once the innings is closed. */
  chase: z
    .object({
      runsNeeded: count,
      /** Null when overs are unlimited. */
      ballsRemaining: count.nullable(),
      requiredRunRate: rate.nullable(),
    })
    .nullable(),
});
export type Scorecard = z.infer<typeof scorecardSchema>;

/** Response body of `GET /api/matches/:id`. */
export const matchDetailSchema = matchSummarySchema.extend({
  scorecards: z.array(scorecardSchema),
  /** Sequence number of the first ball of this round. Null before it is bowled. */
  firstSequence: sequence.nullable(),
});
export type MatchDetail = z.infer<typeof matchDetailSchema>;

/** One delivery, exactly as it was recorded. */
export const ballSchema = z.object({
  /** Rises by one with every delivery of the match and is never reused. */
  sequence,
  round: z.number().int().min(1),
  innings: z.number().int().min(1).max(4),
  /** Counted from 0, as in `0.1` for the first ball of an innings. */
  over: count,
  /**
   * 1 to 6: the legal ball that this delivery was meant to be. A wide or no-ball
   * has the same number as the ball that is bowled again.
   */
  ball: z.number().int().min(1).max(6),
  striker: playerRefSchema,
  nonStriker: playerRefSchema,
  bowler: playerRefSchema,
  /** Everything the ball added to the total: off the bat and extras. */
  runs: count,
  runsOffBat: count,
  extras: z.object({ wides: count, noBalls: count, byes: count, legByes: count }),
  /** False for a wide or a no-ball, which do not count towards the over. */
  legal: z.boolean(),
  /** The ball reached the boundary. */
  boundary: z.boolean(),
  wicket: z
    .object({
      kind: wicketKindSchema,
      player: playerRefSchema,
      fielder: playerRefSchema.nullable(),
    })
    .nullable(),
  commentary: z.string().nullable(),
  bowledAt: z.iso.datetime(),
});
export type MatchBall = z.infer<typeof ballSchema>;

/** Query string of `GET /api/matches/:id/balls`. */
export const ballHistoryQuerySchema = z.strictObject({
  /** The last sequence number already received. 0 asks for the whole history. */
  since: z.coerce.number().int().min(0).max(MAX_SEQUENCE).default(0),
});
export type BallHistoryQuery = z.infer<typeof ballHistoryQuerySchema>;

/** Response body of `GET /api/matches/:id/balls`: every ball after `since`, in ascending order. */
export const ballHistorySchema = z.object({
  lastSequence: count,
  balls: z.array(ballSchema),
});
export type BallHistory = z.infer<typeof ballHistorySchema>;

/** Request body of `POST /api/matches/:id/simulate`. An empty request starts the simulator. */
export const simulateRequestSchema = z
  .strictObject({ action: z.enum(['start', 'stop']).default('start') })
  .prefault({});
export type SimulateRequest = z.infer<typeof simulateRequestSchema>;

/** Response body of `POST /api/matches/:id/simulate`. */
export const simulateResponseSchema = z.object({
  matchId: matchIdSchema,
  running: z.boolean(),
  /** False when the simulator was already in the requested state, so nothing was done. */
  changed: z.boolean(),
});
export type SimulateResponse = z.infer<typeof simulateResponseSchema>;
