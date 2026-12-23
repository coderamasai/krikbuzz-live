import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The AI summary of every innings that ends: exactly three highlights.
 *
 * `innings_summaries` is both the job and its result, like `ball_commentaries`. Its row is
 * written in the transaction that stores the ball which ends the innings, so an innings that
 * has ended always has exactly one, and one that is still being played never has one. The
 * highlights are written into it later, outside of that transaction.
 */
export class AddInningsSummaries1797955200000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE innings_summary_status AS ENUM ('pending', 'generating', 'ready', 'unavailable')`,
    );

    // Numbers the finished summaries of each match, as commentary_counters numbers lines.
    await queryRunner.query(`
      CREATE TABLE summary_counters (
        match_id text NOT NULL,
        last_sequence integer NOT NULL DEFAULT 0,
        CONSTRAINT summary_counters_pkey PRIMARY KEY (match_id),
        CONSTRAINT summary_counters_match_id_fkey FOREIGN KEY (match_id)
          REFERENCES matches (id) ON DELETE CASCADE,
        CONSTRAINT summary_counters_last_sequence_not_negative CHECK (last_sequence >= 0)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE innings_summaries (
        id uuid NOT NULL DEFAULT gen_random_uuid(),
        match_id text NOT NULL,
        innings_id uuid NOT NULL,
        innings_number smallint NOT NULL,
        -- The ball that ended the innings. A live client is sent the summary only after it.
        last_ball_sequence integer NOT NULL,
        status innings_summary_status NOT NULL DEFAULT 'pending',
        -- Set when the summary is ready or unavailable, from summary_counters.
        sequence integer,
        -- Exactly three {title, description} objects, and only when the summary is ready.
        highlights jsonb,
        provider text,
        model text,
        attempts smallint NOT NULL DEFAULT 0,
        -- When the next attempt may start, after a failure.
        next_attempt_at timestamptz NOT NULL DEFAULT now(),
        -- While a server process is writing the summary. Another one takes over after it.
        lease_until timestamptz,
        -- What kind of failure the last attempt was, in words that are safe to show.
        last_error text,
        created_at timestamptz NOT NULL DEFAULT now(),
        -- When the summary became ready or unavailable.
        completed_at timestamptz,
        CONSTRAINT innings_summaries_pkey PRIMARY KEY (id),
        CONSTRAINT innings_summaries_innings_fkey FOREIGN KEY (innings_id, match_id)
          REFERENCES innings (id, match_id) ON DELETE CASCADE,
        CONSTRAINT innings_summaries_last_ball_fkey FOREIGN KEY (match_id, last_ball_sequence)
          REFERENCES balls (match_id, sequence) ON DELETE CASCADE,
        -- One summary for each innings, however often its job is tried.
        CONSTRAINT innings_summaries_innings_id_key UNIQUE (innings_id),
        CONSTRAINT innings_summaries_match_id_sequence_key UNIQUE (match_id, sequence),
        CONSTRAINT innings_summaries_innings_number_range CHECK (innings_number BETWEEN 1 AND 4),
        CONSTRAINT innings_summaries_sequence_positive CHECK (sequence >= 1),
        CONSTRAINT innings_summaries_finished_has_sequence
          CHECK ((status IN ('ready', 'unavailable')) = (sequence IS NOT NULL)),
        CONSTRAINT innings_summaries_finished_has_time
          CHECK ((status IN ('ready', 'unavailable')) = (completed_at IS NOT NULL)),
        CONSTRAINT innings_summaries_ready_has_highlights
          CHECK ((status = 'ready') = (highlights IS NOT NULL)),
        CONSTRAINT innings_summaries_three_highlights CHECK (
          highlights IS NULL OR (
            jsonb_typeof(highlights) = 'array'
            AND jsonb_array_length(highlights) = 3
            AND NOT jsonb_path_exists(highlights, '$[*] ? (!(
              exists(@.title ? (@.type() == "string" && @ like_regex "^\\\\S.{0,59}$"))
              && exists(@.description ? (@.type() == "string" && @ like_regex "^\\\\S.{0,199}$"))
            ))')
          )
        ),
        CONSTRAINT innings_summaries_ready_has_model
          CHECK (status <> 'ready' OR (provider IS NOT NULL AND model IS NOT NULL)),
        CONSTRAINT innings_summaries_generating_has_lease
          CHECK ((status = 'generating') = (lease_until IS NOT NULL)),
        CONSTRAINT innings_summaries_attempts_not_negative CHECK (attempts >= 0),
        CONSTRAINT innings_summaries_last_error_length
          CHECK (char_length(last_error) BETWEEN 1 AND 80)
      )
    `);
    // The jobs that are waiting. Finished summaries leave the index.
    await queryRunner.query(`
      CREATE INDEX innings_summaries_due_idx ON innings_summaries (next_attempt_at)
        WHERE status IN ('pending', 'generating')
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE innings_summaries');
    await queryRunner.query('DROP TABLE summary_counters');
    await queryRunner.query('DROP TYPE innings_summary_status');
  }
}
