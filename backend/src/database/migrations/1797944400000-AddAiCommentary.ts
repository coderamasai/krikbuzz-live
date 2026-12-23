import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * AI commentary for every ball, and the rate limit of Ask the Match.
 *
 * `ball_commentaries` is both the job and its result. Its row is written in the transaction
 * that stores the ball, so a committed ball always has exactly one, and a ball that was rolled
 * back never has one. The AI line is written into it later, outside that transaction.
 */
export class AddAiCommentary1797944400000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE commentary_status AS ENUM ('pending', 'generating', 'ready', 'unavailable')`,
    );

    // Numbers the finished lines of each match, as chat_counters numbers chat messages: the row
    // stays locked until the commit, so the numbers become visible in order and without gaps.
    await queryRunner.query(`
      CREATE TABLE commentary_counters (
        match_id text NOT NULL,
        last_sequence integer NOT NULL DEFAULT 0,
        CONSTRAINT commentary_counters_pkey PRIMARY KEY (match_id),
        CONSTRAINT commentary_counters_match_id_fkey FOREIGN KEY (match_id)
          REFERENCES matches (id) ON DELETE CASCADE,
        CONSTRAINT commentary_counters_last_sequence_not_negative CHECK (last_sequence >= 0)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE ball_commentaries (
        id uuid NOT NULL DEFAULT gen_random_uuid(),
        match_id text NOT NULL,
        ball_sequence integer NOT NULL,
        innings_number smallint NOT NULL,
        status commentary_status NOT NULL DEFAULT 'pending',
        -- Set when the line is ready or unavailable, from commentary_counters. Not the number
        -- of the ball: lines are finished in their own order.
        sequence integer,
        commentary_text text,
        provider text,
        model text,
        attempts smallint NOT NULL DEFAULT 0,
        -- When the next attempt may start, after a failure.
        next_attempt_at timestamptz NOT NULL DEFAULT now(),
        -- While a server process is writing the line. Another one takes over after it.
        lease_until timestamptz,
        -- What kind of failure the last attempt was, in words that are safe to show.
        last_error text,
        created_at timestamptz NOT NULL DEFAULT now(),
        generated_at timestamptz,
        CONSTRAINT ball_commentaries_pkey PRIMARY KEY (id),
        CONSTRAINT ball_commentaries_ball_fkey FOREIGN KEY (match_id, ball_sequence)
          REFERENCES balls (match_id, sequence) ON DELETE CASCADE,
        -- One line for each ball, however often a job is tried.
        CONSTRAINT ball_commentaries_match_id_ball_sequence_key UNIQUE (match_id, ball_sequence),
        CONSTRAINT ball_commentaries_match_id_sequence_key UNIQUE (match_id, sequence),
        CONSTRAINT ball_commentaries_innings_number_range CHECK (innings_number BETWEEN 1 AND 4),
        CONSTRAINT ball_commentaries_sequence_positive CHECK (sequence >= 1),
        CONSTRAINT ball_commentaries_finished_has_sequence
          CHECK ((status IN ('ready', 'unavailable')) = (sequence IS NOT NULL)),
        CONSTRAINT ball_commentaries_ready_has_text
          CHECK ((status = 'ready') = (commentary_text IS NOT NULL)),
        CONSTRAINT ball_commentaries_ready_has_time
          CHECK ((status = 'ready') = (generated_at IS NOT NULL)),
        CONSTRAINT ball_commentaries_ready_has_model
          CHECK (status <> 'ready' OR (provider IS NOT NULL AND model IS NOT NULL)),
        CONSTRAINT ball_commentaries_generating_has_lease
          CHECK ((status = 'generating') = (lease_until IS NOT NULL)),
        CONSTRAINT ball_commentaries_text_length
          CHECK (char_length(commentary_text) BETWEEN 1 AND 160),
        CONSTRAINT ball_commentaries_attempts_not_negative CHECK (attempts >= 0),
        CONSTRAINT ball_commentaries_last_error_length CHECK (char_length(last_error) BETWEEN 1 AND 80)
      )
    `);
    // The jobs that are waiting, oldest first. Finished lines leave the index.
    await queryRunner.query(`
      CREATE INDEX ball_commentaries_due_idx ON ball_commentaries (next_attempt_at)
        WHERE status IN ('pending', 'generating')
    `);

    // The times of a user's latest questions, as chat_rate_limits keeps chat messages.
    await queryRunner.query(`
      CREATE TABLE ask_rate_limits (
        user_id uuid NOT NULL,
        attempts timestamptz[] NOT NULL,
        CONSTRAINT ask_rate_limits_pkey PRIMARY KEY (user_id),
        CONSTRAINT ask_rate_limits_user_id_fkey FOREIGN KEY (user_id)
          REFERENCES users (id) ON DELETE CASCADE
      )
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE ask_rate_limits');
    await queryRunner.query('DROP TABLE ball_commentaries');
    await queryRunner.query('DROP TABLE commentary_counters');
    await queryRunner.query('DROP TYPE commentary_status');
  }
}
