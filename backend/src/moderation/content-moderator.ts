/** What a moderator decided about one text. */
export interface ModerationVerdict {
  /** Whether everybody may see the text. */
  allowed: boolean;
  /** The rule that the text breaks, in a few lowercase words. Null if it is allowed. */
  category: string | null;
}

/**
 * No decision could be made. Its message is safe to log: it never holds the text, a key or
 * what the provider answered, only what kind of failure it was.
 */
export class ModerationUnavailableError extends Error {
  constructor(readonly reason: string) {
    super(`Chat moderation is unavailable: ${reason}`);
    this.name = 'ModerationUnavailableError';
  }
}

/**
 * Decides whether a chat message may be shown. The chat knows nothing else about the
 * provider, so another one can take its place by implementing this class and being
 * provided in moderation.module.ts. An abstract class, so that it can serve as its own
 * injection token.
 */
export abstract class ContentModerator {
  /** The provider and the model, for the logs. */
  abstract readonly description: string;

  /** @throws {ModerationUnavailableError} if no decision could be made, whatever the cause */
  abstract moderate(text: string): Promise<ModerationVerdict>;
}

/** Takes the place of a provider that has no credentials. Refuses to decide. */
export class UnconfiguredModerator extends ContentModerator {
  readonly description = 'none (GROQ_API_KEY is not set)';

  moderate(): Promise<ModerationVerdict> {
    return Promise.reject(new ModerationUnavailableError('GROQ_API_KEY is not set'));
  }
}
