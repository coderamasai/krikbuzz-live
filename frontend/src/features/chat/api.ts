import {
  chatMessageSchema,
  chatPageSchema,
  IDEMPOTENCY_KEY_HEADER,
  matchChatPath,
  type ChatMessage,
  type ChatPage,
} from '@krikbuzz/shared';
import { apiClient } from '../../api/client';

/** One page of the chat. Without `before` or `after`, the newest messages. */
export async function fetchChat(
  matchId: string,
  params: { limit?: number; before?: number; after?: number },
  signal?: AbortSignal,
): Promise<ChatPage> {
  const response = await apiClient.get<unknown>(matchChatPath(matchId), { params, signal });
  return chatPageSchema.parse(response.data);
}

/**
 * Posts a message as the logged-in fan. A message sent again with the same key is stored once,
 * so a retry after a lost answer cannot post it twice.
 */
export async function postChatMessage(
  matchId: string,
  text: string,
  idempotencyKey: string,
  token: string,
): Promise<ChatMessage> {
  const response = await apiClient.post<unknown>(
    matchChatPath(matchId),
    { text },
    { headers: { Authorization: `Bearer ${token}`, [IDEMPOTENCY_KEY_HEADER]: idempotencyKey } },
  );
  return chatMessageSchema.parse(response.data);
}

/**
 * A new key for a message. Made from random bytes, because `crypto.randomUUID` exists only on
 * secure pages, and a phone on the local network opens the app over plain HTTP.
 */
export function newIdempotencyKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
