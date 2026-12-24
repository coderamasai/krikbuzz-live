import baseConfig from './jest.config.js';

/**
 * Tests against a real Redis server, which they start themselves from REDIS_SERVER, and a real
 * PostgreSQL database, given by TEST_DATABASE_URL.
 */
export default {
  ...baseConfig,
  testMatch: ['<rootDir>/test/redis/*.spec.ts'],
  // Commentary is on whatever backend/.env says: see the file.
  setupFiles: ['<rootDir>/test/commentary-on.ts'],
  testTimeout: 60_000,
};
