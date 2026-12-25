import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Wicket alerts that survive a crash and a failing push service.
 *
 * Until now an alert was one row for all browsers, so after a crash nobody could tell which of
 * them had it, and it was given up. `wicket_alert_deliveries` has one row for each browser and
 * wicket: it stays `pending` until the push service has taken the message, and is tried again
 * after a failure, or after its process has died. Its key is the wicket and the browser, so a
 * browser can never have two deliveries of one wicket.
 *
 * `wicket_alerts` stays what the scorer writes with the ball. `sending` now means that it has
 * been handed out to the browsers, with the `message` that every attempt sends unchanged.
 */
export class AddWicketAlertDeliveries1798200000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    // The new value may not be used before the commit, so no statement below names it.
    await queryRunner.query(`ALTER TYPE wicket_alert_status ADD VALUE 'failed'`);
    await queryRunner.query('ALTER TABLE wicket_alerts ADD COLUMN message text');
    // Alerts that the version before was sending: handed out again, one row for each browser.
    await queryRunner.query(
      `UPDATE wicket_alerts SET status = 'pending', claimed_at = NULL WHERE status = 'sending'`,
    );
    await queryRunner.query(`
      ALTER TABLE wicket_alerts
        DROP CONSTRAINT wicket_alerts_finished_has_time,
        ADD CONSTRAINT wicket_alerts_finished_has_time
          CHECK ((status NOT IN ('pending', 'sending')) = (finished_at IS NOT NULL)),
        ADD CONSTRAINT wicket_alerts_sending_has_message
          CHECK (status <> 'sending' OR message IS NOT NULL)
    `);
    await queryRunner.query(`
      CREATE INDEX wicket_alerts_sending_idx ON wicket_alerts (created_at)
        WHERE status = 'sending'
    `);

    await queryRunner.query(
      `CREATE TYPE wicket_delivery_status AS ENUM ('pending', 'sending', 'sent', 'failed', 'expired')`,
    );
    await queryRunner.query(`
      CREATE TABLE wicket_alert_deliveries (
        match_id text NOT NULL,
        ball_sequence integer NOT NULL,
        subscription_id uuid NOT NULL,
        -- pending: waiting for its next attempt. sending: a process has taken it, until
        -- lease_until. sent: the push service has taken the message. failed: refused for good,
        -- or every attempt was used up. expired: too old to be news.
        status wicket_delivery_status NOT NULL DEFAULT 'pending',
        -- Counted when an attempt starts, so one that ends in a crash counts too.
        attempts smallint NOT NULL DEFAULT 0,
        next_attempt_at timestamptz NOT NULL DEFAULT now(),
        lease_until timestamptz,
        -- The kind of the last failure, such as 'HTTP 503'. Never an address.
        last_error text,
        created_at timestamptz NOT NULL DEFAULT now(),
        finished_at timestamptz,
        -- One delivery for each browser and wicket, whatever happens.
        CONSTRAINT wicket_alert_deliveries_pkey
          PRIMARY KEY (match_id, ball_sequence, subscription_id),
        CONSTRAINT wicket_alert_deliveries_alert_fkey FOREIGN KEY (match_id, ball_sequence)
          REFERENCES wicket_alerts (match_id, ball_sequence) ON DELETE CASCADE,
        -- A browser that is taken off gets nothing more, not even what was waiting for it.
        CONSTRAINT wicket_alert_deliveries_subscription_id_fkey FOREIGN KEY (subscription_id)
          REFERENCES push_subscriptions (id) ON DELETE CASCADE,
        CONSTRAINT wicket_alert_deliveries_sending_has_lease
          CHECK ((status = 'sending') = (lease_until IS NOT NULL)),
        CONSTRAINT wicket_alert_deliveries_finished_has_time
          CHECK ((status NOT IN ('pending', 'sending')) = (finished_at IS NOT NULL)),
        CONSTRAINT wicket_alert_deliveries_attempts_counted
          CHECK (attempts >= 0 AND (status NOT IN ('sending', 'sent') OR attempts > 0)),
        CONSTRAINT wicket_alert_deliveries_last_error_length
          CHECK (char_length(last_error) BETWEEN 1 AND 80)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX wicket_alert_deliveries_due_idx ON wicket_alert_deliveries (next_attempt_at)
        WHERE status = 'pending'
    `);
    await queryRunner.query(`
      CREATE INDEX wicket_alert_deliveries_lease_idx ON wicket_alert_deliveries (lease_until)
        WHERE status = 'sending'
    `);
    await queryRunner.query(`
      CREATE INDEX wicket_alert_deliveries_finished_idx ON wicket_alert_deliveries (finished_at)
        WHERE finished_at IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX wicket_alert_deliveries_subscription_id_idx
        ON wicket_alert_deliveries (subscription_id)
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE wicket_alert_deliveries');
    await queryRunner.query('DROP TYPE wicket_delivery_status');

    // An enum value cannot be dropped, so the type is made again, without what depends on it.
    await queryRunner.query('DROP INDEX wicket_alerts_sending_idx');
    await queryRunner.query('DROP INDEX wicket_alerts_pending_idx');
    await queryRunner.query(`
      ALTER TABLE wicket_alerts
        DROP CONSTRAINT wicket_alerts_sending_has_message,
        DROP CONSTRAINT wicket_alerts_finished_has_time,
        DROP CONSTRAINT wicket_alerts_claimed_has_time,
        DROP COLUMN message,
        ALTER COLUMN status DROP DEFAULT
    `);
    await queryRunner.query('ALTER TYPE wicket_alert_status RENAME TO wicket_alert_status_old');
    await queryRunner.query(
      `CREATE TYPE wicket_alert_status AS ENUM ('pending', 'sending', 'sent', 'expired', 'skipped')`,
    );
    await queryRunner.query(`
      ALTER TABLE wicket_alerts ALTER COLUMN status TYPE wicket_alert_status
        USING (CASE WHEN status = 'failed' THEN 'expired' ELSE status::text END)::wicket_alert_status
    `);
    await queryRunner.query('DROP TYPE wicket_alert_status_old');
    await queryRunner.query(`
      ALTER TABLE wicket_alerts
        ALTER COLUMN status SET DEFAULT 'pending',
        ADD CONSTRAINT wicket_alerts_claimed_has_time CHECK (
          (status NOT IN ('sending', 'sent') OR claimed_at IS NOT NULL)
          AND (status NOT IN ('pending', 'skipped') OR claimed_at IS NULL)
        ),
        ADD CONSTRAINT wicket_alerts_finished_has_time
          CHECK ((status IN ('sent', 'expired', 'skipped')) = (finished_at IS NOT NULL))
    `);
    await queryRunner.query(`
      CREATE INDEX wicket_alerts_pending_idx ON wicket_alerts (created_at)
        WHERE status = 'pending'
    `);
  }
}
