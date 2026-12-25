import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Push notifications for wickets.
 *
 * `push_subscriptions` holds the browsers of signed-in fans that asked for the wickets of a
 * match: the address of the browser's push service and the keys that encrypt each message for
 * it. A fan account is deleted with its subscriptions.
 *
 * `wicket_alerts` is the job of one wicket, like `ball_commentaries` for a line. Its row is
 * written in the transaction that stores the ball, and only for a ball that took a wicket in a
 * match that somebody follows, so a ball that was rolled back never has one. Its key is the
 * ball, so a wicket can never have two alerts, whatever happens.
 */
export class AddWicketAlerts1798156800000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE push_subscriptions (
        id uuid NOT NULL DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL,
        match_id text NOT NULL,
        -- Where the browser's push service takes messages for it. Secret: anyone who has it may
        -- send the browser messages, so it is never logged.
        endpoint text NOT NULL,
        -- The browser's public key and authentication secret, in base64url, which encrypt
        -- every message for it.
        p256dh text NOT NULL,
        auth text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT push_subscriptions_pkey PRIMARY KEY (id),
        CONSTRAINT push_subscriptions_user_id_fkey FOREIGN KEY (user_id)
          REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT push_subscriptions_match_id_fkey FOREIGN KEY (match_id)
          REFERENCES matches (id) ON DELETE CASCADE,
        -- A browser follows a match once, for the fan who asked for it last.
        CONSTRAINT push_subscriptions_match_id_endpoint_key UNIQUE (match_id, endpoint),
        CONSTRAINT push_subscriptions_endpoint_https
          CHECK (endpoint LIKE 'https://%' AND char_length(endpoint) <= 1000),
        CONSTRAINT push_subscriptions_p256dh_format CHECK (p256dh ~ '^B[A-Za-z0-9_-]{86}$'),
        CONSTRAINT push_subscriptions_auth_format CHECK (auth ~ '^[A-Za-z0-9_-]{22}$')
      )
    `);
    await queryRunner.query(
      `CREATE INDEX push_subscriptions_user_id_idx ON push_subscriptions (user_id)`,
    );
    await queryRunner.query(`
      CREATE TRIGGER push_subscriptions_set_updated_at BEFORE UPDATE ON push_subscriptions
      FOR EACH ROW EXECUTE FUNCTION set_updated_at()
    `);

    await queryRunner.query(
      `CREATE TYPE wicket_alert_status AS ENUM ('pending', 'sending', 'sent', 'expired', 'skipped')`,
    );
    await queryRunner.query(`
      CREATE TABLE wicket_alerts (
        match_id text NOT NULL,
        ball_sequence integer NOT NULL,
        -- pending: waiting to be sent. sending: a server process has taken it. sent: done.
        -- expired: too late to be news, or its process died while sending, and it is not
        -- sent again, so that nobody gets it twice. skipped: the server has no VAPID keys.
        status wicket_alert_status NOT NULL DEFAULT 'pending',
        created_at timestamptz NOT NULL DEFAULT now(),
        claimed_at timestamptz,
        finished_at timestamptz,
        -- How the subscriptions of the match took it.
        delivered integer NOT NULL DEFAULT 0,
        failed integer NOT NULL DEFAULT 0,
        -- Subscriptions that the push service no longer knows, deleted for that.
        removed integer NOT NULL DEFAULT 0,
        CONSTRAINT wicket_alerts_pkey PRIMARY KEY (match_id, ball_sequence),
        CONSTRAINT wicket_alerts_ball_fkey FOREIGN KEY (match_id, ball_sequence)
          REFERENCES balls (match_id, sequence) ON DELETE CASCADE,
        -- An alert that expired while it was being sent keeps the time it was claimed.
        CONSTRAINT wicket_alerts_claimed_has_time CHECK (
          (status NOT IN ('sending', 'sent') OR claimed_at IS NOT NULL)
          AND (status NOT IN ('pending', 'skipped') OR claimed_at IS NULL)
        ),
        CONSTRAINT wicket_alerts_finished_has_time
          CHECK ((status IN ('sent', 'expired', 'skipped')) = (finished_at IS NOT NULL)),
        CONSTRAINT wicket_alerts_counts_not_negative
          CHECK (delivered >= 0 AND failed >= 0 AND removed >= 0)
      )
    `);
    // The alerts that are waiting. Finished ones leave the index.
    await queryRunner.query(`
      CREATE INDEX wicket_alerts_pending_idx ON wicket_alerts (created_at)
        WHERE status = 'pending'
    `);

    // Subscribing and unsubscribing of each user, as chat_rate_limits counts messages.
    await queryRunner.query(`
      CREATE TABLE push_rate_limits (
        user_id uuid NOT NULL,
        attempts timestamptz[] NOT NULL,
        CONSTRAINT push_rate_limits_pkey PRIMARY KEY (user_id),
        CONSTRAINT push_rate_limits_user_id_fkey FOREIGN KEY (user_id)
          REFERENCES users (id) ON DELETE CASCADE
      )
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE push_rate_limits');
    await queryRunner.query('DROP TABLE wicket_alerts');
    await queryRunner.query('DROP TYPE wicket_alert_status');
    await queryRunner.query('DROP TABLE push_subscriptions');
  }
}
