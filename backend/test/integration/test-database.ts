import { config } from 'dotenv';
import { ENV_FILE_PATH } from '../../src/config/env-file.js';

/**
 * Returns TEST_DATABASE_URL, or throws: a missing database must fail the run,
 * not skip it. The name check protects real data, because these tests revert
 * migrations.
 */
export function getTestDatabaseUrl(): string {
  config({ path: ENV_FILE_PATH, quiet: true });

  const url = process.env['TEST_DATABASE_URL'];
  if (!url) {
    throw new Error('TEST_DATABASE_URL is not set. See docs/database.md.');
  }
  if (!new URL(url).pathname.endsWith('_test')) {
    throw new Error('TEST_DATABASE_URL must name a database that ends in "_test".');
  }
  return url;
}
