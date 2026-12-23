import { MATCH_FORMATS, type MatchFormat } from '@krikbuzz/shared';

/** What the match views need to draw. `fromApi.ts` makes it from what the API sends. */
export { MATCH_FORMATS, type MatchFormat };

export const MATCH_STATUSES = ['live', 'upcoming', 'completed'] as const;
export type MatchStatus = (typeof MATCH_STATUSES)[number];

export interface Team {
  name: string;
  /** Three-letter abbreviation. */
  code: string;
}

export interface InningsScore {
  runs: number;
  wickets: number;
  /** Legal deliveries bowled. */
  balls: number;
}

export interface MatchSide {
  team: Team;
  /** One entry for each innings started, so two in a Test match. */
  innings: InningsScore[];
}

export interface MatchSummary {
  id: string;
  status: MatchStatus;
  format: MatchFormat;
  competition: string;
  venue: string;
  /** ISO 8601 date and time. Null while no start time is known. */
  startsAt: string | null;
  sides: [MatchSide, MatchSide];
  /** While live, the index in `sides` of the team that is batting. */
  battingSide?: 0 | 1;
  /** The match is in progress, but nobody is bowling at the moment. */
  isPaused?: boolean;
  /** The state of play or the result, such as "Won by 12 runs". */
  note?: string;
  /** A second line under the note, such as "Second innings, run rate 8.25". */
  noteDetail?: string;
}

export type Ball =
  | { kind: 'runs'; runs: number }
  | { kind: 'wicket'; runs: number }
  | { kind: 'wide' | 'no_ball' | 'bye' | 'leg_bye'; runs: number };

export interface Over {
  /** Counted from 1. */
  number: number;
  balls: Ball[];
}

export interface BatterRow {
  name: string;
  /** How the batter got out, or "not out". */
  status: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  onStrike?: boolean;
}

export interface BowlerRow {
  name: string;
  balls: number;
  maidens: number;
  runs: number;
  wickets: number;
  isBowling?: boolean;
}

export interface CommentaryEntry {
  id: string;
  /** The ball's sequence number, which its AI commentary refers to. */
  sequence: number;
  /** Position in the innings, such as "16.4". */
  over: string;
  ball: Ball;
  text: string;
}

/** The innings that is being played, or the last one of a completed match. */
export interface InningsCard {
  /** The index in `sides` of the team that bats in this innings. */
  battingSide: 0 | 1;
  /** Only during a chase. */
  target?: number;
  /** Legal deliveries left in the innings, for limited-overs matches. */
  ballsRemaining?: number;
  partnership: { runs: number; balls: number };
  batting: BatterRow[];
  bowling: BowlerRow[];
  extras: number;
  /** Newest over first. */
  recentOvers: Over[];
  runsPerOver: { runs: number; wickets: number }[];
  /** Newest ball first. */
  commentary: CommentaryEntry[];
}

export interface MatchDetail {
  summary: MatchSummary;
  /** Null before the first ball. */
  innings: InningsCard | null;
}
