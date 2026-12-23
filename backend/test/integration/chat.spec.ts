import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import {
  CHAT_MESSAGE_MAX_LENGTH,
  CHAT_RATE_LIMIT,
  chatMessageSchema,
  chatPageSchema,
  type ChatMessage,
} from '@krikbuzz/shared';
import { DataSource } from 'typeorm';
import { AccessTokensService } from '../../src/auth/access-tokens.service.js';
import { GroqModerator } from '../../src/moderation/groq-moderator.js';
import { UnconfiguredModerator } from '../../src/moderation/content-moderator.js';
import {
  addOtherMatch,
  chat,
  forgetAttempts,
  OTHER_MATCH,
  readChat,
  removeOtherMatch,
  sendChat,
} from './chat-client.js';
import { BLOCKED_WORD, FakeModerator } from './fake-moderator.js';
import { createFans, type Fan } from './fans.js';
import { createTestApp, type TestApp } from './test-app.js';

const REJECTED = {
  statusCode: 422,
  code: 'MESSAGE_REJECTED',
  message: 'This message cannot be sent.',
};

describe('fan chat over HTTP', () => {
  let app: TestApp;
  let dataSource: DataSource;
  let moderator: FakeModerator;
  let decideByDefault: FakeModerator['decide'];
  const logs: string[] = [];
  /** Nest has one logger for the whole process, so every application of this test uses it. */
  const recorder = {
    log: (...parts: unknown[]) => void logs.push(parts.map(String).join(' ')),
    warn: (...parts: unknown[]) => void logs.push(parts.map(String).join(' ')),
    error: (...parts: unknown[]) => void logs.push(parts.map(String).join(' ')),
  };
  let asha: Fan;
  let ben: Fan;
  let admin: Fan;

  const storedMessages = () =>
    dataSource.query<
      { message_text: string; moderation_status: string; sequence: number | null }[]
    >(`SELECT message_text, moderation_status, sequence FROM chat_messages ORDER BY created_at`);

  beforeAll(async () => {
    moderator = new FakeModerator();
    decideByDefault = moderator.decide;
    app = await createTestApp({ moderator, logger: recorder });
    dataSource = app.get(DataSource);
    await addOtherMatch(app);
  });

  beforeEach(async () => {
    await dataSource.query('TRUNCATE chat_messages, chat_counters, chat_rate_limits');
    await dataSource.query('DELETE FROM users');
    [asha, ben, admin] = (await createFans(app, 'Asha', 'Ben', 'Admin')) as [Fan, Fan, Fan];
    await dataSource.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [admin.id]);
    moderator.decide = decideByDefault;
    moderator.asked.length = 0;
    logs.length = 0;
  });

  afterAll(async () => {
    if (app) await removeOtherMatch(app);
    await app?.close();
  });

  describe('POST /api/matches/:id/chat', () => {
    it('posts a fan message with the sender, a number and the time of the server', async () => {
      const startedAt = Date.now();
      const response = await sendChat(app, asha.token, { text: 'What a fantastic shot!' });

      expect(response.status).toBe(201);
      const message = chatMessageSchema.parse(response.body);
      expect(message).toMatchObject({
        sequence: 1,
        matchId: 'demo',
        user: { id: asha.id, name: 'Asha' },
        text: 'What a fantastic shot!',
      });
      expect(Date.parse(message.createdAt)).toBeGreaterThanOrEqual(startedAt - 1_000);
      expect(Date.parse(message.createdAt)).toBeLessThanOrEqual(Date.now() + 1_000);
      expect(moderator.asked).toEqual(['What a fantastic shot!']);
      expect(response.headers['cache-control']).toBe('no-store');
    });

    it('numbers the messages of each match from 1, separately', async () => {
      await chat(app, asha, 'One');
      await chat(app, ben, 'Two');
      const other = await chat(app, asha, 'Elsewhere', OTHER_MATCH);

      expect(other.sequence).toBe(1);
      expect((await chat(app, ben, 'Three')).sequence).toBe(3);
    });

    it('refuses visitors who are not logged in, and tokens that are not valid', async () => {
      expect((await sendChat(app, null, { text: 'Hello' })).status).toBe(401);
      expect((await sendChat(app, 'not-a-token', { text: 'Hello' })).status).toBe(401);
      expect(await storedMessages()).toEqual([]);
      expect(moderator.asked).toEqual([]);
    });

    it('checks the account on every message, so a disabled account cannot send', async () => {
      await chat(app, asha, 'Before');
      await dataSource.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [asha.id]);

      expect((await sendChat(app, asha.token, { text: 'After' })).status).toBe(401);
      expect((await storedMessages()).map(({ message_text }) => message_text)).toEqual(['Before']);
    });

    it('refuses administrators, who take no part in the chat', async () => {
      const response = await sendChat(app, admin.token, { text: 'Hello from the admin' });

      expect(response.status).toBe(403);
      expect(await storedMessages()).toEqual([]);
      expect(moderator.asked).toEqual([]);
    });

    it.each([
      ['an empty message', ''],
      ['a message of spaces', '    '],
      ['a message of line breaks and tabs', '\n\t \r\n'],
      ['a message of invisible characters', '\u200b\u200b'],
      ['an oversized message', 'a'.repeat(CHAT_MESSAGE_MAX_LENGTH + 1)],
      ['a control character', 'Six\u0000!'],
    ])('refuses %s with 400, before the moderator or the rate limit', async (_name, text) => {
      const response = await sendChat(app, asha.token, { text });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ statusCode: 400 });
      expect(moderator.asked).toEqual([]);
      expect(await dataSource.query('SELECT * FROM chat_rate_limits')).toEqual([]);
    });

    it('accepts the longest message', async () => {
      const text = 'a'.repeat(CHAT_MESSAGE_MAX_LENGTH);
      expect((await chat(app, asha, text)).text).toBe(text);
    });

    it.each([
      ['a sender', { text: 'Hi', userId: randomUUID() }],
      ['a time', { text: 'Hi', createdAt: '2020-01-01T00:00:00.000Z' }],
      ['a number', { text: 'Hi', sequence: 1 }],
      ['no text at all', {}],
      ['text that is not a string', { text: 42 }],
    ])('refuses a body with %s', async (_name, body) => {
      expect((await sendChat(app, asha.token, body)).status).toBe(400);
      expect(await storedMessages()).toEqual([]);
    });

    it('refuses an invalid match ID with 400, and an unknown match with 404', async () => {
      expect(
        (await sendChat(app, asha.token, { text: 'Hi' }, { matchId: 'Not_Valid' })).status,
      ).toBe(400);
      expect((await sendChat(app, asha.token, { text: 'Hi' }, { matchId: 'nope' })).status).toBe(
        404,
      );
      expect(moderator.asked).toEqual([]);
    });

    it('refuses a body that is too large with 413', async () => {
      const response = await sendChat(app, asha.token, { text: 'x'.repeat(20_000) });

      expect(response.status).toBe(413);
      expect(moderator.asked).toEqual([]);
    });

    it('keeps markup as text: it is stored and returned exactly, never as HTML', async () => {
      const text = '<img src=x onerror="alert(1)"> <script>alert(2)</script>';
      const response = await sendChat(app, asha.token, { text });

      expect(response.status).toBe(201);
      expect(response.headers['content-type']).toMatch(/^application\/json/);
      expect((response.body as ChatMessage).text).toBe(text);
      expect((await readChat(app)).body).toMatchObject({ messages: [{ text }] });
    });

    it('tells nothing about the sender but the ID and the name', async () => {
      await chat(app, asha, 'Hello');
      const body: unknown = (await readChat(app)).body;

      expect(Object.keys((body as { messages: ChatMessage[] }).messages[0]!.user)).toEqual([
        'id',
        'name',
      ]);
      expect(JSON.stringify(body)).not.toContain('@example.com');
    });
  });

  describe('GET /api/matches/:id/chat', () => {
    /** Messages "1" to "n", from two fans so that the rate limit is not reached. */
    const postNumbered = async (count: number) => {
      for (let number = 1; number <= count; number += 1) {
        if (number % 8 === 0) await forgetAttempts(app);
        await chat(app, number % 2 ? asha : ben, String(number));
      }
    };
    const texts = (body: unknown) =>
      chatPageSchema.parse(body).messages.map(({ text }) => Number(text));

    it('is open to visitors, and empty before the first message', async () => {
      const response = await readChat(app);

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        matchId: 'demo',
        messages: [],
        hasEarlier: false,
        hasLater: false,
        lastSequence: 0,
      });
    });

    it('gives the latest messages, oldest first, and pages back with before', async () => {
      await postNumbered(7);

      const latest = await readChat(app, '?limit=3');
      expect(texts(latest.body)).toEqual([5, 6, 7]);
      expect(latest.body).toMatchObject({ hasEarlier: true, hasLater: false, lastSequence: 7 });

      const earlier = await readChat(app, '?limit=3&before=5');
      expect(texts(earlier.body)).toEqual([2, 3, 4]);
      expect(earlier.body).toMatchObject({ hasEarlier: true, hasLater: true });

      const first = await readChat(app, '?limit=3&before=2');
      expect(texts(first.body)).toEqual([1]);
      expect(first.body).toMatchObject({ hasEarlier: false, hasLater: true });
    });

    it('catches up from a known message with after', async () => {
      await postNumbered(6);

      const page = await readChat(app, '?after=2&limit=3');
      expect(texts(page.body)).toEqual([3, 4, 5]);
      expect(page.body).toMatchObject({ hasEarlier: true, hasLater: true });

      const rest = await readChat(app, '?after=5');
      expect(texts(rest.body)).toEqual([6]);
      expect(rest.body).toMatchObject({ hasLater: false });
      expect(texts((await readChat(app, '?after=6')).body)).toEqual([]);
    });

    it('keeps the chats of matches apart', async () => {
      await chat(app, asha, 'Here');
      await chat(app, ben, 'There', OTHER_MATCH);

      expect(
        chatPageSchema.parse((await readChat(app)).body).messages.map(({ text }) => text),
      ).toEqual(['Here']);
    });

    it.each(['?before=1&after=1', '?limit=0', '?limit=101', '?after=-1', '?offset=2', '?before=x'])(
      'refuses the query %s',
      async (query) => {
        expect((await readChat(app, query)).status).toBe(400);
      },
    );

    it('refuses an invalid match ID with 400, and an unknown match with 404', async () => {
      expect((await readChat(app, '', 'Not_Valid')).status).toBe(400);
      expect((await readChat(app, '', 'nope')).status).toBe(404);
    });
  });

  describe('repeated requests', () => {
    it('posts a message once, however often the same request is sent', async () => {
      const key = randomUUID();
      const first = await sendChat(app, asha.token, { text: 'Once' }, { idempotencyKey: key });
      const again = await sendChat(app, asha.token, { text: 'Once' }, { idempotencyKey: key });

      expect(first.status).toBe(201);
      expect(again.status).toBe(201);
      expect(again.body).toEqual(first.body);
      expect(await storedMessages()).toHaveLength(1);
      expect(moderator.asked).toEqual(['Once']);
    });

    it('posts a message once when the same request arrives twice at the same moment', async () => {
      const key = randomUUID();
      const responses = await Promise.all(
        [1, 2, 3].map(() => sendChat(app, asha.token, { text: 'Twice' }, { idempotencyKey: key })),
      );

      expect(responses.map(({ status }) => status)).toEqual([201, 201, 201]);
      expect(new Set(responses.map(({ body }) => (body as ChatMessage).id)).size).toBe(1);
      expect(await storedMessages()).toHaveLength(1);
    });

    it('does not count a repeated request against the rate limit', async () => {
      const key = randomUUID();
      for (let attempt = 0; attempt < CHAT_RATE_LIMIT.messages + 2; attempt += 1) {
        const response = await sendChat(app, asha.token, { text: 'Same' }, { idempotencyKey: key });
        expect(response.status).toBe(201);
      }
    });

    it('gives a repeated blocked message the same answer, without asking again', async () => {
      const key = randomUUID();
      const text = `You ${BLOCKED_WORD}`;
      const first = await sendChat(app, asha.token, { text }, { idempotencyKey: key });
      const again = await sendChat(app, asha.token, { text }, { idempotencyKey: key });

      expect([first.status, again.status]).toEqual([422, 422]);
      expect(again.body).toEqual(REJECTED);
      expect(moderator.asked).toEqual([text]);
    });

    it('refuses a key that was used for another message', async () => {
      const key = randomUUID();
      await sendChat(app, asha.token, { text: 'First' }, { idempotencyKey: key });
      const response = await sendChat(app, asha.token, { text: 'Second' }, { idempotencyKey: key });

      expect(response.status).toBe(409);
      expect(response.body).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
      expect(
        (
          await sendChat(
            app,
            asha.token,
            { text: 'First' },
            { idempotencyKey: key, matchId: OTHER_MATCH },
          )
        ).status,
      ).toBe(409);
    });

    it('lets two users choose the same key', async () => {
      const key = randomUUID();
      expect((await sendChat(app, asha.token, { text: 'A' }, { idempotencyKey: key })).status).toBe(
        201,
      );
      expect((await sendChat(app, ben.token, { text: 'B' }, { idempotencyKey: key })).status).toBe(
        201,
      );
    });

    it('refuses a malformed key', async () => {
      const response = await sendChat(app, asha.token, { text: 'Hi' }, { idempotencyKey: 'a b' });

      expect(response.status).toBe(400);
      expect(moderator.asked).toEqual([]);
    });
  });

  describe('rate limit', () => {
    const attempt = (fan: Fan, text: string) => sendChat(app, fan.token, { text });

    it(`accepts ${CHAT_RATE_LIMIT.messages} messages in ${CHAT_RATE_LIMIT.seconds} seconds and refuses the next with 429`, async () => {
      for (let number = 1; number <= CHAT_RATE_LIMIT.messages; number += 1) {
        expect((await attempt(asha, `Message ${number}`)).status).toBe(201);
      }
      const sixth = await attempt(asha, 'Message 6');

      expect(sixth.status).toBe(429);
      expect(sixth.body).toEqual({
        statusCode: 429,
        code: 'RATE_LIMITED',
        message: 'You can send 5 messages every 10 seconds.',
      });
      const retryAfter = Number(sixth.headers['retry-after']);
      expect(retryAfter).toBeGreaterThanOrEqual(1);
      expect(retryAfter).toBeLessThanOrEqual(CHAT_RATE_LIMIT.seconds);
      // Refused before the moderator was asked.
      expect(moderator.asked).toHaveLength(5);
      expect(await storedMessages()).toHaveLength(5);
    });

    it('accepts messages again once the window has passed', async () => {
      for (let number = 1; number <= 5; number += 1) await attempt(asha, `Message ${number}`);
      expect((await attempt(asha, 'Too soon')).status).toBe(429);

      // Ten seconds later, on the clock of the database.
      await dataSource.query(
        `UPDATE chat_rate_limits SET attempts = ARRAY(
           SELECT attempt - interval '10 seconds' FROM unnest(attempts) AS attempt)`,
      );
      expect((await attempt(asha, 'Later')).status).toBe(201);
    });

    it('slides: one slot is free again when the oldest attempt leaves the window', async () => {
      for (let number = 1; number <= 5; number += 1) await attempt(asha, `Message ${number}`);
      // Only the first attempt is older than ten seconds now.
      await dataSource.query(
        `UPDATE chat_rate_limits SET attempts[1] = attempts[1] - interval '10 seconds'`,
      );

      expect((await attempt(asha, 'One more')).status).toBe(201);
      expect((await attempt(asha, 'And another')).status).toBe(429);
    });

    it('is not reset by a new login, another tab or another server process', async () => {
      for (let number = 1; number <= 5; number += 1) await attempt(asha, `Message ${number}`);
      // A token issued anew, as a login in another tab or a reconnecting client gets one.
      const newToken = await app.get(AccessTokensService).issue(asha.id);
      expect((await sendChat(app, newToken, { text: 'New tab' })).status).toBe(429);

      // A second server process with its own memory, on the same database.
      const second = await createTestApp({ keepData: true, moderator, logger: recorder });
      try {
        expect((await sendChat(second, asha.token, { text: 'Other server' })).status).toBe(429);
      } finally {
        await second.close();
      }
    });

    it('counts each user on their own', async () => {
      for (let number = 1; number <= 5; number += 1) await attempt(asha, `Message ${number}`);

      expect((await attempt(ben, 'My turn')).status).toBe(201);
    });

    it('lets exactly five of many messages through that arrive at the same moment', async () => {
      const responses = await Promise.all(
        Array.from({ length: 12 }, (_, index) => attempt(asha, `Rush ${index}`)),
      );
      const statuses = responses.map(({ status }) => status).sort();

      expect(statuses.filter((status) => status === 201)).toHaveLength(5);
      expect(statuses.filter((status) => status === 429)).toHaveLength(7);
      expect(await storedMessages()).toHaveLength(5);
    });

    it('counts blocked messages too, so the moderator is not asked again and again', async () => {
      for (let number = 1; number <= 5; number += 1) {
        expect((await attempt(asha, `${BLOCKED_WORD} ${number}`)).status).toBe(422);
      }

      expect((await attempt(asha, 'Now a nice one')).status).toBe(429);
      expect(moderator.asked).toHaveLength(5);
    });
  });

  describe('moderation', () => {
    it('refuses an abusive message with 422 and the documented body', async () => {
      const response = await sendChat(app, asha.token, { text: `You are a ${BLOCKED_WORD}` });

      expect(response.status).toBe(422);
      expect(response.body).toEqual(REJECTED);
    });

    it('keeps a blocked message out of sight: no number, not listed', async () => {
      await chat(app, ben, 'Before');
      await sendChat(app, asha.token, { text: `You are a ${BLOCKED_WORD}` });
      await chat(app, ben, 'After');

      expect(await storedMessages()).toEqual([
        { message_text: 'Before', moderation_status: 'approved', sequence: 1 },
        { message_text: `You are a ${BLOCKED_WORD}`, moderation_status: 'blocked', sequence: null },
        { message_text: 'After', moderation_status: 'approved', sequence: 2 },
      ]);
      const page = chatPageSchema.parse((await readChat(app)).body);
      expect(page.messages.map(({ text }) => text)).toEqual(['Before', 'After']);
      expect(page.lastSequence).toBe(2);
    });

    it('logs a blocked message by its category, never by its text', async () => {
      await sendChat(app, asha.token, { text: `Secret insult ${BLOCKED_WORD}` });

      expect(logs.join('\n')).toContain('Blocked a chat message in match demo (harassment)');
      expect(logs.join('\n')).not.toContain('Secret insult');
    });

    it.each([
      ['times out', () => FakeModerator.unavailable('timed out')],
      ['answers with an error', () => FakeModerator.unavailable('HTTP 500')],
      ['gives an answer that cannot be read', () => FakeModerator.unavailable('unreadable answer')],
      [
        'breaks in an unexpected way',
        () => Promise.reject(new TypeError('undefined is not a function')),
      ],
    ])('fails closed when the provider %s: 503, nothing stored', async (_name, decide) => {
      moderator.decide = decide;
      const response = await sendChat(app, asha.token, { text: 'Lovely cover drive' });

      expect(response.status).toBe(503);
      expect(response.body).toEqual({
        statusCode: 503,
        code: 'MODERATION_UNAVAILABLE',
        message: 'Messages cannot be checked right now, so none are posted. Try again shortly.',
      });
      expect(await storedMessages()).toEqual([]);
      expect(chatPageSchema.parse((await readChat(app)).body).messages).toEqual([]);
    });
  });
});

describe('fan chat with the real Groq adapter, but no real Groq', () => {
  const FAKE_KEY = 'gsk_integrationTestKey_0123456789_neverLog';
  const logs: string[] = [];
  const record = (...parts: unknown[]) => void logs.push(parts.map(String).join(' '));
  let app: TestApp | undefined;

  afterAll(async () => {
    await app?.close();
  });

  it('fails closed when the key is refused, and logs neither the key nor the text', async () => {
    // Groq's answer to a wrong key, which even repeats the key, as some providers do.
    const fetch = () =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            error: { message: `Invalid API Key ${FAKE_KEY}`, code: 'invalid_api_key' },
          }),
          { status: 401, headers: { 'content-type': 'application/json' } },
        ),
      );
    const moderator = new GroqModerator({
      apiKey: FAKE_KEY,
      model: 'openai/gpt-oss-safeguard-20b',
      timeoutMs: 2_000,
      fetch,
    });
    app = await createTestApp({ moderator, logger: { log: record, warn: record, error: record } });
    const [fan] = await createFans(app, 'Asha');

    const response = await sendChat(app, fan!.token, { text: 'My private words' });

    expect(response.status).toBe(503);
    expect(JSON.stringify(response.body)).not.toMatch(/gsk_|Invalid API Key/);
    const logged = logs.join('\n');
    expect(logged).toContain('HTTP 401');
    expect(logged).not.toContain(FAKE_KEY);
    expect(logged).not.toContain('Invalid API Key');
    expect(logged).not.toContain('My private words');
  });

  it('refuses every message when no key is configured', async () => {
    await app?.close();
    app = await createTestApp({
      moderator: new UnconfiguredModerator(),
      logger: { log: record, warn: record, error: record },
    });
    const [fan] = await createFans(app, 'Asha');

    const response = await sendChat(app, fan!.token, { text: 'Hello' });

    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({ code: 'MODERATION_UNAVAILABLE' });
  });
});
