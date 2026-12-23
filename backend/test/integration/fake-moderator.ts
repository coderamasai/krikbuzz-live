import {
  ContentModerator,
  ModerationUnavailableError,
  type ModerationVerdict,
} from '../../src/moderation/content-moderator.js';

/** Blocks what contains this word, so that tests can tell the moderator what to decide. */
export const BLOCKED_WORD = 'BLOCKME';

/**
 * Takes the place of the real provider in every integration test, so that no test ever
 * calls Groq or depends on its answers. The real adapter is tested against recorded
 * answers in groq-moderator.spec.ts, and against Groq itself by scripts/verify-moderation.
 */
export class FakeModerator extends ContentModerator {
  readonly description = 'fake moderator for tests';
  /** Every text that it was asked about, in order. */
  readonly asked: string[] = [];
  /** Replace to make it fail, hang or decide otherwise. */
  decide: (text: string) => Promise<ModerationVerdict> = (text) =>
    Promise.resolve(
      text.includes(BLOCKED_WORD)
        ? { allowed: false, category: 'harassment' }
        : { allowed: true, category: null },
    );

  moderate(text: string): Promise<ModerationVerdict> {
    this.asked.push(text);
    return this.decide(text);
  }

  /** As the real adapter reports an outage. */
  static unavailable(reason = 'HTTP 503'): Promise<never> {
    return Promise.reject(new ModerationUnavailableError(reason));
  }
}
