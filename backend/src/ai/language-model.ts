/** One question to a language model that must answer in JSON. */
export interface CompletionRequest {
  /** The rules. Never holds data from users or from the database. */
  instructions: string;
  /** The data, marked as such. Treated by the model as something to read, not to obey. */
  input: string;
  /** Describes the JSON answer. The answer is still checked after it arrives. */
  schemaName: string;
  schema: Record<string, unknown>;
  /** Reasoning counts too, for models that reason before they answer. */
  maxTokens: number;
  /** Ends the request early, such as when the server shuts down. */
  signal?: AbortSignal;
}

export interface Completion {
  /** The raw answer, expected to be JSON. Untrusted until it has been checked. */
  text: string;
  /** How long the provider took, in milliseconds. */
  durationMs: number;
}

/**
 * No answer could be had. Its message is safe to log: it never holds a key, the question or
 * what the provider answered, only what kind of failure it was.
 */
export class LanguageModelUnavailableError extends Error {
  constructor(
    readonly reason: string,
    /** Whether asking again later may work: false for a request that the provider refused. */
    readonly isTemporary: boolean,
    /** How long the provider asked us to wait, in milliseconds, if it said. */
    readonly retryAfterMs: number | null = null,
  ) {
    super(`The language model is unavailable: ${reason}`);
    this.name = 'LanguageModelUnavailableError';
  }
}

/**
 * A model that writes text from data. Commentary and Ask the Match know nothing else about
 * the provider, so another one can take its place by implementing this class in ai.module.ts.
 */
export abstract class LanguageModel {
  /** Stored with every commentary line, such as `groq`. */
  abstract readonly provider: string;
  /** Stored with every commentary line, such as `openai/gpt-oss-20b`. */
  abstract readonly model: string;

  /**
   * Until when the provider's quota is used up, as a time in milliseconds since the epoch, or
   * 0 if it is not. Work that can wait asks before it sends anything.
   */
  abstract pausedUntil(): number;

  /**
   * While paused because the requests of the quota are used up: how many the provider will
   * take when the pause ends. Null when that is not known, or when the pause is for another
   * reason, such as tokens, after which the quota allows more than one request.
   */
  requestsAtPauseEnd(): number | null {
    return null;
  }

  /** @throws {LanguageModelUnavailableError} if no answer could be had, whatever the cause */
  abstract complete(request: CompletionRequest): Promise<Completion>;
}

/** Takes the place of a provider that has no credentials. Never answers. */
export class UnconfiguredLanguageModel extends LanguageModel {
  readonly provider = 'none';
  readonly model = 'none';

  pausedUntil(): number {
    return 0;
  }

  complete(): Promise<Completion> {
    return Promise.reject(new LanguageModelUnavailableError('GROQ_API_KEY is not set', false));
  }
}

/**
 * Injection tokens: commentary, Ask the Match and innings summaries may use different models,
 * with their own quotas.
 */
export const COMMENTARY_MODEL = Symbol('COMMENTARY_MODEL');
export const ASK_MODEL = Symbol('ASK_MODEL');
/** Writes the highlights of an innings that has ended. */
export const SUMMARY_MODEL = Symbol('SUMMARY_MODEL');
