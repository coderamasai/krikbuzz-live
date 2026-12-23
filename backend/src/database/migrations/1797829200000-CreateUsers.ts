import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * User accounts. The constraints repeat rules that the API enforces, so they
 * also hold for scripts and manual changes.
 */
export class CreateUsers1797829200000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TYPE user_role AS ENUM ('fan', 'admin')`);
    await queryRunner.query(`CREATE TYPE user_status AS ENUM ('active', 'disabled')`);
    await queryRunner.query(`
      CREATE TABLE users (
        id uuid NOT NULL DEFAULT gen_random_uuid(),
        name text NOT NULL,
        email text NOT NULL,
        password_hash text NOT NULL,
        role user_role NOT NULL DEFAULT 'fan',
        status user_status NOT NULL DEFAULT 'active',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT users_pkey PRIMARY KEY (id),
        CONSTRAINT users_email_key UNIQUE (email),
        CONSTRAINT users_email_normalized CHECK (email = lower(btrim(email))),
        CONSTRAINT users_email_length CHECK (char_length(email) BETWEEN 3 AND 254),
        CONSTRAINT users_name_length CHECK (char_length(name) BETWEEN 1 AND 80),
        -- Makes storing a plain-text password impossible, whatever the calling code does.
        CONSTRAINT users_password_hash_argon2id CHECK (password_hash LIKE '$argon2id$%')
      )
    `);
    await queryRunner.query(`
      CREATE TRIGGER users_set_updated_at BEFORE UPDATE ON users
      FOR EACH ROW EXECUTE FUNCTION set_updated_at()
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE users');
    await queryRunner.query('DROP TYPE user_status');
    await queryRunner.query('DROP TYPE user_role');
  }
}
