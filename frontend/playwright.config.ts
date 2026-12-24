import { randomBytes } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';
import { testDatabaseUrl } from './e2e/test-database';

const API_PORT = 4100;
const WEB_PORT = 4173;
const API_URL = `http://localhost:${API_PORT}`;

/** Runs the production builds of both applications together. */
export default defineConfig({
  testDir: './e2e',
  // Needs a faster simulator, and servers of its own: see playwright.summary.config.ts.
  testIgnore: 'innings-summary.spec.ts',
  forbidOnly: Boolean(process.env['CI']),
  reporter: 'list',
  use: { baseURL: `http://localhost:${WEB_PORT}`, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    {
      name: 'mobile',
      use: { ...devices['Pixel 7'] },
      // There is one demo match, and two administrators would stop each other's.
      testIgnore: ['simulator.spec.ts', 'innings-summary.spec.ts'],
    },
  ],
  webServer: [
    {
      // The production build, with a moderator that decides by marker words in place of Groq.
      command:
        'npx typeorm migration:run -d dist/database/data-source.js && node test/e2e/api-server.js',
      cwd: '../backend',
      url: `${API_URL}/api/health`,
      env: {
        PORT: String(API_PORT),
        DATABASE_URL: testDatabaseUrl(),
        // On whatever backend/.env says: the browser tests check the commentary lines.
        AI_COMMENTARY: 'on',
        // A throwaway signing key, so the tests need no real secret.
        JWT_SECRET: randomBytes(32).toString('hex'),
      },
      timeout: 60_000,
    },
    {
      command: 'npm run preview',
      url: `http://localhost:${WEB_PORT}`,
      env: { API_PROXY_TARGET: API_URL },
      timeout: 30_000,
    },
  ],
});
