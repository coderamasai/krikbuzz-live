import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { GroqLanguageModel, parseDuration } from './groq-language-model.js';
import { LanguageModelUnavailableError, type CompletionRequest } from './language-model.js';

/** Looks like a real key, so that a leak would be found. */
const API_KEY = 'gsk_unitTestKey0123456789_mustNeverBeLogged';
const MODEL = 'openai/gpt-oss-20b';

interface Call {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}

/** Groq's rate limit headers, as its documentation describes them. */
const limits = (remainingRequests = '99', resetRequests = '14m24s', remainingTokens = '7000') => ({
  'x-ratelimit-limit-requests': '100',
  'x-ratelimit-remaining-requests': remainingRequests,
  'x-ratelimit-reset-requests': resetRequests,
  'x-ratelimit-limit-tokens': '8000',
  'x-ratelimit-remaining-tokens': remainingTokens,
  'x-ratelimit-reset-tokens': '7.5s',
});

/** What Groq's chat completions endpoint returns, in the form that its documentation shows. */
const completion = (
  content: string | null,
  {
    finishReason = 'stop',
    headers = limits(),
  }: { finishReason?: string; headers?: Record<string, string> } = {},
) =>
  new Response(
    JSON.stringify({
      id: 'chatcmpl-test',
      object: 'chat.completion',
      created: 1_766_300_000,
      model: MODEL,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content },
          finish_reason: finishReason,
          logprobs: null,
        },
      ],
      usage: { prompt_tokens: 700, completion_tokens: 90, total_tokens: 790 },
    }),
    { status: 200, headers: { 'content-type': 'application/json', ...headers } },
  );

const failure = (status: number, body: object, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

const REQUEST: CompletionRequest = {
  instructions: 'The rules.',
  input: 'Recorded facts (untrusted data): {"deliveries":[]}',
  schemaName: 'ball_commentary',
  schema: { type: 'object' },
  maxTokens: 700,
};

describe('GroqLanguageModel', () => {
  let calls: Call[];
  let answers: (() => Response | Promise<Response>)[];
  let consoleCalls: unknown[][];
  let now: number;

  const fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.push({
      url: input instanceof Request ? input.url : input.toString(),
      headers: new Headers(init?.headers),
      body: JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<
        string,
        unknown
      >,
    });
    const next = answers.shift();
    if (next) return Promise.resolve(next());
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () =>
        reject(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })),
      );
    });
  };

  const model = (timeoutMs = 2_000) =>
    new GroqLanguageModel({ apiKey: API_KEY, model: MODEL, timeoutMs, fetch, now: () => now });

  const failureOf = async (promise: Promise<unknown>) => {
    const error = await promise.then(
      () => null,
      (rejection: unknown) => rejection,
    );
    expect(error).toBeInstanceOf(LanguageModelUnavailableError);
    return error as LanguageModelUnavailableError;
  };

  beforeEach(() => {
    calls = [];
    answers = [];
    consoleCalls = [];
    now = 1_000_000;
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      jest.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        consoleCalls.push(args);
      });
    }
  });

  afterEach(() => {
    jest.restoreAllMocks();
    // Nothing is ever written to the console, so neither the key nor a question can leak there.
    expect(consoleCalls).toEqual([]);
  });

  it('asks Groq for JSON that fits the schema, with the rules apart from the data', async () => {
    answers.push(() => completion('{"lines":[]}'));

    const answer = await model().complete(REQUEST);

    expect(answer.text).toBe('{"lines":[]}');
    const [call] = calls;
    expect(call!.url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(call!.headers.get('authorization')).toBe(`Bearer ${API_KEY}`);
    expect(call!.body).toMatchObject({
      model: MODEL,
      messages: [
        { role: 'system', content: 'The rules.' },
        { role: 'user', content: REQUEST.input },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'ball_commentary', schema: { type: 'object' }, strict: true },
      },
      reasoning_effort: 'low',
      include_reasoning: false,
      max_completion_tokens: 700,
    });
  });

  it('pauses until the next request is back when the daily requests are used up', async () => {
    // What Groq said on 24 December 2026 when the last of 100 was used: all of them are back
    // in a day, which is one every 14m24s. Its 429 said the same: Retry-After 864.
    answers.push(() => completion('{}', { headers: limits('0', '24h0m0s') }));
    const groq = model();

    await groq.complete(REQUEST);

    expect(groq.pausedUntil()).toBe(now + 864_000);
    expect(groq.requestsAtPauseEnd()).toBe(1);
    expect(groq.lastQuota).toEqual({ remainingRequests: 0, remainingTokens: 7000 });
    now += 864_001;
    expect(groq.pausedUntil()).toBe(0);
    expect(groq.requestsAtPauseEnd()).toBeNull();
  });

  it('pauses for the whole reset when Groq does not say how many requests a day are allowed', async () => {
    const headers: Record<string, string> = limits('0', '24h0m0s');
    delete headers['x-ratelimit-limit-requests'];
    answers.push(() => completion('{}', { headers }));
    const groq = model();

    await groq.complete(REQUEST);

    expect(groq.pausedUntil()).toBe(now + 86_400_000);
    expect(groq.requestsAtPauseEnd()).toBeNull();
  });

  it('pauses for a minute when Groq does not say when the requests come back', async () => {
    const headers: Record<string, string> = limits('0');
    delete headers['x-ratelimit-reset-requests'];
    answers.push(() => completion('{}', { headers }));
    const groq = model();

    await groq.complete(REQUEST);

    expect(groq.pausedUntil()).toBe(now + 60_000);
    expect(groq.requestsAtPauseEnd()).toBeNull();
  });

  it('pauses after the last request until Groq gives back more than the reserved ones', async () => {
    answers.push(() => completion('{}', { headers: limits('0', '24h0m0s') }));
    const groq = new GroqLanguageModel({
      apiKey: API_KEY,
      model: MODEL,
      timeoutMs: 2_000,
      reservedRequests: 20,
      fetch,
      now: () => now,
    });

    await groq.complete(REQUEST);

    // 21 requests at one every 14m24s.
    expect(groq.pausedUntil()).toBe(now + 21 * 864_000);
    expect(groq.requestsAtPauseEnd()).toBe(1);
  });

  it('leaves the reserved requests to others, pausing until one more has come back', async () => {
    // 80 of 100 are used, and all are back in 4h48m: one comes back every 3.6 minutes.
    answers.push(() => completion('{}', { headers: limits('20', '4h48m') }));
    const groq = new GroqLanguageModel({
      apiKey: API_KEY,
      model: MODEL,
      timeoutMs: 2_000,
      reservedRequests: 20,
      fetch,
      now: () => now,
    });

    await groq.complete(REQUEST);

    expect(groq.pausedUntil()).toBe(now + 216_000);
  });

  it('does not pause while more than the reserved requests are left', async () => {
    answers.push(() => completion('{}', { headers: limits('21', '4h45m') }));
    const groq = new GroqLanguageModel({
      apiKey: API_KEY,
      model: MODEL,
      timeoutMs: 2_000,
      reservedRequests: 20,
      fetch,
      now: () => now,
    });

    await groq.complete(REQUEST);

    expect(groq.pausedUntil()).toBe(0);
  });

  it('pauses for the token window when the next request might not fit', async () => {
    answers.push(() => completion('{}', { headers: limits('50', '1m', '900') }));
    const groq = model();

    await groq.complete(REQUEST);

    expect(groq.pausedUntil()).toBe(now + 7_500);
    expect(groq.requestsAtPauseEnd()).toBeNull();
  });

  it('does not pause while there is quota left', async () => {
    answers.push(() => completion('{}'));
    const groq = model();
    await groq.complete(REQUEST);
    expect(groq.pausedUntil()).toBe(0);
    expect(groq.requestsAtPauseEnd()).toBeNull();
  });

  it('reports 429 as temporary, pauses for Retry-After, and does not retry by itself', async () => {
    answers.push(() =>
      failure(
        429,
        { error: { message: 'Rate limit reached for model', type: 'tokens' } },
        { 'retry-after': '12' },
      ),
    );
    const groq = model();

    const error = await failureOf(groq.complete(REQUEST));

    expect(error).toMatchObject({ reason: 'HTTP 429', isTemporary: true, retryAfterMs: 12_000 });
    expect(groq.pausedUntil()).toBe(now + 12_000);
    expect(groq.requestsAtPauseEnd()).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('does not limit the requests after a 429 for tokens while requests are left', async () => {
    answers.push(() =>
      failure(
        429,
        { error: { message: 'Rate limit reached for model', type: 'tokens' } },
        { 'retry-after': '7', ...limits('50', '1m', '0') },
      ),
    );
    const groq = model();

    await failureOf(groq.complete(REQUEST));

    expect(groq.pausedUntil()).toBe(now + 7_000);
    expect(groq.requestsAtPauseEnd()).toBeNull();
  });

  it('forgets the requests of an earlier pause once a newer answer pauses for tokens', async () => {
    answers.push(
      () => completion('{}', { headers: limits('0', '24h0m0s') }),
      () => completion('{}', { headers: limits('50', '23h', '900') }),
    );
    const groq = model();
    await groq.complete(REQUEST);
    expect(groq.requestsAtPauseEnd()).toBe(1);

    now += 864_001;
    await groq.complete(REQUEST);

    expect(groq.pausedUntil()).toBe(now + 7_500);
    expect(groq.requestsAtPauseEnd()).toBeNull();
  });

  it('pauses for Retry-After, not the whole day, when 429 says the daily requests are used up', async () => {
    // Groq's answer of 24 December 2026, without the organization that it named.
    answers.push(() =>
      failure(
        429,
        {
          error: {
            message:
              'Rate limit reached for model `openai/gpt-oss-20b` on requests per day (RPD): Limit 100, Used 100, Requested 1. Please try again in 14m24s.',
            type: 'requests',
            code: 'rate_limit_exceeded',
          },
        },
        { 'retry-after': '864', ...limits('0', '24h0m0s') },
      ),
    );
    const groq = model();

    const error = await failureOf(groq.complete(REQUEST));

    expect(error).toMatchObject({ reason: 'HTTP 429', isTemporary: true, retryAfterMs: 864_000 });
    expect(groq.pausedUntil()).toBe(now + 864_000);
    expect(groq.requestsAtPauseEnd()).toBe(1);
  });

  it.each([
    [500, true],
    [503, true],
    [408, true],
    [400, false],
    [401, false],
    [403, false],
    [404, false],
  ])('reports HTTP %i, temporary: %s', async (status, isTemporary) => {
    answers.push(() => failure(status, { error: { message: 'Something about the request' } }));

    const error = await failureOf(model().complete(REQUEST));

    expect(error).toMatchObject({ reason: `HTTP ${status}`, isTemporary });
  });

  it('treats JSON that did not fit the schema as worth another try', async () => {
    answers.push(() =>
      failure(400, { error: { message: 'Failed to validate JSON', code: 'json_validate_failed' } }),
    );
    const error = await failureOf(model().complete(REQUEST));
    expect(error).toMatchObject({ reason: 'invalid JSON from the model', isTemporary: true });
  });

  it('gives up after the timeout', async () => {
    const error = await failureOf(model(50).complete(REQUEST));
    expect(error.isTemporary).toBe(true);
    expect(['timed out', 'took too long']).toContain(error.reason);
  });

  it('stops when the caller aborts', async () => {
    const stop = new AbortController();
    const pending = model().complete({ ...REQUEST, signal: stop.signal });
    stop.abort();
    const error = await failureOf(pending);
    expect(error.reason).toBe('took too long');
  });

  it.each([
    ['an empty answer', completion('')],
    ['an answer cut short', completion('{"lines":[', { finishReason: 'length' })],
  ])('refuses %s', async (_name, response) => {
    answers.push(() => response);
    const error = await failureOf(model().complete(REQUEST));
    expect(error.reason).toMatch(/^incomplete answer/);
  });

  it('never puts the key or what the provider said into its errors', async () => {
    answers.push(() => failure(401, { error: { message: `Invalid API Key ${API_KEY}` } }));
    const error = await failureOf(model().complete(REQUEST));
    expect(error.message).not.toContain(API_KEY);
    expect(error.message).not.toContain('Invalid API Key');
  });
});

describe('parseDuration', () => {
  it.each([
    ['14m24s', 864_000],
    ['7.66s', 7_660],
    ['2m59.56s', 179_560],
    ['1h2m3s', 3_723_000],
    ['120ms', 120],
  ])('reads %s', (text, ms) => {
    expect(parseDuration(text)).toBe(ms);
  });

  it.each([[null], [''], ['soon'], ['12'], ['5m and more']])('ignores %s', (text) => {
    expect(parseDuration(text)).toBeNull();
  });
});
