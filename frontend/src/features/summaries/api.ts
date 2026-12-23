import {
  inningsAiSummarySchema,
  inningsSummaryPath,
  type InningsAiSummary,
} from '@krikbuzz/shared';
import { apiClient } from '../../api/client';

/** Where the AI summary of an innings stands, and its highlights once they are ready. */
export async function fetchInningsSummary(
  matchId: string,
  inningsId: string,
  signal?: AbortSignal,
): Promise<InningsAiSummary> {
  const response = await apiClient.get<unknown>(inningsSummaryPath(matchId, inningsId), { signal });
  return inningsAiSummarySchema.parse(response.data);
}
