import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createTestApp, type TestApp } from './test-app.js';
import { getTestDatabaseUrl } from './test-database.js';

describe('application with PostgreSQL', () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('connects to the configured database', async () => {
    const rows = await app.get(DataSource).query<unknown[]>('SELECT current_database() AS name');

    expect(rows).toEqual([{ name: new URL(getTestDatabaseUrl()).pathname.slice(1) }]);
  });

  it('serves GET /api/health without a token', async () => {
    const response = await request(app.getHttpServer()).get('/api/health');

    expect(response.status).toBe(200);
    expect(response.text).toBe('{"status":"ok"}');
  });
});
