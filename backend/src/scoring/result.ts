export interface FinishedInnings {
  battingTeamId: string;
  runs: number;
  wickets: number;
}

/** `winnerId` is null for a tie. */
export type MatchResult =
  { winnerId: string; by: 'runs' | 'wickets'; margin: number } | { winnerId: null };

/** The result of a match with one innings a side. A side has ten wickets to lose. */
export function decideResult(first: FinishedInnings, chase: FinishedInnings): MatchResult {
  if (chase.runs > first.runs) {
    return { winnerId: chase.battingTeamId, by: 'wickets', margin: 10 - chase.wickets };
  }
  if (chase.runs === first.runs) return { winnerId: null };
  return { winnerId: first.battingTeamId, by: 'runs', margin: first.runs - chase.runs };
}

export function describeResult(result: MatchResult, teamName: (id: string) => string): string {
  if (result.winnerId === null) return 'Match tied';
  const { winnerId, by, margin } = result;
  return `${teamName(winnerId)} won by ${margin} ${margin === 1 ? by.slice(0, -1) : by}`;
}
