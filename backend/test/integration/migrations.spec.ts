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
      'runs_bucket',
      'set_updated_at',
      'simulation_state',
      'summary_counters',
      'teams',
      'user_role',
      'user_status',
      'users',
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

  it('reverts cleanly', async () => {
    await revertAll();

    expect(await existingObjects()).toEqual([]);
    expect(await dataSource.query('SELECT * FROM migrations')).toEqual([]);
  });
});
