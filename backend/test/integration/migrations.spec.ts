import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { DataSource } from 'typeorm';
import { createDataSourceOptions } from '../../src/database/data-source-options.js';
import { migrations } from '../../src/database/migrations/index.js';
import { getTestDatabaseUrl } from './test-database.js';

describe('migrations on PostgreSQL', () => {
  let dataSource: DataSource;

  const revertAll = async () => {
    const migrationsTable = await dataSource.query<unknown[]>(
      `SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'migrations'`,
    );
    if (migrationsTable.length === 0) return;
    const rows = await dataSource.query<unknown[]>('SELECT 1 FROM migrations');
    for (let remaining = rows.length; remaining > 0; remaining -= 1) {
      await dataSource.undoLastMigration();
    }
  };

  /** Names of our own tables, enum types and functions that exist right now. */
  const existingObjects = async () => {
    const rows = await dataSource.query<{ name: string }[]>(`
      SELECT tablename AS name FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> 'migrations'
      UNION ALL
      SELECT typname FROM pg_type
      WHERE typnamespace = 'public'::regnamespace AND typtype = 'e'
      UNION ALL
      SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace
      ORDER BY name`);
    return rows.map(({ name }) => name);
  };

  beforeAll(async () => {
    dataSource = new DataSource(
      createDataSourceOptions({ DATABASE_URL: getTestDatabaseUrl(), DATABASE_SSL: false }),
    );
    await dataSource.initialize();
    await revertAll();
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  it('applies every migration, and is a no-op the second time', async () => {
    const first = await dataSource.runMigrations();
    const second = await dataSource.runMigrations();

    expect(first.map((migration) => migration.name)).toEqual(migrations.map(({ name }) => name));
    expect(second).toEqual([]);
    expect(await existingObjects()).toEqual([
      'ask_rate_limits',
      'ball_commentaries',
      'balls',
      'chat_counters',
      'chat_messages',
      'chat_moderation_status',
      'chat_rate_limits',
      'commentary_counters',
      'commentary_status',
      'innings',
      'innings_summaries',
      'innings_summary_status',
      'match_format',
      'match_simulations',
      'match_status',
      'matches',
      'player_role',
      'players',
      'prediction_event_type',
      'prediction_events',
      'prediction_status',
      'predictions',
      'push_rate_limits',
      'push_subscriptions',
      'runs_bucket',
      'set_updated_at',
      'simulation_state',
      'summary_counters',
      'teams',
      'user_role',
      'user_status',
      'users',
      'wicket_alert_deliveries',
      'wicket_alert_status',
      'wicket_alerts',
      'wicket_delivery_status',
      'wicket_kind',
    ]);
  });

  it('leaves no difference between the entities and the schema', async () => {
    const { upQueries } = await dataSource.driver.createSchemaBuilder().log();

    expect(upQueries.map(({ query }) => query)).toEqual([]);
  });

  it('refreshes updated_at when a row changes', async () => {
    const queryRunner = dataSource.createQueryRunner();
    // Rolled back below, so the sample table never reaches the pooled connection.
    await queryRunner.startTransaction();
    try {
      await queryRunner.query(
        `CREATE TEMP TABLE sample (id int PRIMARY KEY, updated_at timestamptz NOT NULL)`,
      );
      await queryRunner.query(
        `CREATE TRIGGER sample_updated_at BEFORE UPDATE ON sample
         FOR EACH ROW EXECUTE FUNCTION set_updated_at()`,
      );
      await queryRunner.query(`INSERT INTO sample VALUES (1, '2000-01-01')`);
      await queryRunner.query(`UPDATE sample SET id = 2`);

      const [row] = (await queryRunner.query(
        `SELECT updated_at > now() - interval '1 minute' AS refreshed FROM sample`,
      )) as { refreshed: boolean }[];
      expect(row?.refreshed).toBe(true);
    } finally {
      await queryRunner.rollbackTransaction();
      await queryRunner.release();
    }
  });

  it('keeps the wicket alerts of an earlier version, and sends those that were cut short', async () => {
    const statuses = () =>
      dataSource.query<{ status: string; claimed: boolean }[]>(
        `SELECT status, claimed_at IS NOT NULL AS claimed FROM wicket_alerts ORDER BY ball_sequence`,
      );
    await dataSource.query(`
      WITH side AS (
        SELECT home_team_id AS team_id,
               (array_agg(players.id ORDER BY batting_position)) AS ids
        FROM matches JOIN players ON players.team_id = matches.home_team_id
        WHERE matches.id = 'demo' GROUP BY home_team_id
      ), started AS (
        INSERT INTO innings (match_id, round, number, batting_team_id)
        SELECT 'demo', 1, 1, team_id FROM side RETURNING id
      )
      INSERT INTO balls (match_id, sequence, innings_id, over_number, ball_in_over,
                         striker_id, non_striker_id, bowler_id, wicket, dismissed_player_id)
      SELECT 'demo', ball, started.id, 0, ball, ids[1], ids[2], ids[3], 'bowled', ids[1]
      FROM side, started, generate_series(1, 5) ball`);

    // Back to the AddWicketAlerts migration, with an alert in each of its states.
    await dataSource.undoLastMigration();
    await dataSource.query(`
      INSERT INTO wicket_alerts (match_id, ball_sequence, status, claimed_at, finished_at) VALUES
        ('demo', 1, 'pending', NULL, NULL),
        ('demo', 2, 'sending', now(), NULL),
        ('demo', 3, 'sent', now(), now()),
        ('demo', 4, 'expired', now(), now()),
        ('demo', 5, 'skipped', NULL, now())`);

    await dataSource.runMigrations();
    expect(await statuses()).toEqual([
      { status: 'pending', claimed: false },
      { status: 'pending', claimed: false },
      { status: 'sent', claimed: true },
      { status: 'expired', claimed: true },
      { status: 'skipped', claimed: false },
    ]);

    // And back again, with the states that only the new version has.
    await dataSource.query(
      `UPDATE wicket_alerts SET status = 'failed', finished_at = now() WHERE ball_sequence = 1`,
    );
    await dataSource.query(
      `UPDATE wicket_alerts SET status = 'sending', claimed_at = now(), message = '{}'
       WHERE ball_sequence = 2`,
    );
    await dataSource.undoLastMigration();
    expect((await statuses()).map(({ status }) => status)).toEqual([
      'expired',
      'sending',
      'sent',
      'expired',
      'skipped',
    ]);
    // The schema is again the one that AddWicketAlerts makes, so it can be applied again.
    await dataSource.runMigrations();
    const { upQueries } = await dataSource.driver.createSchemaBuilder().log();
    expect(upQueries).toEqual([]);
  });

  it('reverts cleanly', async () => {
    await revertAll();

    expect(await existingObjects()).toEqual([]);
    expect(await dataSource.query('SELECT * FROM migrations')).toEqual([]);
  });
});
