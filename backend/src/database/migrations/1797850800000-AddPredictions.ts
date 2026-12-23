import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Predictions of the runs in an over, and the events that live connections report about
 * them. Both are only written while the row of the match is locked.
 */
export class AddPredictions1797850800000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TYPE runs_bucket AS ENUM ('0-5', '6-10', '11+')`);
    await queryRunner.query(
      `CREATE TYPE prediction_status AS ENUM ('submitted', 'locked', 'scored', 'void')`,
    );

    await queryRunner.query(`
      CREATE TABLE predictions (
        id uuid NOT NULL DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL,
        match_id text NOT NULL,
        -- The innings is known by its number before it begins, and by its row after that.
        round integer NOT NULL,
        innings_number smallint NOT NULL,
        innings_id uuid,
        -- Counted from 0, as in balls.
        over_number smallint NOT NULL,
        predicted_bucket runs_bucket NOT NULL,
        status prediction_status NOT NULL DEFAULT 'submitted',
        actual_runs smallint,
        actual_bucket runs_bucket,
        points smallint,
        created_at timestamptz NOT NULL DEFAULT now(),
        scored_at timestamptz,
        CONSTRAINT predictions_pkey PRIMARY KEY (id),
        -- One prediction for each user and over. Also finds the predictions of a user, latest first.
        CONSTRAINT predictions_one_per_user_and_over
          UNIQUE (user_id, match_id, round, innings_number, over_number),
        CONSTRAINT predictions_user_id_fkey FOREIGN KEY (user_id)
          REFERENCES users (id) ON DELETE RESTRICT,
        CONSTRAINT predictions_match_id_fkey FOREIGN KEY (match_id)
          REFERENCES matches (id) ON DELETE CASCADE,
        -- Not a cascade: points must not vanish when somebody tidies up old innings.
        CONSTRAINT predictions_innings_id_match_id_fkey FOREIGN KEY (innings_id, match_id)
          REFERENCES innings (id, match_id),
        CONSTRAINT predictions_round_positive CHECK (round >= 1),
        CONSTRAINT predictions_innings_number_range CHECK (innings_number BETWEEN 1 AND 4),
        CONSTRAINT predictions_over_number_range CHECK (over_number BETWEEN 0 AND 49),
        CONSTRAINT predictions_started_has_innings
          CHECK (status = 'submitted' OR innings_id IS NOT NULL),
        CONSTRAINT predictions_actual_runs_not_negative CHECK (actual_runs >= 0),
        -- A result is there completely or not at all.
        CONSTRAINT predictions_result_complete
          CHECK (num_nonnulls(actual_runs, actual_bucket, points, scored_at)
            = CASE WHEN status = 'scored' THEN 4 ELSE 0 END),
        CONSTRAINT predictions_bucket_matches_runs
          CHECK (actual_bucket = CASE
            WHEN actual_runs <= 5 THEN '0-5'::runs_bucket
            WHEN actual_runs <= 10 THEN '6-10'::runs_bucket
            ELSE '11+'::runs_bucket END),
        -- The scoring rule. The middle bucket is next to both others.
        CONSTRAINT predictions_points_follow_rule
          CHECK (points = CASE
            WHEN actual_bucket = predicted_bucket THEN 10
            WHEN actual_bucket = '6-10' OR predicted_bucket = '6-10' THEN 3
            ELSE 0 END)
      )
    `);
    // Locking and scoring one over, however many predictions have been scored before.
    await queryRunner.query(`
      CREATE INDEX predictions_pending_idx
        ON predictions (match_id, round, innings_number, over_number)
        WHERE status IN ('submitted', 'locked')
    `);
    // Holds everything the leaderboard adds up, so the table itself is not read for it.
    await queryRunner.query(`
      CREATE INDEX predictions_leaderboard_idx
        ON predictions (match_id, user_id, points) WHERE status = 'scored'
    `);

    await queryRunner.query(
      `CREATE TYPE prediction_event_type AS ENUM ('submitted', 'locked', 'scored', 'void')`,
    );
    await queryRunner.query(`
      CREATE TABLE prediction_events (
        -- Rises in the order of the commits, because the match is locked until then.
        id bigint GENERATED ALWAYS AS IDENTITY,
        match_id text NOT NULL,
        type prediction_event_type NOT NULL,
        round integer NOT NULL,
        innings_number smallint NOT NULL,
        over_number smallint NOT NULL,
        -- Whom the event is for. NULL means everybody.
        user_id uuid,
        actual_runs smallint,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT prediction_events_pkey PRIMARY KEY (id),
        CONSTRAINT prediction_events_match_id_fkey FOREIGN KEY (match_id)
          REFERENCES matches (id) ON DELETE CASCADE,
        CONSTRAINT prediction_events_user_id_fkey FOREIGN KEY (user_id)
          REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT prediction_events_submitted_has_user
          CHECK ((type = 'submitted') = (user_id IS NOT NULL)),
        CONSTRAINT prediction_events_scored_has_runs
          CHECK ((type = 'scored') = (actual_runs IS NOT NULL))
      )
    `);
    // Everything about a match after a given event.
    await queryRunner.query(
      `CREATE INDEX prediction_events_match_id_id_idx ON prediction_events (match_id, id)`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE prediction_events');
    await queryRunner.query('DROP TABLE predictions');
    await queryRunner.query('DROP TYPE prediction_event_type');
    await queryRunner.query('DROP TYPE prediction_status');
    await queryRunner.query('DROP TYPE runs_bucket');
  }
}
