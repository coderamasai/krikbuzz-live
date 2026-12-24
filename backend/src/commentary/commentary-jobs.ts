import type { DataSource, QueryResult } from 'typeorm';

/** A job that this process has claimed. `attempts` proves the claim: a later one raises it. */
export interface ClaimedJob {
  id: string;
  matchId: string;
  ballSequence: number;
  attempts: number;
}

/** A job to give up on, and why. */
export interface OverdueJob extends ClaimedJob {
  /** Its ball is already too old for live commentary. */
  isExpired: boolean;
  /** It would still be live when the quota is back, but the requests then are for others. */
  isBeyondQuota: boolean;
}

/** What `overdue` looks for besides the jobs that are too old or out of attempts. */
export interface OverdueOptions {
  /** All due jobs, for when there is no model to ask. */
  everything?: boolean;
  /** Until the model may be asked again. A job too old by then is given up on now. */
  waitSeconds?: number;
  /** How many jobs the requests at the end of the wait can take, if that is known. */
  keep?: number | null;
}

/** How a job ends. A line that is not ready never has text. */
export type JobOutcome =
  | { status: 'ready'; text: string; provider: string; model: string }
  | { status: 'unavailable'; reason: string; provider: string | null; model: string | null };

interface JobRow {
  id: string;
  match_id: string;
  ball_sequence: number;
  attempts: number;
}

const toJob = (row: JobRow): ClaimedJob => ({
  id: row.id,
  matchId: row.match_id,
  ballSequence: row.ball_sequence,
  attempts: row.attempts,
});

/** Short enough for the column, and never more than a kind of failure. */
const safeReason = (reason: string) => reason.slice(0, 80) || 'unknown';

/**
 * The commentary jobs in PostgreSQL, which every server process shares. A job is due when its
 * `next_attempt_at` has come. Claiming it moves that time to the end of a lease, so a job whose
 * process died becomes due again by itself. `FOR UPDATE SKIP LOCKED` lets several processes
 * claim at the same moment without waiting for each other and without taking the same job.
 */
export class CommentaryJobs {
  constructor(
    private readonly dataSource: DataSource,
    private readonly leaseSeconds: number,
  ) {}

  /** Due jobs of the match that has waited longest, oldest ball first. */
  async claim(
    batchSize: number,
    maxAttempts: number,
    expirySeconds: number,
  ): Promise<ClaimedJob[]> {
    const [oldest] = await this.dataSource.query<{ match_id: string }[]>(
      `SELECT match_id FROM ball_commentaries
       WHERE status IN ('pending', 'generating') AND next_attempt_at <= now()
       ORDER BY next_attempt_at
       LIMIT 1`,
    );
    if (!oldest) return [];
    const rows = await this.rows<JobRow>(
      `UPDATE ball_commentaries jobs
       SET status = 'generating', attempts = jobs.attempts + 1,
           lease_until = now() + make_interval(secs => $2),
           next_attempt_at = now() + make_interval(secs => $2)
       WHERE jobs.id IN (
         SELECT id FROM ball_commentaries
         WHERE match_id = $1 AND status IN ('pending', 'generating') AND next_attempt_at <= now()
           AND attempts < $4 AND created_at > now() - make_interval(secs => $5)
         ORDER BY ball_sequence
         LIMIT $3
         FOR UPDATE SKIP LOCKED
       )
       RETURNING jobs.id, jobs.match_id, jobs.ball_sequence, jobs.attempts`,
      [oldest.match_id, this.leaseSeconds, batchSize, maxAttempts, expirySeconds],
    );
    return rows.map(toJob).sort((a, b) => a.ballSequence - b.ballSequence);
  }

  /**
   * Jobs that are not to be tried again: too old, or out of attempts. With `everything`, all
   * due jobs, for when there is no model to ask.
   *
   * A waiting job is given up as soon as it is too old, even if its next try is still to come.
   * With `waitSeconds`, the time until the model may be asked again, so is one that would be
   * too old by then: its ball would only show "being written" until it expired.
   *
   * With `keep`, only that many of the waiting jobs that will still be live are kept: those
   * that `claim` takes first, the oldest balls of the match that has waited longest. The rest
   * are given up on now, because the requests at the end of the wait are for others.
   */
  async overdue(
    maxAttempts: number,
    expirySeconds: number,
    { everything = false, waitSeconds = 0, keep = null }: OverdueOptions = {},
  ): Promise<OverdueJob[]> {
    const rows = await this.dataSource.query<
      (JobRow & { is_expired: boolean; is_beyond_quota: boolean })[]
    >(
      `WITH live AS (
         SELECT id, match_id, ball_sequence, created_at FROM ball_commentaries
         WHERE $5::int IS NOT NULL AND status = 'pending'
           AND created_at > now() - make_interval(secs => $4)
       ), kept AS (
         SELECT id FROM live
         WHERE match_id = (SELECT match_id FROM live ORDER BY created_at, ball_sequence LIMIT 1)
         ORDER BY ball_sequence
         LIMIT $5::int
       ), beyond AS (
         SELECT id FROM live WHERE id NOT IN (SELECT id FROM kept)
       )
       SELECT id, match_id, ball_sequence, attempts,
              created_at <= now() - make_interval(secs => $2) AS is_expired,
              id IN (SELECT id FROM beyond) AS is_beyond_quota
       FROM ball_commentaries
       WHERE status IN ('pending', 'generating')
         AND ((next_attempt_at <= now()
               AND ($3 OR attempts >= $1 OR created_at <= now() - make_interval(secs => $2)))
           OR (status = 'pending' AND created_at <= now() - make_interval(secs => $4))
           OR id IN (SELECT id FROM beyond))
       ORDER BY match_id, ball_sequence
       LIMIT 200`,
      [
        maxAttempts,
        expirySeconds,
        everything,
        expirySeconds - Math.max(0, waitSeconds),
        keep === null ? null : Math.max(0, Math.floor(keep)),
      ],
    );
    return rows.map((row) => ({
      ...toJob(row),
      isExpired: row.is_expired,
      isBeyondQuota: row.is_beyond_quota,
    }));
  }

  /** Tried again after a while, unless another process has claimed it since. */
  async retryLater(job: ClaimedJob, delayMs: number, reason: string): Promise<void> {
    await this.dataSource.query(
      `UPDATE ball_commentaries
       SET status = 'pending', lease_until = NULL, last_error = $3,
           next_attempt_at = now() + make_interval(secs => $4)
       WHERE id = $1 AND attempts = $2 AND status = 'generating'`,
      [job.id, job.attempts, safeReason(reason), delayMs / 1_000],
    );
  }

  /**
   * Settles a job and numbers it for live connections, in one statement and so in one
   * transaction. The counter of the match stays locked until the commit, so the next job
   * waits for it and gets the next number: numbers become visible in their order, without
   * gaps. Nothing happens, and no number is used, if the claim is no longer this process's.
   * @returns the `commentarySeq`, or null if the job was not this process's to settle
   */
  async finish(job: ClaimedJob, outcome: JobOutcome): Promise<number | null> {
    const ready = outcome.status === 'ready';
    const [row] = await this.rows<{ sequence: number }>(
      `WITH job AS (
         SELECT id, match_id FROM ball_commentaries
         WHERE id = $1 AND attempts = $2 AND status IN ('pending', 'generating')
         FOR UPDATE
       ), counter AS (
         INSERT INTO commentary_counters AS counters (match_id, last_sequence)
         SELECT match_id, 1 FROM job
         ON CONFLICT (match_id) DO UPDATE SET last_sequence = counters.last_sequence + 1
         RETURNING last_sequence
       )
       UPDATE ball_commentaries jobs
       SET status = $3::commentary_status, sequence = counter.last_sequence,
           commentary_text = $4, provider = $5, model = $6, lease_until = NULL, last_error = $7,
           generated_at = CASE WHEN $3::commentary_status = 'ready' THEN clock_timestamp() END
       FROM counter
       WHERE jobs.id = $1
       RETURNING jobs.sequence`,
      [
        job.id,
        job.attempts,
        outcome.status,
        ready ? outcome.text : null,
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
