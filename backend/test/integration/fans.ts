import { randomUUID } from 'node:crypto';
import {
  leaderboardPath,
  matchPredictionsPath,
  ownPredictionsPath,
  predictionSchema,
  type Prediction,
  type RunsBucket,
} from '@krikbuzz/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AccessTokensService } from '../../src/auth/access-tokens.service.js';
import type { TestApp } from './test-app.js';

export interface Fan {
  id: string;
  name: string;
  token: string;
}

/** Adds users without the cost of hashing passwords, and logs them in. */
export async function createFans(app: TestApp, ...names: string[]): Promise<Fan[]> {
  const rows = await app.get(DataSource).query<{ id: string; name: string }[]>(
    `INSERT INTO users (name, email, password_hash)
     SELECT name, $2 || '-' || place || '@example.com', '$argon2id$test'
     FROM unnest($1::text[]) WITH ORDINALITY AS given (name, place) RETURNING id, name`,
    [names, randomUUID()],
  );
  const tokens = app.get(AccessTokensService);
  return Promise.all(rows.map(async (row) => ({ ...row, token: await tokens.issue(row.id) })));
}

/** Sends a prediction, whether it is valid or not. */
export const send = (app: TestApp, fan: Pick<Fan, 'token'>, body: object, matchId = 'demo') =>
  request(app.getHttpServer())
    .post(`/api/${matchPredictionsPath(matchId)}`)
    .set('Authorization', `Bearer ${fan.token}`)
    .send(body);

/** Sends a prediction that has to be accepted. */
export async function predict(
  app: TestApp,
  fan: Fan,
  over: number,
  bucket: RunsBucket = '0-5',
  innings = 1,
): Promise<Prediction> {
  const response = await send(app, fan, { innings, over, bucket });
  if (response.status !== 201) throw new Error(JSON.stringify(response.body));
  return predictionSchema.parse(response.body);
}

export const getOwn = (app: TestApp, fan: Pick<Fan, 'token'>, query = '', matchId = 'demo') =>
  request(app.getHttpServer())
    .get(`/api/${ownPredictionsPath(matchId)}${query}`)
    .set('Authorization', `Bearer ${fan.token}`);

export const getLeaderboard = (app: TestApp, query = '', matchId = 'demo') =>
  request(app.getHttpServer()).get(`/api/${leaderboardPath(matchId)}${query}`);
