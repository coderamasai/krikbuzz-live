import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Baseline migration. Adds the trigger function that tables with an
 * `updated_at` column attach, so the timestamp is right for every write,
 * including those made outside TypeORM.
 */
export class InitialDatabaseSetup1797811200000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE FUNCTION set_updated_at() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        NEW.updated_at = now();
        RETURN NEW;
      END;
      $$
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP FUNCTION set_updated_at()');
  }
}
