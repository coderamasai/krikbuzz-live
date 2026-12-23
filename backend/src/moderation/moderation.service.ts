import { Injectable, Logger } from '@nestjs/common';
import { Limiter } from '../common/limiter.js';
import { ProblemLog } from '../common/problem-log.js';
import {
  ContentModerator,
  ModerationUnavailableError,
  type ModerationVerdict,
} from './content-moderator.js';

/** Questions to the provider at the same time, from this process. */
const CHECKS_AT_ONCE = 8;
/**
 * Beyond this many messages in the queue, more are refused at once: at about a second for
 * each check, the last of them would wait for more than ten seconds already.
 */
const MOST_WAITING = 100;
/** After this many failures in a row, the provider is left alone for a while. */
const FAILURES_BEFORE_PAUSE = 3;
const PAUSE_MS = 15_000;
/** Fans repeat each other ("SIX!"), and the same text gets the same answer. */
const REMEMBERED_VERDICTS = 1_000;
const REMEMBER_FOR_MS = 10 * 60_000;

/**
 * Stands between the chat and the provider, and protects both: the same text is checked
 * once, only a few checks run at the same time, a queue that grows too long is cut off,
 * and a provider that keeps failing is given a pause. Every way out is a decision or a
 * {@link ModerationUnavailableError}. Nothing is ever approved because a check failed.
 */
@Injectable()
export class ModerationService {
  private readonly logger = new Logger(ModerationService.name);
  private readonly problems = new ProblemLog(this.logger);
  private readonly checks = new Limiter(CHECKS_AT_ONCE);
  private readonly verdicts = new Map<string, { verdict: ModerationVerdict; until: number }>();
  private waiting = 0;
  private failures = 0;
  private pausedUntil = 0;

  constructor(
    private readonly moderator: ContentModerator,
    private readonly now: () => number = Date.now,
  ) {}

  get provider(): string {
    return this.moderator.description;
  }

  /** @throws {ModerationUnavailableError} unless a decision was made */
  async check(text: string): Promise<ModerationVerdict> {
    const remembered = this.remembered(text);
    if (remembered) return remembered;
    if (this.now() < this.pausedUntil) {
      throw new ModerationUnavailableError('paused after repeated failures');
    }
    if (this.waiting >= MOST_WAITING) throw new ModerationUnavailableError('too many waiting');

    this.waiting += 1;
    try {
      const verdict = await this.checks.run(() => this.moderator.moderate(text));
      this.failures = 0;
      this.problems.worked('moderating chat messages');
      this.remember(text, verdict);
      return verdict;
    } catch (error) {
      const failure =
        error instanceof ModerationUnavailableError
          ? error
          : // A provider that breaks its promise still must not let anything through.
            new ModerationUnavailableError(error instanceof Error ? error.name : 'unknown failure');
      this.failed(failure);
      throw failure;
    } finally {
      this.waiting -= 1;
    }
  }

  private failed(failure: ModerationUnavailableError): void {
    this.problems.failed('moderating chat messages', failure);
    this.failures += 1;
    if (this.failures >= FAILURES_BEFORE_PAUSE) {
      this.pausedUntil = this.now() + PAUSE_MS;
      // After the pause, one more failure is enough for the next one.
      this.failures = FAILURES_BEFORE_PAUSE - 1;
      this.logger.warn(`${this.provider} keeps failing. Chat messages are refused for 15 s.`);
    }
  }

  private remembered(text: string): ModerationVerdict | undefined {
    const entry = this.verdicts.get(text);
    if (!entry) return undefined;
    if (entry.until < this.now()) {
      this.verdicts.delete(text);
      return undefined;
    }
    return entry.verdict;
  }

  private remember(text: string, verdict: ModerationVerdict): void {
    this.verdicts.delete(text);
    this.verdicts.set(text, { verdict, until: this.now() + REMEMBER_FOR_MS });
    // A map keeps the order in which entries were added, so the first is the oldest.
    if (this.verdicts.size > REMEMBERED_VERDICTS) {
      this.verdicts.delete(this.verdicts.keys().next().value!);
    }
  }
}
