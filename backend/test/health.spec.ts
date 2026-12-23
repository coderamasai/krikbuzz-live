import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from '../src/configure-app.js';
import { HealthModule } from '../src/health/health.module.js';

const ALLOWED_ORIGIN = 'https://app.example';

describe('GET /api/health', () => {
  let app: NestExpressApplication<Server>;

  beforeAll(async () => {
    const testingModule = await Test.createTestingModule({ imports: [HealthModule] }).compile();
    app = testingModule.createNestApplication();
    configureApp(app, { CORS_ORIGINS: [ALLOWED_ORIGIN], TRUST_PROXY_HOPS: 0 });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns exactly { "status": "ok" }', async () => {
    const response = await request(app.getHttpServer()).get('/api/health');

    expect(response.status).toBe(200);
    expect(response.type).toBe('application/json');
    expect(response.text).toBe('{"status":"ok"}');
  });

  it('is never cached', async () => {
    const response = await request(app.getHttpServer()).get('/api/health');

    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('is served only under the /api prefix', async () => {
    await request(app.getHttpServer()).get('/health').expect(404);
  });

  it('allows configured origins and no others', async () => {
    const allowed = await request(app.getHttpServer())
      .get('/api/health')
      .set('Origin', ALLOWED_ORIGIN);
    const denied = await request(app.getHttpServer())
      .get('/api/health')
      .set('Origin', 'https://evil.example');

    expect(allowed.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('lets pages of allowed origins read Retry-After and send an Idempotency-Key', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/health')
      .set('Origin', ALLOWED_ORIGIN);
    const preflight = await request(app.getHttpServer())
      .options('/api/health')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'authorization,content-type,idempotency-key');

    expect(response.headers['access-control-expose-headers']).toBe('Retry-After');
    expect(preflight.status).toBe(204);
    expect(preflight.headers['access-control-allow-headers']).toContain('idempotency-key');
  });

  it('sends security headers', async () => {
    const response = await request(app.getHttpServer()).get('/api/health');

    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-powered-by']).toBeUndefined();
  });
});
