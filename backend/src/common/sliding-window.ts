import type { DataSource } from 'typeorm';

/** Tables that hold one array of attempt times for each user. Never anything a client chose. */
export type SlidingWindowTable = 'chat_rate_limits' | 'ask_rate_limits' | 'push_rate_limits';

/**
 * At most `limit` attempts for each user in any window of `seconds`, for all server processes
 * together. The attempts are kept in PostgreSQL, the one service that every process shares, and
 * they are counted against the clock of the database. So a new connection, another tab,
 * another server process or a restart changes nothing.
 *
 * Counting and recording happen in one statement, which locks the user's row: of attempts
 * that arrive at the same moment, exactly as many as the limit allows get through.
 * @returns null if the attempt was recorded, or the seconds until the next one may be
 */
export async function consumeSlidingWindow(
  dataSource: DataSource,
  table: SlidingWindowTable,
  userId: string,
  limit: number,
  seconds: number,
): Promise<number | null> {
  const window = `${seconds} seconds`;
  const recorded = await dataSource.query<unknown[]>(
    `INSERT INTO ${table} AS limits (user_id, attempts)
     VALUES ($1, ARRAY[now()])
     ON CONFLICT (user_id) DO UPDATE
     SET attempts = ARRAY(
       SELECT attempt FROM unnest(limits.attempts) AS attempt
       WHERE attempt > now() - $3::interval ORDER BY attempt
     ) || now()
     WHERE (
       SELECT count(*) FROM unnest(limits.attempts) AS attempt
       WHERE attempt > now() - $3::interval
     ) < $2
     RETURNING user_id`,
    [userId, limit, window],
  );
  if (recorded.length > 0) return null;
  // Until the oldest attempt in the window has left it.
  const [row] = await dataSource.query<{ seconds: number | null }[]>(
    `SELECT ceil(extract(epoch FROM min(attempt) + $2::interval - now()))::integer AS seconds
     FROM ${table}, unnest(attempts) AS attempt
     WHERE user_id = $1 AND attempt > now() - $2::interval`,
    [userId, window],
  );
  return Math.max(1, row?.seconds ?? 1);
}
