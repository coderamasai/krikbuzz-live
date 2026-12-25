import type { MatchSummary } from '@krikbuzz/shared';

/** Where the browser keeps the last scores it saw, for when it is offline. */
export const OFFLINE_SCORECARDS_KEY = 'krikbuzz-live.offline-scorecards.v1';
/** Matches kept. The demo match is the one that matters; a few more cost nothing. */
const KEPT = 3;

/**
 * The score of a match as the API last gave it to this browser. Only public facts of the match,
 * which every visitor sees: nothing about the fan, their predictions or the chat. Shown only
 * while the API cannot be reached, and always as an old copy, never as live.
 */
export interface OfflineScorecard {
  matchId: string;
  /** When this browser received the score, as an ISO time. */
  savedAt: string;
  /** The ball the score is up to: a copy is only ever replaced by a newer one. */
  lastSequence: number;
  competition: string;
  home: string;
  away: string;
  status: MatchSummary['status'];
  result: string | null;
  /** The innings being played or the last one, or null before the first ball. */
  innings: {
    number: number;
    battingTeam: string;
    runs: number;
    wickets: number;
    overs: string;
    runRate: number | null;
    target: number | null;
    /** Null when the innings has no target, or it is over. */
    runsRequired: number | null;
    ballsRemaining: number | null;
  } | null;
}

/** The facts of the score that are kept. Anything else the API adds is left out. */
export function toOfflineScorecard(match: MatchSummary, savedAt: Date): OfflineScorecard {
  const [home, away] = match.teams;
  const current = match.innings.at(-1);
  const battingTeam = match.teams.find(({ id }) => id === current?.battingTeamId);
  // A chase that is still on: the side batting second, before its innings ends.
  const target = current && !current.closed ? current.target : null;
  const ballsRemaining =
    current && target !== null && match.oversPerInnings !== null
      ? Math.max(0, match.oversPerInnings * 6 - current.legalBalls)
      : null;
  return {
    matchId: match.id,
    savedAt: savedAt.toISOString(),
    lastSequence: match.lastSequence,
    competition: match.competition,
    home: home.name,
    away: away.name,
    status: match.status,
    result: match.result,
    innings:
      current && battingTeam
        ? {
            number: current.number,
            battingTeam: battingTeam.name,
            runs: current.runs,
            wickets: current.wickets,
            overs: current.overs,
            runRate: current.runRate,
            target: current.target,
            runsRequired: target === null ? null : Math.max(0, target - current.runs),
            ballsRemaining,
          }
        : null,
  };
}

type Saved = Record<string, OfflineScorecard>;

const isScorecard = (value: unknown): value is OfflineScorecard => {
  const card = value as Partial<OfflineScorecard> | null;
  return (
    typeof card === 'object' &&
    card !== null &&
    typeof card.matchId === 'string' &&
    typeof card.savedAt === 'string' &&
    !Number.isNaN(Date.parse(card.savedAt)) &&
    typeof card.lastSequence === 'number' &&
    typeof card.home === 'string' &&
    typeof card.away === 'string'
  );
};

/** What is saved, as stored. */
export function readSavedScorecards(): string | null {
  try {
    return safeStorage()?.getItem(OFFLINE_SCORECARDS_KEY) ?? null;
  } catch {
    return null;
  }
}

/** What is saved. Anything unreadable counts as nothing: a copy is never worth an error. */
function parseSaved(raw: string | null): Saved {
  try {
    const parsed: unknown = JSON.parse(raw ?? '{}');
    if (typeof parsed !== 'object' || parsed === null) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, OfflineScorecard] =>
          isScorecard(entry[1]) && entry[1].matchId === entry[0],
      ),
    );
  } catch {
    return {};
  }
}

const readAll = (storage: Storage | null = safeStorage()): Saved => {
  try {
    return parseSaved(storage?.getItem(OFFLINE_SCORECARDS_KEY) ?? null);
  } catch {
    return {};
  }
};

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    // Storage can be switched off, in which case nothing is kept.
    return null;
  }
}

/**
 * Keeps the newest score of a match. An older one, say from a request that was slower than
 * the live connection, never replaces a newer one.
 * @returns whether it was kept
 */
export function saveOfflineScorecard(card: OfflineScorecard): boolean {
  const storage = safeStorage();
  if (!storage) return false;
  const saved = readAll(storage);
  const known = saved[card.matchId];
  if (known && known.lastSequence > card.lastSequence) return false;
  saved[card.matchId] = card;
  const kept = Object.values(saved)
    .sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt))
    .slice(0, KEPT);
  try {
    storage.setItem(
      OFFLINE_SCORECARDS_KEY,
      JSON.stringify(Object.fromEntries(kept.map((each) => [each.matchId, each]))),
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * The saved score of this match, or else the one saved last, from what {@link
 * readSavedScorecards} gave. Null if there is none.
 */
export function pickOfflineScorecard(
  raw: string | null,
  matchId?: string,
): OfflineScorecard | null {
  const saved = Object.values(parseSaved(raw));
  if (matchId !== undefined) return saved.find((card) => card.matchId === matchId) ?? null;
  return saved.sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt))[0] ?? null;
}

export const readOfflineScorecard = (matchId?: string): OfflineScorecard | null =>
  pickOfflineScorecard(readSavedScorecards(), matchId);
