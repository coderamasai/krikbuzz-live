import { randomBytes } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';
import { testDatabaseUrl } from './e2e/test-database';

const API_PORT = 4101;
const WEB_PORT = 4174;
const API_URL = `http://localhost:${API_PORT}`;

/**
 * The browser test of the AI innings summaries. An innings has to end for one to be written,
 * so the API bowls a ball every 20 milliseconds here, not every 2.5 seconds. It has servers of
 * its own, and runs after the other browser tests: two servers that simulate the same match
 * would take turns at bowling it. `npm run test:e2e` runs both.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: 'innings-summary.spec.ts',
  forbidOnly: Boolean(process.env['CI']),
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command:
        'npx typeorm migration:run -d dist/database/data-source.js && node test/e2e/api-server.js',
      cwd: '../backend',
      url: `${API_URL}/api/health`,
      env: {
        PORT: String(API_PORT),
        DATABASE_URL: testDatabaseUrl(),
        // On whatever backend/.env says, as in playwright.config.ts.
        AI_COMMENTARY: 'on',
        JWT_SECRET: randomBytes(32).toString('hex'),
        SIMULATOR_INTERVAL_MS: '20',
      },
      timeout: 60_000,
    },
    {
      command: `npx vite preview --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}`,
      env: { API_PROXY_TARGET: API_URL },
      timeout: 30_000,
    },
  ],
});
