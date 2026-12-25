import { Logger } from '@nestjs/common';
import type { WicketKind } from '@krikbuzz/shared';
import type { DataSource, EntityManager, QueryResult } from 'typeorm';
import { ProblemLog } from '../common/problem-log.js';
import type { PushTarget } from './push-sender.js';
import type { WicketFacts } from './wicket-alert-message.js';

/** A wicket that waits to be announced: the ball it fell on. */
export interface WicketAlertKey {
  matchId: string;
  sequence: number;
}

/** One alert for one browser. */
export interface DeliveryKey extends WicketAlertKey {
  subscriptionId: string;
}

/** A delivery that this process has taken, until its lease ends. */
export interface ClaimedDelivery extends DeliveryKey {
  /** Which attempt this is; the first is 1. */
  attempt: number;
  target: PushTarget;
  /** The payload: the same for every browser and every attempt. */
  message: string;
}

/** An alert that is over, and how many browsers it reached. */
export interface ClosedAlert extends WicketAlertKey {
  delivered: number;
  failed: number;
}

/**
 * The name of a wicket's notification: the same for every attempt, every server process and
 * every restart. The service worker shows it under this very tag (sw/wicketAlert.ts), so a
 * second copy takes the place of the first instead of standing next to it.
 */
export const wicketNotificationId = ({ matchId, sequence }: WicketAlertKey): string =>
  `wicket-${matchId}-${sequence}`;

const logger = new Logger('WicketAlerts');
const problems = new ProblemLog(logger);
const TASK = 'storing wicket alerts';
/** PostgreSQL's undefined_table and undefined_column: a migration has not been run. */
const MISSING_SCHEMA_CODES: readonly unknown[] = ['42P01', '42703'];
const MISSING_SCHEMA_HINT =
  'The push notification tables are missing or out of date: run `npm run migration:run`. Balls are scored as usual meanwhile.';

/** What to do about a database error, if it is known. */
export const databaseHint = (error: unknown): string | undefined =>
  MISSING_SCHEMA_CODES.includes((error as { code?: unknown } | null)?.code)
    ? MISSING_SCHEMA_HINT
    : undefined;

/**
 * Stores the alert of a wicket in the caller's transaction, the one that stores its ball, if
 * anybody follows the match. The ball's key is the alert's key, so a wicket has one alert at
 * most, whatever happens.
 *
 * Nothing here may cost the ball: the statement runs in a savepoint, and if it fails (say the
 * migration has not been run) only the alert is rolled back, and the ball is stored as usual.
 * @returns whether an alert was stored
 */
export async function enqueueWicketAlert(
  manager: EntityManager,
  alert: WicketAlertKey,
): Promise<boolean> {
  await manager.query('SAVEPOINT wicket_alert');
  try {
    const rows = await manager.query<unknown[]>(
      `INSERT INTO wicket_alerts (match_id, ball_sequence)
       SELECT $1, $2
       WHERE EXISTS (SELECT 1 FROM push_subscriptions WHERE match_id = $1)
       ON CONFLICT (match_id, ball_sequence) DO NOTHING
       RETURNING match_id`,
      [alert.matchId, alert.sequence],
    );
    await manager.query('RELEASE SAVEPOINT wicket_alert');
    problems.worked(TASK);
    return rows.length > 0;
  } catch (error) {
    // Only the alert is undone. If even this fails, the transaction is broken anyway.
    await manager.query('ROLLBACK TO SAVEPOINT wicket_alert');
    problems.failed(TASK, error, databaseHint(error));
    return false;
  }
}

interface DeliveryRow extends PushTarget {
  match_id: string;
  ball_sequence: number;
  subscription_id: string;
  attempts: number;
  message: string;
}

interface FactsRow {
  match_id: string;
  sequence: number;
  wicket: WicketKind;
  dismissed_id: string;
  dismissed_name: string;
  bowler_id: string;
  bowler_name: string;
  fielder_id: string | null;
  fielder_name: string | null;
  team_name: string;
  team_code: string;
  runs: number;
  wickets: number;
  legal_balls: number;
}

/**
 * The wicket alerts and their deliveries in PostgreSQL, which every server process shares.
 *
 * An alert is `pending` until it is handed out: one delivery for each browser that follows the
 * match, stored in one statement with the message. From then on each delivery goes its own way:
 *
 *     pending --claim--> sending --> sent      the push service has taken it
 *        ^                  |------> failed    refused for good, or out of attempts
 *        |--- retry, or its lease ended
 *
 * Nothing is lost when a process dies: what it had taken goes back to `pending` when the lease
 * ends. Two processes never take the same delivery, thanks to `FOR UPDATE SKIP LOCKED`.
 */
export class WicketAlertJobs {
  constructor(private readonly dataSource: DataSource) {}

  /** The oldest alerts that have not been handed out and are still news. */
  async waiting(limit: number, windowSeconds: number): Promise<WicketAlertKey[]> {
    const rows = await this.dataSource.query<{ match_id: string; ball_sequence: number }[]>(
      `SELECT match_id, ball_sequence FROM wicket_alerts
       WHERE status = 'pending' AND created_at > now() - make_interval(secs => $2)
       ORDER BY created_at, ball_sequence
       LIMIT $1`,
      [limit, windowSeconds],
    );
    return rows.map((row) => ({ matchId: row.match_id, sequence: row.ball_sequence }));
  }

  /**
   * The facts of the wicket, from the recorded balls of its innings up to and including it.
   * Null if the ball is gone or took no wicket.
   */
  async facts(alert: WicketAlertKey): Promise<WicketFacts | null> {
    const [row] = await this.dataSource.query<FactsRow[]>(
      `SELECT b.match_id, b.sequence, b.wicket,
              dismissed.id AS dismissed_id, dismissed.name AS dismissed_name,
              bowler.id AS bowler_id, bowler.name AS bowler_name,
              fielder.id AS fielder_id, fielder.name AS fielder_name,
              team.name AS team_name, team.code AS team_code,
              score.runs, score.wickets, score.legal_balls
       FROM balls b
       JOIN innings i ON i.id = b.innings_id
       JOIN teams team ON team.id = i.batting_team_id
       JOIN players dismissed ON dismissed.id = b.dismissed_player_id
       JOIN players bowler ON bowler.id = b.bowler_id
       LEFT JOIN players fielder ON fielder.id = b.fielder_id
       CROSS JOIN LATERAL (
         SELECT sum(p.runs_off_bat + p.wides + p.no_balls + p.byes + p.leg_byes)::integer AS runs,
                count(p.wicket)::integer AS wickets,
                count(*) FILTER (WHERE p.wides = 0 AND p.no_balls = 0)::integer AS legal_balls
         FROM balls p
         WHERE p.match_id = b.match_id AND p.innings_id = b.innings_id
           AND p.sequence <= b.sequence
       ) score
       WHERE b.match_id = $1 AND b.sequence = $2 AND b.wicket IS NOT NULL`,
      [alert.matchId, alert.sequence],
    );
    if (!row) return null;
    return {
      matchId: row.match_id,
      sequence: row.sequence,
      kind: row.wicket,
      dismissed: { id: row.dismissed_id, name: row.dismissed_name },
      bowler: { id: row.bowler_id, name: row.bowler_name },
      fielder:
        row.fielder_id === null || row.fielder_name === null
          ? null
          : { id: row.fielder_id, name: row.fielder_name },
      battingTeam: { name: row.team_name, code: row.team_code },
      runs: row.runs,
      wickets: row.wickets,
      legalBalls: row.legal_balls,
    };
  }

  /**
   * Hands the alert out: one delivery for each browser that followed the match when the wicket
   * fell. One statement, so a crash leaves either all of them or a pending alert; and only a
   * pending alert is handed out, so another process that does the same adds nothing.
   */
  async handOut(alert: WicketAlertKey, message: string): Promise<void> {
    await this.dataSource.query(
      `WITH alert AS (
         UPDATE wicket_alerts SET status = 'sending', claimed_at = now(), message = $3
         WHERE match_id = $1 AND ball_sequence = $2 AND status = 'pending'
         RETURNING match_id, ball_sequence, created_at
       )
       INSERT INTO wicket_alert_deliveries (match_id, ball_sequence, subscription_id)
       SELECT alert.match_id, alert.ball_sequence, subscriptions.id
       FROM alert
       JOIN push_subscriptions subscriptions ON subscriptions.match_id = alert.match_id
       WHERE subscriptions.created_at <= alert.created_at
       FOR KEY SHARE OF subscriptions`,
      [alert.matchId, alert.sequence, message],
    );
  }

  /** There is nothing true to say about this ball, so nobody is told anything. */
  async giveUp(alert: WicketAlertKey): Promise<void> {
    await this.dataSource.query(
      `UPDATE wicket_alerts SET status = 'failed', finished_at = now()
       WHERE match_id = $1 AND ball_sequence = $2 AND status = 'pending'`,
      [alert.matchId, alert.sequence],
    );
  }

  /** For a server without VAPID keys: every waiting alert is skipped. */
  async skipAll(): Promise<void> {
    await this.dataSource.query(
      `UPDATE wicket_alerts SET status = 'skipped', finished_at = now() WHERE status = 'pending'`,
    );
  }

  /** The deliveries that have been due the longest, taken by this process until the lease ends. */
  async claim(limit: number, leaseSeconds: number): Promise<ClaimedDelivery[]> {
    const rows = await this.rows<DeliveryRow>(
      `WITH due AS MATERIALIZED (
         SELECT match_id, ball_sequence, subscription_id FROM wicket_alert_deliveries
         WHERE status = 'pending' AND next_attempt_at <= now()
         ORDER BY next_attempt_at, ball_sequence
         LIMIT $1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE wicket_alert_deliveries deliveries
       SET status = 'sending', attempts = deliveries.attempts + 1,
           lease_until = now() + make_interval(secs => $2)
       FROM due
       JOIN wicket_alerts alerts USING (match_id, ball_sequence)
       JOIN push_subscriptions subscriptions ON subscriptions.id = due.subscription_id
       WHERE deliveries.match_id = due.match_id
         AND deliveries.ball_sequence = due.ball_sequence
         AND deliveries.subscription_id = due.subscription_id
       RETURNING deliveries.match_id, deliveries.ball_sequence, deliveries.subscription_id,
                 deliveries.attempts, alerts.message,
                 subscriptions.endpoint, subscriptions.p256dh, subscriptions.auth`,
      [limit, leaseSeconds],
    );
    return rows.map((row) => ({
      matchId: row.match_id,
      sequence: row.ball_sequence,
      subscriptionId: row.subscription_id,
      attempt: row.attempts,
      target: { endpoint: row.endpoint, p256dh: row.p256dh, auth: row.auth },
      message: row.message,
    }));
  }

  /**
   * The push service has taken the message. True even if the lease has ended meanwhile, so this
   * counts for any delivery that is still open: it saves the browser a second copy.
   */
  async delivered(delivery: DeliveryKey): Promise<void> {
    await this.dataSource.query(
      `UPDATE wicket_alert_deliveries
       SET status = 'sent', finished_at = now(), lease_until = NULL, last_error = NULL
       WHERE match_id = $1 AND ball_sequence = $2 AND subscription_id = $3
         AND status IN ('pending', 'sending')`,
      [delivery.matchId, delivery.sequence, delivery.subscriptionId],
    );
  }

  /** Not taken: due again later. Only if no other process has taken over meanwhile. */
  async retry(delivery: ClaimedDelivery, delaySeconds: number, reason: string): Promise<void> {
    await this.dataSource.query(
      `UPDATE wicket_alert_deliveries
       SET status = 'pending', next_attempt_at = now() + make_interval(secs => $5),
           lease_until = NULL, last_error = left($6, 80)
       WHERE match_id = $1 AND ball_sequence = $2 AND subscription_id = $3
         AND status = 'sending' AND attempts = $4`,
      [
        delivery.matchId,
        delivery.sequence,
        delivery.subscriptionId,
        delivery.attempt,
        delaySeconds,
        reason,
      ],
    );
  }

  /** Never to be taken. Only if no other process has taken over meanwhile. */
  async fail(delivery: ClaimedDelivery, reason: string): Promise<void> {
    await this.dataSource.query(
      `UPDATE wicket_alert_deliveries
       SET status = 'failed', finished_at = now(), lease_until = NULL, last_error = left($5, 80)
       WHERE match_id = $1 AND ball_sequence = $2 AND subscription_id = $3
         AND status = 'sending' AND attempts = $4`,
      [delivery.matchId, delivery.sequence, delivery.subscriptionId, delivery.attempt, reason],
    );
  }

  /** The push service no longer knows the browser: it goes, with all that waits for it. */
  async removeSubscription(delivery: DeliveryKey): Promise<void> {
    await this.dataSource.query(
      `WITH removed AS (DELETE FROM push_subscriptions WHERE id = $3 RETURNING id)
       UPDATE wicket_alerts SET removed = wicket_alerts.removed + 1 FROM removed
       WHERE match_id = $1 AND ball_sequence = $2`,
      [delivery.matchId, delivery.sequence, delivery.subscriptionId],
    );
  }

  /**
   * Frees the deliveries whose lease has ended, because their process died or hung: they are
   * due at once, or failed if that was their last attempt.
   * @returns how many
   */
  async recover(maxAttempts: number): Promise<number> {
    const rows = await this.rows(
      `WITH lapsed AS MATERIALIZED (
         SELECT match_id, ball_sequence, subscription_id, attempts >= $1 AS is_last
         FROM wicket_alert_deliveries
         WHERE status = 'sending' AND lease_until <= now()
         FOR UPDATE SKIP LOCKED
       )
       UPDATE wicket_alert_deliveries deliveries
       SET status = (CASE WHEN is_last THEN 'failed' ELSE 'pending' END)::wicket_delivery_status,
           finished_at = CASE WHEN is_last THEN now() END,
           next_attempt_at = now(), lease_until = NULL, last_error = 'interrupted'
       FROM lapsed
       WHERE deliveries.match_id = lapsed.match_id
         AND deliveries.ball_sequence = lapsed.ball_sequence
         AND deliveries.subscription_id = lapsed.subscription_id
       RETURNING deliveries.match_id`,
      [maxAttempts],
    );
    return rows.length;
  }

  /** Gives up on what is no longer news: whole alerts, and what is left of those handed out. */
  async expire(windowSeconds: number): Promise<void> {
    await this.dataSource.query(
      `UPDATE wicket_alerts SET status = 'expired', finished_at = now()
       WHERE status = 'pending' AND created_at <= now() - make_interval(secs => $1)`,
      [windowSeconds],
    );
    await this.dataSource.query(
      `WITH old AS MATERIALIZED (
         SELECT deliveries.match_id, deliveries.ball_sequence, deliveries.subscription_id
         FROM wicket_alerts alerts
         JOIN wicket_alert_deliveries deliveries USING (match_id, ball_sequence)
         WHERE alerts.status = 'sending' AND deliveries.status = 'pending'
           AND alerts.created_at <= now() - make_interval(secs => $1)
         FOR UPDATE OF deliveries SKIP LOCKED
       )
       UPDATE wicket_alert_deliveries deliveries SET status = 'expired', finished_at = now()
       FROM old
       WHERE deliveries.match_id = old.match_id
         AND deliveries.ball_sequence = old.ball_sequence
         AND deliveries.subscription_id = old.subscription_id`,
      [windowSeconds],
    );
  }

  /**
   * Finishes the alerts that have no open delivery left, and counts what became of them. An
   * alert has `failed` if it reached nobody although somebody was there to be reached.
   */
  async close(): Promise<ClosedAlert[]> {
    const rows = await this.rows<{
      match_id: string;
      ball_sequence: number;
      delivered: number;
      failed: number;
    }>(
      `UPDATE wicket_alerts alerts
       SET status = (CASE WHEN counts.delivered = 0 AND counts.failed > 0 THEN 'failed'
                          ELSE 'sent' END)::wicket_alert_status,
           finished_at = now(), delivered = counts.delivered, failed = counts.failed
       FROM (
         SELECT open.match_id, open.ball_sequence,
                count(*) FILTER (WHERE deliveries.status = 'sent')::integer AS delivered,
                count(*) FILTER (WHERE deliveries.status IN ('failed', 'expired'))::integer AS failed
         FROM wicket_alerts open
         LEFT JOIN wicket_alert_deliveries deliveries USING (match_id, ball_sequence)
         WHERE open.status = 'sending'
         GROUP BY open.match_id, open.ball_sequence
         HAVING count(*) FILTER (WHERE deliveries.status IN ('pending', 'sending')) = 0
       ) counts
       WHERE alerts.match_id = counts.match_id AND alerts.ball_sequence = counts.ball_sequence
         AND alerts.status = 'sending'
       RETURNING alerts.match_id, alerts.ball_sequence, alerts.delivered, alerts.failed`,
    );
    return rows.map((row) => ({
      matchId: row.match_id,
      sequence: row.ball_sequence,
      delivered: row.delivered,
      failed: row.failed,
    }));
  }

  /** Deletes deliveries that finished long ago, once their alert has counted them. */
  async prune(afterSeconds: number): Promise<void> {
    await this.dataSource.query(
      `DELETE FROM wicket_alert_deliveries deliveries USING wicket_alerts alerts
       WHERE deliveries.finished_at < now() - make_interval(secs => $1)
         AND alerts.match_id = deliveries.match_id
         AND alerts.ball_sequence = deliveries.ball_sequence
         AND alerts.finished_at IS NOT NULL`,
      [afterSeconds],
    );
  }

  /** The rows of a statement: for UPDATE and DELETE, `query` gives the count as well. */
  private async rows<T = unknown>(sql: string, parameters: unknown[] = []): Promise<T[]> {
    const runner = this.dataSource.createQueryRunner();
    try {
      const result = (await runner.query(sql, parameters, true)) as QueryResult<T>;
      return result.records;
    } finally {
      await runner.release();
    }
  }
}
