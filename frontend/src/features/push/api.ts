import {
  API_ROUTES,
  matchPushSubscriptionsPath,
  pushKeyResponseSchema,
  pushSubscriptionRequestSchema,
} from '@krikbuzz/shared';
import { apiClient } from '../../api/client';

const authorization = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });

/** The public VAPID key that this browser subscribes with. The API answers 503 without one. */
export async function fetchPushKey(token: string): Promise<string> {
  const response = await apiClient.get<unknown>(API_ROUTES.pushKey, authorization(token));
  return pushKeyResponseSchema.parse(response.data).publicKey;
}

/** The browser's push service is one that the API does not send to. */
export class UnsupportedPushServiceError extends Error {}

/** Signs this browser up for the wickets of a match, for the signed-in fan. */
export async function savePushSubscription(
  matchId: string,
  subscription: PushSubscriptionJSON,
  token: string,
): Promise<void> {
  const body = pushSubscriptionRequestSchema.safeParse(subscription);
  if (!body.success) throw new UnsupportedPushServiceError();
  await apiClient.post(matchPushSubscriptionsPath(matchId), body.data, authorization(token));
}

/** Takes this browser off the wickets of a match. */
export async function deletePushSubscription(
  matchId: string,
  endpoint: string,
  token: string,
): Promise<void> {
  await apiClient.delete(matchPushSubscriptionsPath(matchId), {
    ...authorization(token),
    data: { endpoint },
  });
}
