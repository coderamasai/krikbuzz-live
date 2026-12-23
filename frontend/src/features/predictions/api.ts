import {
  leaderboardPath,
  leaderboardSchema,
  matchPredictionsPath,
  ownPredictionsPath,
  ownPredictionsSchema,
  predictionSchema,
  type Leaderboard,
  type OwnPredictions,
  type Prediction,
  type PredictionRequest,
} from '@krikbuzz/shared';
import { apiClient } from '../../api/client';

const authorization = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });

export async function submitPrediction(
  matchId: string,
  request: PredictionRequest,
  token: string,
): Promise<Prediction> {
  const response = await apiClient.post<unknown>(
    matchPredictionsPath(matchId),
    request,
    authorization(token),
  );
  return predictionSchema.parse(response.data);
}

export async function fetchOwnPredictions(
  matchId: string,
  token: string,
  signal: AbortSignal,
): Promise<OwnPredictions> {
  const response = await apiClient.get<unknown>(ownPredictionsPath(matchId), {
    signal,
    ...authorization(token),
  });
  return ownPredictionsSchema.parse(response.data);
}

export async function fetchLeaderboard(
  matchId: string,
  limit: number,
  signal: AbortSignal,
): Promise<Leaderboard> {
  const response = await apiClient.get<unknown>(leaderboardPath(matchId), {
    signal,
    params: { limit },
  });
  return leaderboardSchema.parse(response.data);
}
