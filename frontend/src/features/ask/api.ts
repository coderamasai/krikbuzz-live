import { askResponseSchema, matchAskPath } from '@krikbuzz/shared';
import { apiClient } from '../../api/client';

/** Longer than the server takes at most: it gives up on the model well before. */
const ASK_TIMEOUT_MS = 25_000;

/** Puts a question to the match as the logged-in user. @returns the answer */
export async function askTheMatch(
  matchId: string,
  question: string,
  token: string,
): Promise<string> {
  const response = await apiClient.post<unknown>(
    matchAskPath(matchId),
    { question },
    { headers: { Authorization: `Bearer ${token}` }, timeout: ASK_TIMEOUT_MS },
  );
  return askResponseSchema.parse(response.data).answer;
}
