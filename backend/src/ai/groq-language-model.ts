import Groq, { APIConnectionTimeoutError, APIError, APIUserAbortError } from 'groq-sdk';
import {
  LanguageModel,
  LanguageModelUnavailableError,
  type Completion,
  type CompletionRequest,
} from './language-model.js';

export interface GroqLanguageModelOptions {
  apiKey: string;
  /** For example `openai/gpt-oss-20b`. */
  model: string;
  timeoutMs: number;
  /**
   * Requests of the quota that this instance leaves to others that share the model, such as
   * innings summaries leave to Ask the Match. It pauses while no more than this many are left.
   */
  reservedRequests?: number;
  /** Only for tests, which put a recorded answer in place of the network. */
  fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  /** Only for tests. */
  now?: () => number;
}

/** What Groq's rate limit headers said after the last answer, for logs and the verify script. */
export interface QuotaReport {
  remainingRequests: number | null;
  remainingTokens: number | null;
}

/** Below this, the next request might not fit into the minute's tokens. */
const TOKEN_RESERVE = 1_500;
/** When the provider says it is out of quota but not for how long. */
const DEFAULT_PAUSE_MS = 60_000;
/** Room for the answer to arrive after the provider's own timeout. */
const DEADLINE_ALLOWANCE_MS = 500;

/**
 * Asks a Groq model for a JSON answer, through Groq's official SDK.
 *
 * The SDK does not retry: the caller decides, because every request uses up quota, and a
 * commentary job is retried later from the database while a fan waits for an answer now.
 * Groq's rate limit headers are read after every answer, so that work which can wait stops
 * before the quota is gone instead of collecting 429s.
 */
export class GroqLanguageModel extends LanguageModel {
  readonly provider = 'groq';
  readonly model: string;
  private readonly client: Groq;
  private readonly now: () => number;
  private pauseEnd = 0;
  /** Set when the pause is for requests and Groq said when the next one is back. */
  private requestsBack: number | null = null;
  private quota: QuotaReport = { remainingRequests: null, remainingTokens: null };

  constructor(private readonly options: GroqLanguageModelOptions) {
    super();
    this.model = options.model;
    this.now = options.now ?? Date.now;
    this.client = new Groq({
      apiKey: options.apiKey,
      // Never the environment: GROQ_BASE_URL must not be able to send keys elsewhere.
      baseURL: 'https://api.groq.com',
      timeout: options.timeoutMs,
      maxRetries: 0,
      // The SDK would write to the console. What is logged is decided by the callers.
      logLevel: 'off',
      ...(options.fetch && { fetch: options.fetch }),
    });
  }

  pausedUntil(): number {
    return this.pauseEnd > this.now() ? this.pauseEnd : 0;
  }

  override requestsAtPauseEnd(): number | null {
    return this.pausedUntil() > 0 ? this.requestsBack : null;
  }

  get lastQuota(): QuotaReport {
    return { ...this.quota };
  }

  async complete({
    instructions,
    input,
    schemaName,
    schema,
    maxTokens,
    signal,
  }: CompletionRequest): Promise<Completion> {
    const started = this.now();
    let content: string | null | undefined;
    let finishReason: string | null | undefined;
    try {
      const { data, response } = await this.client.chat.completions
        .create(
          {
            model: this.model,
            messages: [
              { role: 'system', content: instructions },
              { role: 'user', content: input },
            ],
            response_format: {
              type: 'json_schema',
              json_schema: { name: schemaName, schema, strict: true },
            },
            // Writing a sentence from given facts needs little thought, and is quicker so.
            reasoning_effort: 'low',
            include_reasoning: false,
            temperature: 0.6,
            max_completion_tokens: maxTokens,
          },
          {
            signal: AbortSignal.any([
              AbortSignal.timeout(this.options.timeoutMs + DEADLINE_ALLOWANCE_MS),
              ...(signal ? [signal] : []),
            ]),
          },
        )
        .withResponse();
      this.readQuota(response.headers);
      const [choice] = data.choices;
      content = choice?.message.content;
      finishReason = choice?.finish_reason;
    } catch (error) {
      throw this.describeFailure(error);
    }
    if (!content || finishReason !== 'stop') {
      throw new LanguageModelUnavailableError(
        `incomplete answer (${finishReason ?? 'no choice'})`,
        true,
      );
    }
    return { text: content, durationMs: this.now() - started };
  }

  private readQuota(headers: Headers): void {
    const remainingRequests = readNumber(headers.get('x-ratelimit-remaining-requests'));
    const remainingTokens = readNumber(headers.get('x-ratelimit-remaining-tokens'));
    this.quota = { remainingRequests, remainingTokens };
    const reserved = this.options.reservedRequests ?? 0;
    this.requestsBack = null;
    // With none left too: Groq gives requests back one at a time, so the wait is for the next
    // one, not for the whole day's quota that `x-ratelimit-reset-requests` measures.
    if (remainingRequests !== null && remainingRequests <= reserved) {
      const limit = readNumber(headers.get('x-ratelimit-limit-requests'));
      const resetMs = parseDuration(headers.get('x-ratelimit-reset-requests'));
      this.pauseFor(untilAbove(reserved, remainingRequests, limit, resetMs));
      // The pause ends when one more than the reserve is back: one request for this instance.
      // Without the limit or the reset, the wait is a guess, and so is what it brings.
      if (limit !== null && limit > remainingRequests && resetMs !== null) this.requestsBack = 1;
    }
    if (remainingTokens !== null && remainingTokens < TOKEN_RESERVE) {
      this.pauseFor(parseDuration(headers.get('x-ratelimit-reset-tokens')) ?? DEFAULT_PAUSE_MS);
    }
  }

  private pauseFor(ms: number): void {
    this.pauseEnd = Math.max(this.pauseEnd, this.now() + ms);
  }

  /**
   * What kind of failure it was, in words that are safe to log. Error messages are left out
   * on purpose: they may quote the request or what the provider answered.
   */
  private describeFailure(error: unknown): LanguageModelUnavailableError {
    if (error instanceof APIConnectionTimeoutError) {
      return new LanguageModelUnavailableError('timed out', true);
    }
    if (error instanceof APIUserAbortError) {
      return new LanguageModelUnavailableError('took too long', true);
    }
    if (!(error instanceof APIError)) {
      return new LanguageModelUnavailableError(
        error instanceof Error ? error.name : 'unknown failure',
        true,
      );
    }
    const { status, headers } = error as APIError<number | undefined, Headers | undefined>;
    if (status === undefined) return new LanguageModelUnavailableError('connection failed', true);
    if (status === 429) {
      const retryAfter = parseRetryAfter(headers?.get('retry-after'));
      const wait =
        retryAfter ?? parseDuration(headers?.get('x-ratelimit-reset-requests')) ?? DEFAULT_PAUSE_MS;
      this.pauseFor(wait);
      // Refused for requests, not tokens: Retry-After is when the next request is back.
      const remainingRequests = readNumber(headers?.get('x-ratelimit-remaining-requests') ?? null);
      const isOutOfRequests =
        remainingRequests !== null && remainingRequests <= (this.options.reservedRequests ?? 0);
      this.requestsBack = isOutOfRequests && retryAfter !== null ? 1 : null;
      return new LanguageModelUnavailableError('HTTP 429', true, wait);
    }
    // The model wrote JSON that does not fit the schema. Another try may well work.
    if (status === 400 && errorCode(error.error) === 'json_validate_failed') {
      return new LanguageModelUnavailableError('invalid JSON from the model', true);
    }
    const isTemporary = status === 408 || status === 409 || status >= 500;
    return new LanguageModelUnavailableError(`HTTP ${status}`, isTemporary);
  }
}

/**
 * How long until more than `reserved` requests are left. Groq gives requests back one by one
 * through the day, and `resetMs` is the time until all of them are back.
 */
function untilAbove(
  reserved: number,
  remaining: number,
  limit: number | null,
  resetMs: number | null,
): number {
  if (resetMs === null) return DEFAULT_PAUSE_MS;
  if (limit === null || limit <= remaining) return resetMs;
  return Math.ceil((resetMs * (reserved + 1 - remaining)) / (limit - remaining));
}

function readNumber(value: string | null): number | null {
  if (value === null || value.trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

const UNIT_MS: Record<string, number> = { h: 3_600_000, m: 60_000, s: 1_000, ms: 1 };

/** Reads Groq's durations, such as `14m24s`, `7.66s` or `120ms`, in milliseconds. */
export function parseDuration(value: string | null | undefined): number | null {
  if (!value) return null;
  const parts = [...value.trim().matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)];
  if (parts.length === 0 || parts.map(([part]) => part).join('') !== value.trim()) return null;
  return Math.ceil(
    parts.reduce((total, [, amount, unit]) => total + Number(amount) * UNIT_MS[unit!]!, 0),
  );
}

/** `Retry-After` in seconds. Dates are not used by Groq. */
function parseRetryAfter(value: string | null | undefined): number | null {
  const seconds = readNumber(value ?? null);
  return seconds === null || seconds < 0 ? null : Math.ceil(seconds * 1_000);
}

function errorCode(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const record = body as Record<string, unknown>;
  if (typeof record['code'] === 'string') return record['code'];
  return errorCode(record['error']);
}
