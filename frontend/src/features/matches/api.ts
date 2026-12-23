import {
  API_ROUTES,
  ballHistorySchema,
  matchBallsPath,
  matchDetailSchema,
  matchListSchema,
  matchPath,
  matchSimulatePath,
  simulateResponseSchema,
  type MatchSummary,
  type SimulateRequest,
  type SimulateResponse,
} from '@krikbuzz/shared';
import { isAxiosError } from 'axios';
import { apiClient } from '../../api/client';
import { countedBalls, type MatchSnapshot } from './snapshot';

export async function fetchMatches(signal: AbortSignal): Promise<MatchSummary[]> {
  const response = await apiClient.get<unknown>(API_ROUTES.matches, { signal });
  return matchListSchema.parse(response.data).matches;
}

/** The address of a match is typed by people, so a malformed ID is as unknown as any other. */
const isUnknownMatch = (error: unknown) =>
  isAxiosError(error) && [400, 404].includes(error.response?.status ?? 0);

/**
 * Reads the match, and then only the balls that are not in `known` yet.
 * @returns null if there is no such match
 */
export async function fetchMatch(
  matchId: string,
  known: MatchSnapshot | null | undefined,
  signal: AbortSignal,
): Promise<MatchSnapshot | null> {
  let response;
  try {
    response = await apiClient.get<unknown>(matchPath(matchId), { signal });
  } catch (error) {
    if (isUnknownMatch(error)) return null;
    throw error;
  }
  const match = matchDetailSchema.parse(response.data);
  if (match.firstSequence === null) return { match, balls: [] };

  const { firstSequence, lastSequence } = match;
  const balls = countedBalls(match, known?.balls ?? []);
  const since = balls.at(-1)?.sequence ?? firstSequence - 1;
  if (since < lastSequence) {
    const history = await apiClient.get<unknown>(matchBallsPath(matchId), {
      signal,
      params: { since },
    });
    balls.push(...countedBalls(match, ballHistorySchema.parse(history.data).balls));
  }
  return { match, balls };
}

export async function simulateMatch(
  matchId: string,
  action: SimulateRequest['action'],
  token: string,
): Promise<SimulateResponse> {
  const response = await apiClient.post<unknown>(
    matchSimulatePath(matchId),
    { action },
    { headers: { Authorization: `Bearer ${token}` } },
  );
  return simulateResponseSchema.parse(response.data);
}
