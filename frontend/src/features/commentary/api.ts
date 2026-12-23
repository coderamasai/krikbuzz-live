import { commentaryPageSchema, matchCommentaryPath, type CommentaryPage } from '@krikbuzz/shared';
import { apiClient } from '../../api/client';

/** The AI commentary of the balls after `since`, in ball order, one page of it. */
export async function fetchAiCommentary(
  matchId: string,
  since: number,
  signal?: AbortSignal,
): Promise<CommentaryPage> {
  const response = await apiClient.get<unknown>(matchCommentaryPath(matchId), {
    params: { since },
    signal,
  });
  return commentaryPageSchema.parse(response.data);
}
