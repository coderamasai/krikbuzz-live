import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { DataSource } from 'typeorm';
import { createDataSourceOptions } from '../../src/database/data-source-options.js';
import { getTestDatabaseUrl } from './test-database.js';

/** Writes with plain SQL, because these rules must hold without the API's help. */
describe('users table', () => {
  let dataSource: DataSource;

  const insert = (values: Partial<Record<'name' | 'email' | 'password_hash' | 'role', string>>) => {
    const row = {
      name: 'Asha',
      email: 'asha@example.com',
      password_hash: '$argon2id$v=19$m=19456,t=2,p=1$c2FsdA$aGFzaA',
      ...values,
    };
    const columns = Object.keys(row);
    return dataSource.query<Record<string, unknown>[]>(
      `INSERT INTO users (${columns.join(', ')})
       VALUES (${columns.map((_, index) => `$${index + 1}`).join(', ')}) RETURNING *`,
      Object.values(row),
    );
  };

  beforeAll(async () => {
    dataSource = new DataSource(
      createDataSourceOptions({ DATABASE_URL: getTestDatabaseUrl(), DATABASE_SSL: false }),
    );
    await dataSource.initialize();
    await dataSource.runMigrations();
    await dataSource.query('TRUNCATE users CASCADE');
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  it('defaults to an active fan with a generated UUID', async () => {
    const [user] = await insert({});

    expect(user).toMatchObject({ role: 'fan', status: 'active' });
    expect(user!['id']).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  });

  it.each([
    ['a duplicate email', { email: 'asha@example.com' }, 'users_email_key'],
    ['an email with capitals', { email: 'New@example.com' }, 'users_email_normalized'],
    ['an empty name', { email: 'a@example.com', name: '' }, 'users_name_length'],
    [
      'a plain-text password',
      { email: 'b@example.com', password_hash: 'hunter2hunter2' },
      'users_password_hash_argon2id',
    ],
    ['an unknown role', { email: 'c@example.com', role: 'owner' }, 'enum user_role'],
  ])('rejects %s', async (_case, values, reason) => {
    await expect(insert(values)).rejects.toThrow(reason);
  });
});
