import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import type { LoggerService } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { adminUserListSchema, authResponseSchema, type AuthResponse } from '@krikbuzz/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { FAILED_LOGIN_LIMIT } from '../../src/auth/auth-rate-limiter.service.js';
import { setUserRole } from '../../src/users/set-user-role.js';
import { createTestApp, type TestApp } from './test-app.js';

const PASSWORD = 'correct horse battery';

describe('authentication and authorization', () => {
  let app: TestApp;
  let dataSource: DataSource;
  const logs: string[] = [];

  /** Each call acts as a new client address, so rate limits do not leak between tests. */
  let clientCount = 0;
  const newClient = () => `198.51.100.${(clientCount += 1)}`;

  const post = (path: string, body: string | object, ip = newClient()) =>
    request(app.getHttpServer())
      .post(path)
      .set('Content-Type', 'application/json')
      .set('X-Forwarded-For', ip)
      .send(body);
  const get = (path: string, token?: string) => {
    const pending = request(app.getHttpServer()).get(path);
    return token === undefined ? pending : pending.set('Authorization', `Bearer ${token}`);
  };

  let userCount = 0;
  const signUp = async (): Promise<AuthResponse> => {
    userCount += 1;
    const response = await post('/api/auth/signup', {
      email: `user${userCount}@example.com`,
      password: PASSWORD,
      name: `User ${userCount}`,
    });
    expect(response.status).toBe(201);
    return authResponseSchema.parse(response.body);
  };
  const signUpAdmin = async (): Promise<AuthResponse> => {
    const session = await signUp();
    expect(await setUserRole(dataSource, session.user.email, 'admin')).toBe(true);
    return session;
  };

  beforeAll(async () => {
    const record = (...parts: unknown[]) => {
      logs.push(parts.map((part) => (part instanceof Error ? part.stack : String(part))).join(' '));
    };
    const logger: LoggerService = { log: record, warn: record, error: record, fatal: record };
    app = await createTestApp({ logger });
    dataSource = app.get(DataSource);
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('POST /api/auth/signup', () => {
    it('creates a fan and returns a token and the user', async () => {
      const response = await post('/api/auth/signup', {
        email: 'Asha@Example.com',
        password: PASSWORD,
        name: ' Asha Rao ',
      });

      expect(response.status).toBe(201);
      const body = response.body as AuthResponse;
      expect(Object.keys(body).sort()).toEqual(['token', 'user']);
      expect(body.user).toEqual({
        id: expect.any(String),
        name: 'Asha Rao',
        email: 'asha@example.com',
        role: 'fan',
        createdAt: expect.any(String),
      });
      expect((await get('/api/auth/me', body.token)).body).toEqual(body.user);
    });

    it('stores an Argon2id hash and not the password', async () => {
      const { user } = await signUp();
      const [row] = await dataSource.query<Record<string, string>[]>(
        'SELECT * FROM users WHERE id = $1',
        [user.id],
      );

      expect(row!['password_hash']).toMatch(/^\$argon2id\$/);
      expect(JSON.stringify(row)).not.toContain(PASSWORD);
    });

    it('rejects an email that is already registered, whatever its casing', async () => {
      const { user } = await signUp();
      const response = await post('/api/auth/signup', {
        email: user.email.toUpperCase(),
        password: PASSWORD,
        name: 'Copy',
      });

      expect(response.status).toBe(409);
      expect(response.body).toEqual({
        statusCode: 409,
        error: 'Conflict',
        message: 'An account with this email already exists',
      });
    });

    it('creates one account when the same email signs up simultaneously', async () => {
      const body = { email: 'race@example.com', password: PASSWORD, name: 'Race' };
      const responses = await Promise.all([1, 2, 3, 4].map(() => post('/api/auth/signup', body)));

      expect(responses.map(({ status }) => status).sort()).toEqual([201, 409, 409, 409]);
    });

    it.each([{ role: 'admin' }, { role: 'fan' }, { status: 'active' }, { isAdmin: true }])(
      'refuses the extra field %j and creates nothing',
      async (extra) => {
        const email = 'mallory@example.com';
        const response = await post('/api/auth/signup', {
          email,
          password: PASSWORD,
          name: 'Mallory',
          ...extra,
        });

        expect(response.status).toBe(400);
        expect(await dataSource.query('SELECT 1 FROM users WHERE email = $1', [email])).toEqual([]);
      },
    );

    it('explains invalid input by field without repeating the values', async () => {
      const response = await post('/api/auth/signup', { email: 'nope', password: 'hunter2' });

      expect(response.status).toBe(400);
      const { message } = response.body as { message: string[] };
      expect(message.map((line) => line.split(':')[0])).toEqual(['email', 'password', 'name']);
      expect(response.text).not.toContain('hunter2');
    });

    it.each([
      ['malformed JSON', '{"email":'],
      ['an array', '[]'],
      ['an empty body', ''],
    ])('rejects %s', async (_case, body) => {
      expect((await post('/api/auth/signup', body)).status).toBe(400);
    });
  });

  describe('POST /api/auth/login', () => {
    it('returns a working token and the user', async () => {
      const { user } = await signUp();
      const response = await post('/api/auth/login', { email: user.email, password: PASSWORD });

      expect(response.status).toBe(200);
      const body = response.body as AuthResponse;
      expect(Object.keys(body).sort()).toEqual(['token', 'user']);
      expect(body.user).toEqual(user);
      expect((await get('/api/auth/me', body.token)).status).toBe(200);
    });

    it('answers a wrong password and an unknown email identically', async () => {
      const { user } = await signUp();
      const wrongPassword = await post('/api/auth/login', { email: user.email, password: 'wrong' });
      const unknownEmail = await post('/api/auth/login', {
        email: 'nobody@example.com',
        password: 'wrong',
      });

      expect(wrongPassword.status).toBe(401);
      expect(wrongPassword.body).toEqual({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Invalid email or password',
      });
      expect(unknownEmail.status).toBe(401);
      expect(unknownEmail.body).toEqual(wrongPassword.body);
    });

    it('tells the owner of a disabled account, but nobody else', async () => {
      const { user } = await signUp();
      await dataSource.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [user.id]);

      const owner = await post('/api/auth/login', { email: user.email, password: PASSWORD });
      const stranger = await post('/api/auth/login', { email: user.email, password: 'wrong' });

      expect(owner.status).toBe(403);
      expect(stranger.status).toBe(401);
    });
  });

  describe('login rate limiting', () => {
    it('blocks a client after repeated failures, even with the right password', async () => {
      const { user } = await signUp();
      const attacker = newClient();
      const attempt = (password: string, ip = attacker) =>
        post('/api/auth/login', { email: user.email, password }, ip);

      for (let failure = 0; failure < FAILED_LOGIN_LIMIT; failure += 1) {
        expect((await attempt('wrong')).status).toBe(401);
      }
      const blocked = await attempt(PASSWORD);

      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
      // The account's real owner, on another connection, is not locked out.
      expect((await attempt(PASSWORD, newClient())).status).toBe(200);
    });

    it('does not let parallel guesses slip past the limit', async () => {
      const { user } = await signUp();
      const ip = newClient();
      const responses = await Promise.all(
        Array.from({ length: FAILED_LOGIN_LIMIT * 3 }, () =>
          post('/api/auth/login', { email: user.email, password: 'wrong' }, ip),
        ),
      );

      expect(responses.filter(({ status }) => status === 401)).toHaveLength(FAILED_LOGIN_LIMIT);
    });

    it('never blocks someone who logs in successfully', async () => {
      const { user } = await signUp();
      const ip = newClient();
      for (let login = 0; login < FAILED_LOGIN_LIMIT * 2; login += 1) {
        const response = await post(
          '/api/auth/login',
          { email: user.email, password: PASSWORD },
          ip,
        );
        expect(response.status).toBe(200);
      }
    });
  });

  describe('access tokens', () => {
    const base64url = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

    it('requires a token', async () => {
      const response = await get('/api/auth/me');

      expect(response.status).toBe(401);
      expect(response.body).toMatchObject({ message: 'Authentication required' });
    });

    it('rejects invalid tokens', async () => {
      const { token, user } = await signUp();
      const [header, payload, signature] = token.split('.') as [string, string, string];
      const now = Math.floor(Date.now() / 1000);
      const claims = { sub: user.id, iss: 'krikbuzz-live', iat: now, exp: now + 3600 };
      const wrongKey = createHmac('sha256', 'attacker-key').update(`${header}.${payload}`);
      const invalid = {
        garbage: 'not-a-token',
        'changed payload': `${header}.${base64url({ ...claims, sub: crypto.randomUUID() })}.${signature}`,
        'wrong key': `${header}.${payload}.${wrongKey.digest('base64url')}`,
        unsigned: `${base64url({ alg: 'none', typ: 'JWT' })}.${base64url(claims)}.`,
        'other issuer': await app.get(JwtService).signAsync({ sub: user.id }, { issuer: 'other' }),
        'no such user': await app.get(JwtService).signAsync({ sub: crypto.randomUUID() }),
      };

      for (const [name, value] of Object.entries(invalid)) {
        const response = await get('/api/auth/me', value);
        expect([name, response.status]).toEqual([name, 401]);
      }
    });

    it('rejects an expired token', async () => {
      const { user } = await signUp();
      const expired = await app.get(JwtService).signAsync({ sub: user.id }, { expiresIn: -1 });
      const response = await get('/api/auth/me', expired);

      expect(response.status).toBe(401);
      expect(response.body).toMatchObject({ message: 'Invalid or expired token' });
    });

    it('expires after the configured time and carries no role', async () => {
      const { token, user } = await signUp();
      const claims = app.get(JwtService).decode<Record<string, unknown>>(token);

      expect(claims).toEqual({
        sub: user.id,
        iss: 'krikbuzz-live',
        iat: expect.any(Number),
        exp: (claims['iat'] as number) + 28_800,
      });
    });

    it('stops working as soon as the account is disabled', async () => {
      const { token, user } = await signUp();
      await dataSource.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [user.id]);

      expect((await get('/api/auth/me', token)).status).toBe(401);
    });
  });

  describe('GET /api/admin/users', () => {
    it('refuses anonymous callers and fans', async () => {
      const { token } = await signUp();

      expect((await get('/api/admin/users')).status).toBe(401);
      const asFan = await get('/api/admin/users', token);
      expect(asFan.status).toBe(403);
      expect(asFan.body).not.toHaveProperty('users');
    });

    it('ignores a role that the client claims for itself', async () => {
      const { user } = await signUp();
      const claimsAdmin = await app.get(JwtService).signAsync({ sub: user.id, role: 'admin' });

      const response = await get('/api/admin/users?role=admin', claimsAdmin).set(
        'X-User-Role',
        'admin',
      );
      expect(response.status).toBe(403);
    });

    it('lists users for an admin, without password hashes', async () => {
      const { token, user } = await signUpAdmin();
      const response = await get('/api/admin/users?limit=2', token);

      expect(response.status).toBe(200);
      const { users, total } = adminUserListSchema.parse(response.body);
      expect(users).toHaveLength(2);
      expect(users[0]).toMatchObject({ id: user.id, role: 'admin', status: 'active' });
      expect(total).toBeGreaterThan(2);
      expect(response.text).not.toMatch(/argon2|password/i);
    });

    it('rejects invalid paging', async () => {
      const { token } = await signUpAdmin();

      for (const query of ['limit=0', 'limit=101', 'offset=-1', 'limit=abc', 'sort=email']) {
        const response = await get(`/api/admin/users?${query}`, token);
        expect([query, response.status]).toEqual([query, 400]);
      }
    });

    it('withdraws access as soon as an admin is demoted', async () => {
      const { token, user } = await signUpAdmin();
      expect((await get('/api/admin/users', token)).status).toBe(200);

      await setUserRole(dataSource, user.email, 'fan');
      expect((await get('/api/admin/users', token)).status).toBe(403);
    });
  });

  describe('logs and unexpected errors', () => {
    it('hides database failures from clients and keeps personal data out of the logs', async () => {
      // An unforeseen constraint makes PostgreSQL report the whole rejected row.
      await dataSource.query('ALTER TABLE users ADD CONSTRAINT outage CHECK (false) NOT VALID');
      try {
        logs.length = 0;
        const response = await post('/api/auth/signup', {
          email: 'unlucky@example.com',
          password: PASSWORD,
          name: 'Unlucky',
        });

        expect(response.status).toBe(500);
        expect(response.body).toEqual({ statusCode: 500, message: 'Internal Server Error' });
        const output = logs.join('\n');
        expect(output).toContain('constraint outage');
        expect(output).not.toMatch(/unlucky|argon2id\$/i);
        expect(output).not.toContain(PASSWORD);
      } finally {
        await dataSource.query('ALTER TABLE users DROP CONSTRAINT outage');
      }
    });
  });
});
