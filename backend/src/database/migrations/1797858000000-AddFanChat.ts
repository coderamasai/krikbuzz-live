import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The fan chat of each match: the messages, a counter that numbers them, and the recent
 * attempts of each user, for the rate limit that all server processes share.
 */
export class AddFanChat1797858000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TYPE chat_moderation_status AS ENUM ('approved', 'blocked')`);

    // One row for each match that has a message. Storing a message locks the row until the
    // commit, so the numbers are given out in the order of the commits. Balls never wait
    // for it: they lock the match, not this.
    await queryRunner.query(`
      CREATE TABLE chat_counters (
        match_id text NOT NULL,
        last_sequence integer NOT NULL DEFAULT 0,
        CONSTRAINT chat_counters_pkey PRIMARY KEY (match_id),
        CONSTRAINT chat_counters_match_id_fkey FOREIGN KEY (match_id)
          REFERENCES matches (id) ON DELETE CASCADE,
        CONSTRAINT chat_counters_last_sequence_not_negative CHECK (last_sequence >= 0)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE chat_messages (
        id uuid NOT NULL DEFAULT gen_random_uuid(),
        match_id text NOT NULL,
        user_id uuid NOT NULL,
        -- Approved messages are numbered from 1 in each match. Blocked ones have no number,
        -- and so can never be listed or sent to anybody.
        sequence integer,
        message_text text NOT NULL,
        moderation_status chat_moderation_status NOT NULL,
        -- The rule that a blocked message broke, as the moderator named it.
        moderation_category text,
        -- Chosen by the client, so that a retry does not post the message twice.
        idempotency_key text,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT chat_messages_pkey PRIMARY KEY (id),
        CONSTRAINT chat_messages_match_id_fkey FOREIGN KEY (match_id)
          REFERENCES matches (id) ON DELETE CASCADE,
        -- The messages of an account go with it.
        CONSTRAINT chat_messages_user_id_fkey FOREIGN KEY (user_id)
          REFERENCES users (id) ON DELETE CASCADE,
        -- Also the index for reading a match's messages in order, in either direction.
        CONSTRAINT chat_messages_match_id_sequence_key UNIQUE (match_id, sequence),
        CONSTRAINT chat_messages_user_id_idempotency_key_key UNIQUE (user_id, idempotency_key),
        CONSTRAINT chat_messages_sequence_positive CHECK (sequence >= 1),
        CONSTRAINT chat_messages_approved_has_sequence
          CHECK ((moderation_status = 'approved') = (sequence IS NOT NULL)),
        CONSTRAINT chat_messages_blocked_has_category
          CHECK ((moderation_status = 'blocked') = (moderation_category IS NOT NULL)),
        CONSTRAINT chat_messages_text_length CHECK (char_length(message_text) BETWEEN 1 AND 280),
        CONSTRAINT chat_messages_text_trimmed CHECK (message_text = btrim(message_text)),
        CONSTRAINT chat_messages_category_length
          CHECK (char_length(moderation_category) BETWEEN 1 AND 40),
        CONSTRAINT chat_messages_idempotency_key_format
          CHECK (idempotency_key ~ '^[A-Za-z0-9_-]{8,64}$')
      )
    `);

    // The times of a user's latest attempts, at most as many as the limit allows.
    await queryRunner.query(`
      CREATE TABLE chat_rate_limits (
        user_id uuid NOT NULL,
        attempts timestamptz[] NOT NULL,
        CONSTRAINT chat_rate_limits_pkey PRIMARY KEY (user_id),
        CONSTRAINT chat_rate_limits_user_id_fkey FOREIGN KEY (user_id)
          REFERENCES users (id) ON DELETE CASCADE
      )
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE chat_rate_limits');
    await queryRunner.query('DROP TABLE chat_messages');
    await queryRunner.query('DROP TABLE chat_counters');
    await queryRunner.query('DROP TYPE chat_moderation_status');
  }
}
