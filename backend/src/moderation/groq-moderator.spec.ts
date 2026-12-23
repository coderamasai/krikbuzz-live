import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ModerationUnavailableError } from './content-moderator.js';
import { GroqModerator } from './groq-moderator.js';
import { MODERATION_POLICY } from './moderation-policy.js';

/** Looks like a real key, so that a leak would be found. */
const API_KEY = 'gsk_unitTestKey0123456789_mustNeverBeLogged';
const MODEL = 'openai/gpt-oss-safeguard-20b';

interface Call {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}

/** What Groq's chat completions endpoint returns, in the form that its documentation shows. */
const completion = (content: string | null, finishReason = 'stop') =>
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
      usage: { prompt_tokens: 620, completion_tokens: 40, total_tokens: 660 },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );

const failure = (status: number, message: string) =>
  new Response(JSON.stringify({ error: { message, type: 'invalid_request_error' } }), {
    status,
    // Keeps the pause before the retry short.
    headers: { 'content-type': 'application/json', 'retry-after-ms': '5' },
  });

describe('GroqModerator', () => {
  let calls: Call[];
  let answers: (() => Response | Promise<Response>)[];
  let consoleCalls: unknown[][];

  /** Stands in for the network. Takes the next answer, or waits until the request is aborted. */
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
      // What fetch rejects with when it is aborted.
      init?.signal?.addEventListener('abort', () =>
        reject(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })),
      );
    });
  };

  const moderator = (model = MODEL, timeoutMs = 2_000) =>
    new GroqModerator({ apiKey: API_KEY, model, timeoutMs, fetch });

  beforeEach(() => {
    calls = [];
    answers = [];
    consoleCalls = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      jest.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        consoleCalls.push(args);
      });
    }
  });

  afterEach(() => {
    jest.restoreAllMocks();
    // The SDK writes nothing by itself, and so cannot write the key either.
    expect(consoleCalls).toEqual([]);
  });

  it('asks Groq with the policy as the system message and the text as the user message', async () => {
    answers.push(() => completion('{"violation": 0, "category": null}'));

    await expect(moderator().moderate('What a fantastic shot!')).resolves.toEqual({
      allowed: true,
      category: null,
    });

    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call!.url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(call!.headers.get('authorization')).toBe(`Bearer ${API_KEY}`);
    expect(call!.body).toMatchObject({
      model: MODEL,
      messages: [
        { role: 'system', content: MODERATION_POLICY },
        { role: 'user', content: 'What a fantastic shot!' },
      ],
      response_format: { type: 'json_schema', json_schema: { name: 'moderation_verdict' } },
      reasoning_effort: 'low',
      include_reasoning: false,
      max_completion_tokens: 1_024,
    });
  });

  it('reports a message that breaks the policy, with the category', async () => {
    answers.push(() => completion('{"violation": 1, "category": "harassment"}'));

    await expect(moderator().moderate('You are a worthless idiot')).resolves.toEqual({
      allowed: false,
      category: 'harassment',
    });
  });

  it('sends a Llama Guard model the text alone, and reads its answer', async () => {
    answers.push(() => completion('unsafe\nS10'));

    await expect(moderator('meta-llama/llama-guard-4-12b').moderate('slur')).resolves.toEqual({
      allowed: false,
      category: 'S10',
    });
    expect(calls[0]!.body['messages']).toEqual([{ role: 'user', content: 'slur' }]);
    expect(calls[0]!.body).not.toHaveProperty('response_format');
  });

  it('tries once more after a server error, then gives up without a decision', async () => {
    answers.push(
      () => failure(500, 'internal'),
      () => failure(503, 'over capacity'),
    );

    const result = moderator().moderate('Six!');
    await expect(result).rejects.toThrow(ModerationUnavailableError);
    await expect(result).rejects.toThrow('HTTP 503');
    expect(calls).toHaveLength(2);
  });

  it('succeeds when the second attempt does', async () => {
    answers.push(
      () => failure(429, 'rate limit'),
      () => completion('{"violation": 0, "category": null}'),
    );

    await expect(moderator().moderate('Six!')).resolves.toEqual({ allowed: true, category: null });
    expect(calls).toHaveLength(2);
  });

  it('does not ask again when the key is refused', async () => {
    answers.push(() => failure(401, 'Invalid API Key'));

    await expect(moderator().moderate('Six!')).rejects.toThrow('HTTP 401');
    expect(calls).toHaveLength(1);
  });

  it('gives up when Groq does not answer in time, twice', async () => {
    await expect(moderator(MODEL, 50).moderate('Six!')).rejects.toThrow(
      new ModerationUnavailableError('timed out'),
    );
    expect(calls).toHaveLength(2);
  });

  it.each([
    ['an answer that cannot be read', () => completion('I think it is fine.')],
    ['an empty answer', () => completion(null)],
    ['an answer that was cut off', () => completion('{"violation": 0', 'length')],
    ['a response that is not JSON', () => new Response('<html>', { status: 200 })],
  ])('never takes %s for a decision', async (_name, answer) => {
    answers.push(answer);

    await expect(moderator().moderate('Six!')).rejects.toThrow(ModerationUnavailableError);
  });

  it('never repeats the key, the text or what Groq said in its errors', async () => {
    answers.push(() => failure(401, `Invalid API Key ${API_KEY} for "secret text"`));

    const error: unknown = await moderator()
      .moderate('secret text')
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ModerationUnavailableError);
    const { message, stack } = error as Error;
    expect(`${message} ${stack}`).not.toMatch(/gsk_|Invalid API Key|secret text/);
  });

  it('does not let GROQ_BASE_URL send the key anywhere else', async () => {
    process.env['GROQ_BASE_URL'] = 'https://attacker.example';
    try {
      answers.push(() => completion('{"violation": 0, "category": null}'));
      await moderator().moderate('Six!');
      expect(calls[0]!.url).toBe('https://api.groq.com/openai/v1/chat/completions');
    } finally {
      delete process.env['GROQ_BASE_URL'];
    }
  });
});
