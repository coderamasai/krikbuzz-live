import {
  chatMessageSchema,
  IDEMPOTENCY_KEY_HEADER,
  matchChatPath,
  type ChatMessage,
} from '@krikbuzz/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import type { Fan } from './fans.js';
import type { TestApp } from './test-app.js';

/** A second match, for tests that need two. */
export const OTHER_MATCH = 'chat-other';

export async function addOtherMatch(app: TestApp): Promise<void> {
  await app.get(DataSource).query(
    `INSERT INTO matches (id, format, overs_per_innings, competition, venue, home_team_id, away_team_id)
     SELECT $1, format, overs_per_innings, competition, venue, home_team_id, away_team_id
     FROM matches WHERE id = 'demo' ON CONFLICT DO NOTHING`,
    [OTHER_MATCH],
  );
}

export const removeOtherMatch = (app: TestApp) =>
  app.get(DataSource).query(`DELETE FROM matches WHERE id = $1`, [OTHER_MATCH]);

interface SendOptions {
  matchId?: string;
  idempotencyKey?: string;
}

/** Sends a chat message, whether it is valid or not. */
export function sendChat(
  app: TestApp,
  token: string | null,
  body: unknown,
  { matchId = 'demo', idempotencyKey }: SendOptions = {},
) {
  const call = request(app.getHttpServer()).post(`/api/${matchChatPath(matchId)}`);
  if (token !== null) call.set('Authorization', `Bearer ${token}`);
  if (idempotencyKey !== undefined) call.set(IDEMPOTENCY_KEY_HEADER, idempotencyKey);
  return call.send(body as object);
}

/** Sends a message that has to be posted. */
export async function chat(
  app: TestApp,
  fan: Pick<Fan, 'token'>,
  text: string,
  matchId = 'demo',
): Promise<ChatMessage> {
  const response = await sendChat(app, fan.token, { text }, { matchId });
  if (response.status !== 201)
    throw new Error(`${response.status} ${JSON.stringify(response.body)}`);
  return chatMessageSchema.parse(response.body);
}

export const readChat = (app: TestApp, query = '', matchId = 'demo') =>
  request(app.getHttpServer()).get(`/api/${matchChatPath(matchId)}${query}`);

/** Starts every user's rate limit afresh, as if ten seconds had passed. */
export const forgetAttempts = (app: TestApp) =>
  app.get(DataSource).query('DELETE FROM chat_rate_limits');

/**
 * Stores approved messages in one go, as if they had been posted long ago: without the
 * moderator and without the rate limit. Numbers them like the service does.
 */
export async function seedMessages(
  app: TestApp,
  userId: string,
  count: number,
  matchId = 'demo',
): Promise<void> {
  await app.get(DataSource).query(
    `WITH counter AS (
       INSERT INTO chat_counters AS counters (match_id, last_sequence) VALUES ($1, $3)
       ON CONFLICT (match_id) DO UPDATE SET last_sequence = counters.last_sequence + $3
       RETURNING last_sequence
     )
     INSERT INTO chat_messages (match_id, user_id, sequence, message_text, moderation_status)
     SELECT $1, $2, last_sequence - $3 + n, 'Earlier message ' || n, 'approved'
     FROM counter, generate_series(1, $3) AS n`,
    [matchId, userId, count],
  );
}
