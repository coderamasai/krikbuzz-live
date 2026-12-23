import type { InningsHighlight } from '@krikbuzz/shared';
import type { DataSource, EntityManager, QueryResult } from 'typeorm';

/** What the job of an innings is created with. */
export interface NewSummaryJob {
  matchId: string;
  inningsId: string;
  inningsNumber: number;
  /** The ball that ended the innings. */
  lastBallSequence: number;
}

/** A job that this process has claimed. `attempts` proves the claim: a later one raises it. */
export interface ClaimedSummaryJob extends NewSummaryJob {
  id: string;
  attempts: number;
}

/** How a job ends. A summary that is not ready never has highlights. */
export type SummaryOutcome =
  | { status: 'ready'; highlights: InningsHighlight[]; provider: string; model: string }
  | { status: 'unavailable'; reason: string; provider: string | null; model: string | null };

interface JobRow {
  id: string;
  match_id: string;
  innings_id: string;
  innings_number: number;
  last_ball_sequence: number;
  attempts: number;
}

const COLUMNS = 'id, match_id, innings_id, innings_number, last_ball_sequence, attempts';

const toJob = (row: JobRow): ClaimedSummaryJob => ({
  id: row.id,
  matchId: row.match_id,
  inningsId: row.innings_id,
  inningsNumber: row.innings_number,
  lastBallSequence: row.last_ball_sequence,
  attempts: row.attempts,
});

/** Short enough for the column, and never more than a kind of failure. */
const safeReason = (reason: string) => reason.slice(0, 80) || 'unknown';

/**
 * Stores the job of an innings that has just ended, in the caller's transaction: the one that
 * stores the ball which ended it. An innings has one job at most, whatever happens: a second
 * one for the same innings is ignored.
 */
export async function enqueueInningsSummary(
  manager: EntityManager,
  job: NewSummaryJob,
): Promise<void> {
  await manager.query(
    `INSERT INTO innings_summaries (match_id, innings_id, innings_number, last_ball_sequence)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (innings_id) DO NOTHING`,
    [job.matchId, job.inningsId, job.inningsNumber, job.lastBallSequence],
  );
}

/**
 * The summary jobs in PostgreSQL, which every server process shares. They work like the
 * commentary jobs: a job is due when its `next_attempt_at` has come, and claiming it moves that
 * time to the end of a lease, so the job of a process that died becomes due again by itself.
 * `FOR UPDATE SKIP LOCKED` lets several processes claim at once without taking the same job.
 */
export class InningsSummaryJobs {
  constructor(
    private readonly dataSource: DataSource,
    private readonly leaseSeconds: number,
  ) {}

  /** The due job that has waited longest, or null. One innings is one request. */
  async claim(maxAttempts: number, expirySeconds: number): Promise<ClaimedSummaryJob | null> {
    const [row] = await this.rows<JobRow>(
      `UPDATE innings_summaries jobs
       SET status = 'generating', attempts = jobs.attempts + 1,
           lease_until = now() + make_interval(secs => $1),
           next_attempt_at = now() + make_interval(secs => $1)
       WHERE jobs.id IN (
         SELECT id FROM innings_summaries
         WHERE status IN ('pending', 'generating') AND next_attempt_at <= now()
           AND attempts < $2 AND created_at > now() - make_interval(secs => $3)
         ORDER BY next_attempt_at, created_at
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       RETURNING ${COLUMNS.split(', ')
         .map((column) => `jobs.${column}`)
         .join(', ')}`,
      [this.leaseSeconds, maxAttempts, expirySeconds],
    );
    return row ? toJob(row) : null;
  }

  /**
   * Due jobs that are not to be tried again: too old, or out of attempts. With `everything`,
   * all due jobs, for when there is no model to ask.
   */
  async overdue(
    maxAttempts: number,
    expirySeconds: number,
    everything = false,
  ): Promise<ClaimedSummaryJob[]> {
    const rows = await this.dataSource.query<JobRow[]>(
      `SELECT ${COLUMNS} FROM innings_summaries
       WHERE status IN ('pending', 'generating') AND next_attempt_at <= now()
         AND ($3 OR attempts >= $1 OR created_at <= now() - make_interval(secs => $2))
       ORDER BY created_at
       LIMIT 100`,
      [maxAttempts, expirySeconds, everything],
    );
    return rows.map(toJob);
  }

  /** Tried again after a while, unless another process has claimed it since. */
  async retryLater(job: ClaimedSummaryJob, delayMs: number, reason: string): Promise<void> {
    await this.dataSource.query(
      `UPDATE innings_summaries
       SET status = 'pending', lease_until = NULL, last_error = $3,
           next_attempt_at = now() + make_interval(secs => $4)
       WHERE id = $1 AND attempts = $2 AND status = 'generating'`,
      [job.id, job.attempts, safeReason(reason), delayMs / 1_000],
    );
  }

  /**
   * Settles a job and numbers it for live connections, in one statement and so in one
   * transaction: the counter of the match stays locked until the commit, so numbers become
   * visible in their order and without gaps. Nothing happens, and no number is used, if the
   * claim is no longer this process's, or the job is settled already.
   * @returns the `summarySeq`, or null if the job was not this process's to settle
   */
  async finish(job: ClaimedSummaryJob, outcome: SummaryOutcome): Promise<number | null> {
    const ready = outcome.status === 'ready';
    const [row] = await this.rows<{ sequence: number }>(
      `WITH job AS (
         SELECT id, match_id FROM innings_summaries
         WHERE id = $1 AND attempts = $2 AND status IN ('pending', 'generating')
         FOR UPDATE
       ), counter AS (
         INSERT INTO summary_counters AS counters (match_id, last_sequence)
         SELECT match_id, 1 FROM job
         ON CONFLICT (match_id) DO UPDATE SET last_sequence = counters.last_sequence + 1
         RETURNING last_sequence
       )
       UPDATE innings_summaries jobs
       SET status = $3::innings_summary_status, sequence = counter.last_sequence,
           highlights = $4::jsonb, provider = $5, model = $6, lease_until = NULL,
           last_error = $7, completed_at = clock_timestamp()
       FROM counter
       WHERE jobs.id = $1
       RETURNING jobs.sequence`,
      [
        job.id,
        job.attempts,
        outcome.status,
        ready ? JSON.stringify(outcome.highlights) : null,
        outcome.provider,
        outcome.model,
        ready ? null : safeReason(outcome.reason),
      ],
    );
    return row?.sequence ?? null;
  }

  /** The rows that a statement returns. Plain queries give `[rows, count]` for an UPDATE. */
  private async rows<T>(sql: string, parameters: unknown[]): Promise<T[]> {
    const runner = this.dataSource.createQueryRunner();
    try {
      const result = (await runner.query(sql, parameters, true)) as QueryResult<T>;
      return result.records;
    } finally {
      await runner.release();
    }
  }
}
