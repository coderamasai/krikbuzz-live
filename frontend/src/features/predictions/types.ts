import type { OverRef, RunsBucket, Standing } from '@krikbuzz/shared';
import type { MatchSummary } from '../matches/types';

/** What the prediction views need to draw. `toCalls.ts` makes it from what the API sends. */
export interface PredictionQuestion {
  over: OverRef;
  /** The question itself, such as "How many runs will over 18 bring?". */
  title: string;
  /** Who bats, and which balls it is about. */
  context: string;
  /** When it locks, in words, such as "Locks in 3 balls". */
  closes: string;
  /** Legal balls until then. Left out if the over before it has not started. */
  ballsLeft?: number;
}

export type PredictionState =
  /** `problem` says why the last attempt failed. */
  | { status: 'open'; problem?: string }
  | { status: 'submitting'; bucket: RunsBucket }
  | { status: 'submitted'; bucket: RunsBucket }
  /** For visitors, who have to log in first. */
  | { status: 'guest' };

export interface LockedOver {
  /** Such as "Over 17 is in play". */
  title: string;
  /** What has happened in it so far. */
  detail: string;
  /** Null if the user made no call. */
  bucket: RunsBucket | null;
}

export interface PredictionResult {
  id: string;
  title: string;
  /** The user's call and what came of it, as a sentence. */
  detail: string;
  /** Null if the over was never completed. */
  points: number | null;
}

/** Everything on the page that depends on who is looking, except for the leaderboard. */
export interface Calls {
  match: MatchSummary;
  audience: 'fan' | 'guest' | 'admin';
  /** A simulated match starts again when it ends, so the calls go on with the next game. */
  startsAgain: boolean;
  /** The over that is being bowled. */
  locked: LockedOver | null;
  questions: { question: PredictionQuestion; state: PredictionState }[];
  /** Latest over first. */
  results: PredictionResult[];
}

export interface LeaderboardRow extends Standing {
  id: string;
  name: string;
}

export interface LeaderboardData {
  /** How many players are ranked. */
  total: number;
  rows: LeaderboardRow[];
  /** The user's own place, wherever it is. Null without a result so far. */
  own: LeaderboardRow | null;
}
