import type { MatchDetail } from '../matches/types';

const MOST = 5;

/**
 * Questions that the match data can answer now: the scorecard decides which. Nothing is
 * suggested before the first ball, when there is nothing to ask about.
 */
export function suggestionsFor(detail: MatchDetail | null | undefined): string[] {
  const innings = detail?.innings;
  if (!detail || !innings) return [];
  const { summary } = detail;
  const battingTeam = summary.sides[innings.battingSide].team.name;
  const isLive = summary.status === 'live';
  const suggestions = [isLive ? 'What is the current score?' : 'What was the result?'];
  if (innings.batting.some(({ runs }) => runs > 0)) suggestions.push('Who is the top scorer?');
  if (innings.bowling.some(({ wickets }) => wickets > 0)) {
    suggestions.push('Who has taken the most wickets?');
  }
  if (isLive && innings.target !== undefined) {
    suggestions.push(`How many runs do ${battingTeam} need?`, 'What is the required run rate?');
  } else if (isLive) {
    suggestions.push('What is the run rate?');
  }
  if (innings.extras > 0) suggestions.push('How many extras have been conceded?');
  suggestions.push('Give me a short summary of the match so far.');
  return suggestions.slice(0, MOST);
}
