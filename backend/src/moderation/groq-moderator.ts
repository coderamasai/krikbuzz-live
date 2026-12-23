import Groq, { APIConnectionTimeoutError, APIError, APIUserAbortError } from 'groq-sdk';
import type { ChatCompletionCreateParamsNonStreaming } from 'groq-sdk/resources/chat/completions';
import {
  ContentModerator,
  ModerationUnavailableError,
  type ModerationVerdict,
} from './content-moderator.js';
import { MODERATION_POLICY, parseVerdict, VERDICT_JSON_SCHEMA } from './moderation-policy.js';

export interface GroqModeratorOptions {
  apiKey: string;
  /** For example `openai/gpt-oss-safeguard-20b`. */
  model: string;
  /** For each attempt. */
  timeoutMs: number;
  /** Only for tests, which put a recorded answer in place of the network. */
  fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
}

/**
 * One retry: a classification can safely be asked again, and the fan is waiting. The SDK
 * retries on connection errors, timeouts, 408, 409, 429 and 5xx answers only.
 */
const RETRIES = 1;
/** Room for the pause that the SDK makes before it tries again. */
const RETRY_ALLOWANCE_MS = 1_000;
/** The reasoning of the safety model counts too. Its JSON answer needs only a few tokens. */
const ANSWER_TOKENS = 1_024;

/**
 * Asks a Groq model whether a chat message may be shown, through Groq's official SDK.
 *
 * Models that follow a written policy, such as `openai/gpt-oss-safeguard-20b`, get the
 * policy as the system message and answer in JSON. A Llama Guard model, should Groq offer
 * one again, gets the text alone and answers `safe` or `unsafe`.
 */
export class GroqModerator extends ContentModerator {
  readonly description: string;
  private readonly client: Groq;
  private readonly deadlineMs: number;
  private readonly isLlamaGuard: boolean;

  constructor(private readonly options: GroqModeratorOptions) {
    super();
    this.description = `Groq, model ${options.model}`;
    this.isLlamaGuard = /llama-guard/i.test(options.model);
    this.deadlineMs = (options.timeoutMs + RETRY_ALLOWANCE_MS) * (RETRIES + 1);
    this.client = new Groq({
      apiKey: options.apiKey,
      // Never the environment: GROQ_BASE_URL must not be able to send keys elsewhere.
      baseURL: 'https://api.groq.com',
      timeout: options.timeoutMs,
      maxRetries: RETRIES,
      // The SDK would write to the console. What is logged is decided here, see moderate().
      logLevel: 'off',
      ...(options.fetch && { fetch: options.fetch }),
    });
  }

  async moderate(text: string): Promise<ModerationVerdict> {
    let answer: string | null | undefined;
    let finishReason: string | null | undefined;
    try {
      const completion = await this.client.chat.completions.create(this.request(text), {
        signal: AbortSignal.timeout(this.deadlineMs),
      });
      const [choice] = completion.choices;
      answer = choice?.message.content;
      finishReason = choice?.finish_reason;
    } catch (error) {
      throw new ModerationUnavailableError(describeFailure(error));
    }
    if (!answer || finishReason !== 'stop') {
      throw new ModerationUnavailableError(`incomplete answer (${finishReason ?? 'no choice'})`);
    }
    return parseVerdict(answer);
  }

  private request(text: string): ChatCompletionCreateParamsNonStreaming {
    const { model } = this.options;
    if (this.isLlamaGuard) {
      return { model, messages: [{ role: 'user', content: text }], max_completion_tokens: 20 };
    }
    return {
      model,
      messages: [
        { role: 'system', content: MODERATION_POLICY },
        { role: 'user', content: text },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'moderation_verdict', schema: VERDICT_JSON_SCHEMA, strict: false },
      },
      // A classification against a short policy needs little thought, and is quicker so.
      reasoning_effort: 'low',
      include_reasoning: false,
      max_completion_tokens: ANSWER_TOKENS,
    };
  }
}

/**
 * What kind of failure it was, in words that are safe to log. Error messages are left out
 * on purpose: they may quote what the provider answered.
 */
function describeFailure(error: unknown): string {
  if (error instanceof APIConnectionTimeoutError) return 'timed out';
  if (error instanceof APIUserAbortError) return 'took too long';
  if (error instanceof APIError) {
    return error.status === undefined ? 'connection failed' : `HTTP ${error.status}`;
  }
  return error instanceof Error ? error.name : 'unknown failure';
}
