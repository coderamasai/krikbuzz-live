import baseConfig from './jest.config.js';

/** Tests that need a real PostgreSQL database, given by TEST_DATABASE_URL. */
export default {
  ...baseConfig,
  testMatch: ['<rootDir>/test/integration/*.spec.ts'],
  testTimeout: 30_000,
};
