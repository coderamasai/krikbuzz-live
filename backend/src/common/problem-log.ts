import type { Logger } from '@nestjs/common';

/** For work that is repeated every few seconds: logs a lasting problem once, and its end. */
export class ProblemLog {
  /** What is wrong right now, by task. */
  private readonly problems = new Map<string, string>();

  constructor(private readonly logger: Logger) {}

  /** @param hint replaces the technical message, for a problem with a known remedy */
  failed(task: string, error: unknown, hint?: string): void {
    const problem = error instanceof Error ? error.message : String(error);
    if (this.problems.get(task) === problem) return;
    this.problems.set(task, problem);
    if (hint) this.logger.warn(hint);
    else {
      this.logger.error(
        `Failed (${task}), trying again: ${problem}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  worked(task: string): void {
    if (this.problems.delete(task)) this.logger.log(`Works again (${task})`);
  }
}
