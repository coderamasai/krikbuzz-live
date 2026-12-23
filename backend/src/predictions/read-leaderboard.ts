import {
  PREDICTION_POINTS,
  type LeaderboardEntry,
  type PageQuery,
  type Standing,
} from '@krikbuzz/shared';
import type { EntityManager } from 'typeorm';

/**
 * The rank depends on the points alone, so equal points mean an equal rank. Within a rank,
 * more correct predictions come first, then fewer predictions, and the ID decides what is
 * left. That gives every user a fixed place, so no page repeats or leaves out anybody.
 */
const LEADERBOARD = `
  WITH totals AS (
    SELECT user_id,
           sum(points)::int AS points,
           (count(*) FILTER (WHERE points = $2))::int AS correct,
           count(*)::int AS predictions
    FROM predictions
    WHERE match_id = $1 AND status = 'scored'
    GROUP BY user_id
  ), ranking AS (
    SELECT totals.*, users.name,
           (rank() OVER (ORDER BY points DESC))::int AS rank,
           row_number() OVER
             (ORDER BY points DESC, correct DESC, predictions ASC, user_id ASC) AS place
    FROM totals
    JOIN users ON users.id = totals.user_id AND users.status = 'active'
  ), selected AS (
    SELECT place, place > $3 AND place <= $3 + $4 AS on_page, user_id = ANY($5::uuid[]) AS asked_for,
           json_build_object(
             'rank', rank,
             'user', json_build_object('id', user_id, 'name', name),
             'totalPoints', points,
             'correctPredictions', correct,
             'totalPredictions', predictions
           ) AS entry
    FROM ranking
    WHERE (place > $3 AND place <= $3 + $4) OR user_id = ANY($5::uuid[])
  )
  SELECT (SELECT count(*)::int FROM ranking) AS total,
         coalesce(json_agg(entry ORDER BY place) FILTER (WHERE on_page), '[]') AS entries,
         coalesce(json_agg(entry) FILTER (WHERE asked_for), '[]') AS asked_for
  FROM selected
`;

export interface Ranking {
  total: number;
  entries: LeaderboardEntry[];
  /** By user ID. Users without a scored prediction are left out. */
  standings: Map<string, Standing>;
}

/**
 * Adds up and ranks the scored predictions of a match in one query.
 * @param userIds whose standing is wanted, on whichever page it is
 */
export async function readLeaderboard(
  manager: EntityManager,
  matchId: string,
  { limit, offset }: PageQuery,
  userIds: readonly string[] = [],
): Promise<Ranking> {
  const [row] = await manager.query<
    { total: number; entries: LeaderboardEntry[]; asked_for: LeaderboardEntry[] }[]
  >(LEADERBOARD, [matchId, PREDICTION_POINTS.exact, offset, limit, userIds]);
  const { total, entries, asked_for: askedFor } = row!;
  return {
    total,
    entries,
    standings: new Map(askedFor.map(({ user, ...standing }) => [user.id, standing])),
  };
}
