import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const BACKEND_ENV_FILE = new URL('../../backend/.env', import.meta.url);

/** The tests create accounts, so they never run on the database used for development. */
export function testDatabaseUrl(): string {
  const url =
    process.env['TEST_DATABASE_URL'] ??
    (existsSync(BACKEND_ENV_FILE)
      ? parseEnv(readFileSync(BACKEND_ENV_FILE, 'utf8'))['TEST_DATABASE_URL']
      : undefined);

  if (!url) throw new Error('TEST_DATABASE_URL is not set. See docs/database.md.');
  if (!new URL(url).pathname.endsWith('_test')) {
    throw new Error('TEST_DATABASE_URL must name a database that ends in "_test".');
  }
  return url;
}
