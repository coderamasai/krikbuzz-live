import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Teams, players, matches, innings and balls, and the state of the simulator.
 * `balls` is the source of truth. The totals on `innings` and `last_sequence` on
 * `matches` are written in the same transaction as each ball.
 */
export class CreateMatches1797840000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE player_role AS ENUM ('batter', 'wicket_keeper', 'all_rounder', 'bowler')`,
    );
    await queryRunner.query(`CREATE TYPE match_format AS ENUM ('test', 'odi', 't20')`);
    await queryRunner.query(`CREATE TYPE match_status AS ENUM ('scheduled', 'live', 'completed')`);
    await queryRunner.query(`
      CREATE TYPE wicket_kind AS ENUM
        ('bowled', 'caught', 'lbw', 'run_out', 'stumped', 'hit_wicket')
    `);
    await queryRunner.query(`CREATE TYPE simulation_state AS ENUM ('running', 'stopped')`);

    await queryRunner.query(`
      CREATE TABLE teams (
        id uuid NOT NULL DEFAULT gen_random_uuid(),
        name text NOT NULL,
        code text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT teams_pkey PRIMARY KEY (id),
        CONSTRAINT teams_name_key UNIQUE (name),
        CONSTRAINT teams_code_key UNIQUE (code),
        CONSTRAINT teams_name_length CHECK (char_length(name) BETWEEN 1 AND 60),
        CONSTRAINT teams_code_format CHECK (code ~ '^[A-Z0-9]{2,4}$')
      )
    `);

    await queryRunner.query(`
      CREATE TABLE players (
        id uuid NOT NULL DEFAULT gen_random_uuid(),
        team_id uuid NOT NULL,
        name text NOT NULL,
        role player_role NOT NULL,
        -- The usual place in the batting order, which also makes this one of the eleven.
        batting_position smallint NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT players_pkey PRIMARY KEY (id),
        CONSTRAINT players_team_id_fkey FOREIGN KEY (team_id)
          REFERENCES teams (id) ON DELETE RESTRICT,
        CONSTRAINT players_team_id_name_key UNIQUE (team_id, name),
        CONSTRAINT players_team_id_batting_position_key UNIQUE (team_id, batting_position),
        CONSTRAINT players_name_length CHECK (char_length(name) BETWEEN 1 AND 80),
        CONSTRAINT players_batting_position_range CHECK (batting_position BETWEEN 1 AND 11)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE matches (
        -- Readable, because it is part of the address of the match.
        id text NOT NULL,
        format match_format NOT NULL,
        -- NULL means unlimited overs, as in a Test match.
        overs_per_innings smallint,
        competition text NOT NULL,
        venue text NOT NULL,
        home_team_id uuid NOT NULL,
        away_team_id uuid NOT NULL,
        status match_status NOT NULL DEFAULT 'scheduled',
        starts_at timestamptz,
        -- A simulated match is played again and again. Every playing is one round.
        round integer NOT NULL DEFAULT 1,
        -- The sequence number of the newest ball. Read and raised under a row lock.
        last_sequence integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT matches_pkey PRIMARY KEY (id),
        CONSTRAINT matches_home_team_id_fkey FOREIGN KEY (home_team_id)
          REFERENCES teams (id) ON DELETE RESTRICT,
        CONSTRAINT matches_away_team_id_fkey FOREIGN KEY (away_team_id)
          REFERENCES teams (id) ON DELETE RESTRICT,
        CONSTRAINT matches_id_format
          CHECK (id ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(id) <= 64),
        CONSTRAINT matches_teams_differ CHECK (home_team_id <> away_team_id),
        CONSTRAINT matches_overs_range CHECK (overs_per_innings BETWEEN 1 AND 50),
        CONSTRAINT matches_round_positive CHECK (round >= 1),
        CONSTRAINT matches_last_sequence_not_negative CHECK (last_sequence >= 0),
        CONSTRAINT matches_started_has_start_time
          CHECK (status = 'scheduled' OR starts_at IS NOT NULL)
      )
    `);
    // Lists of live, upcoming and completed matches.
    await queryRunner.query(
      `CREATE INDEX matches_status_starts_at_idx ON matches (status, starts_at)`,
    );

    await queryRunner.query(`
      CREATE TABLE innings (
        id uuid NOT NULL DEFAULT gen_random_uuid(),
        match_id text NOT NULL,
        round integer NOT NULL,
        number smallint NOT NULL,
        batting_team_id uuid NOT NULL,
        -- Runs needed to win, for a chasing side.
        target smallint,
        -- Cached totals, which can always be rebuilt from balls.
        total_runs smallint NOT NULL DEFAULT 0,
        wickets smallint NOT NULL DEFAULT 0,
        legal_balls smallint NOT NULL DEFAULT 0,
        closed_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT innings_pkey PRIMARY KEY (id),
        CONSTRAINT innings_match_id_fkey FOREIGN KEY (match_id)
          REFERENCES matches (id) ON DELETE CASCADE,
        CONSTRAINT innings_batting_team_id_fkey FOREIGN KEY (batting_team_id)
          REFERENCES teams (id) ON DELETE RESTRICT,
        CONSTRAINT innings_match_id_round_number_key UNIQUE (match_id, round, number),
        -- Lets balls prove that their innings belongs to their match.
        CONSTRAINT innings_id_match_id_key UNIQUE (id, match_id),
        CONSTRAINT innings_round_positive CHECK (round >= 1),
        CONSTRAINT innings_number_range CHECK (number BETWEEN 1 AND 4),
        CONSTRAINT innings_target_only_in_chase
          CHECK (target IS NULL OR (target > 0 AND number > 1)),
        CONSTRAINT innings_total_runs_not_negative CHECK (total_runs >= 0),
        CONSTRAINT innings_wickets_range CHECK (wickets BETWEEN 0 AND 10),
        CONSTRAINT innings_legal_balls_not_negative CHECK (legal_balls >= 0)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE balls (
        match_id text NOT NULL,
        sequence integer NOT NULL,
        innings_id uuid NOT NULL,
        over_number smallint NOT NULL,
        -- The legal ball this delivery was meant to be. The same again after a wide or no-ball.
        ball_in_over smallint NOT NULL,
        striker_id uuid NOT NULL,
        non_striker_id uuid NOT NULL,
        bowler_id uuid NOT NULL,
        runs_off_bat smallint NOT NULL DEFAULT 0,
        wides smallint NOT NULL DEFAULT 0,
        no_balls smallint NOT NULL DEFAULT 0,
        byes smallint NOT NULL DEFAULT 0,
        leg_byes smallint NOT NULL DEFAULT 0,
        boundary boolean NOT NULL DEFAULT false,
        wicket wicket_kind,
        dismissed_player_id uuid,
        fielder_id uuid,
        commentary text,
        bowled_at timestamptz NOT NULL DEFAULT now(),
        -- Makes a duplicate sequence number impossible, and serves "everything after N" in order.
        CONSTRAINT balls_pkey PRIMARY KEY (match_id, sequence),
        CONSTRAINT balls_innings_id_match_id_fkey FOREIGN KEY (innings_id, match_id)
          REFERENCES innings (id, match_id) ON DELETE CASCADE,
        CONSTRAINT balls_striker_id_fkey FOREIGN KEY (striker_id)
          REFERENCES players (id) ON DELETE RESTRICT,
        CONSTRAINT balls_non_striker_id_fkey FOREIGN KEY (non_striker_id)
          REFERENCES players (id) ON DELETE RESTRICT,
        CONSTRAINT balls_bowler_id_fkey FOREIGN KEY (bowler_id)
          REFERENCES players (id) ON DELETE RESTRICT,
        CONSTRAINT balls_dismissed_player_id_fkey FOREIGN KEY (dismissed_player_id)
          REFERENCES players (id) ON DELETE RESTRICT,
        CONSTRAINT balls_fielder_id_fkey FOREIGN KEY (fielder_id)
          REFERENCES players (id) ON DELETE RESTRICT,
        CONSTRAINT balls_sequence_positive CHECK (sequence > 0),
        CONSTRAINT balls_over_number_not_negative CHECK (over_number >= 0),
        CONSTRAINT balls_ball_in_over_range CHECK (ball_in_over BETWEEN 1 AND 6),
        CONSTRAINT balls_runs_not_negative
          CHECK (runs_off_bat >= 0 AND wides >= 0 AND byes >= 0 AND leg_byes >= 0),
        CONSTRAINT balls_no_balls_range CHECK (no_balls IN (0, 1)),
        CONSTRAINT balls_wide_has_no_other_runs
          CHECK (wides = 0 OR runs_off_bat + no_balls + byes + leg_byes = 0),
        CONSTRAINT balls_one_source_of_runs
          CHECK (num_nonnulls(nullif(runs_off_bat, 0), nullif(byes, 0), nullif(leg_byes, 0)) <= 1),
        CONSTRAINT balls_batters_differ CHECK (striker_id <> non_striker_id),
        CONSTRAINT balls_wicket_has_batter
          CHECK ((wicket IS NULL) = (dismissed_player_id IS NULL)),
        CONSTRAINT balls_dismissed_was_batting
          CHECK (dismissed_player_id IN (striker_id, non_striker_id)),
        CONSTRAINT balls_fielder_needs_wicket
          CHECK (fielder_id IS NULL
            OR (wicket IS NOT NULL AND wicket IN ('caught', 'stumped', 'run_out'))),
        CONSTRAINT balls_commentary_length CHECK (char_length(commentary) BETWEEN 1 AND 500)
      )
    `);
    // Rebuilding one innings, in the order it was bowled.
    await queryRunner.query(
      `CREATE INDEX balls_innings_id_sequence_idx ON balls (innings_id, sequence)`,
    );

    await queryRunner.query(`
      CREATE TABLE match_simulations (
        match_id text NOT NULL,
        -- What the administrator asked for. Survives a restart of the server.
        state simulation_state NOT NULL DEFAULT 'stopped',
        -- The one server process that may bowl, and until when.
        lease_owner uuid,
        lease_expires_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT match_simulations_pkey PRIMARY KEY (match_id),
        CONSTRAINT match_simulations_match_id_fkey FOREIGN KEY (match_id)
          REFERENCES matches (id) ON DELETE CASCADE,
        CONSTRAINT match_simulations_lease_complete
          CHECK ((lease_owner IS NULL) = (lease_expires_at IS NULL)),
        CONSTRAINT match_simulations_stopped_has_no_lease
          CHECK (state = 'running' OR lease_owner IS NULL)
      )
    `);

    for (const table of ['teams', 'players', 'matches', 'innings', 'match_simulations']) {
      await queryRunner.query(`
        CREATE TRIGGER ${table}_set_updated_at BEFORE UPDATE ON ${table}
        FOR EACH ROW EXECUTE FUNCTION set_updated_at()
      `);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['match_simulations', 'balls', 'innings', 'matches', 'players', 'teams']) {
      await queryRunner.query(`DROP TABLE ${table}`);
    }
    for (const type of [
      'simulation_state',
      'wicket_kind',
      'match_status',
      'match_format',
      'player_role',
    ]) {
      await queryRunner.query(`DROP TYPE ${type}`);
    }
  }
}
