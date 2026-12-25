import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import type { LoggerService } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import {
  ASK_MODEL,
  COMMENTARY_MODEL,
  SUMMARY_MODEL,
  type LanguageModel,
} from '../../src/ai/language-model.js';
import { configureApp } from '../../src/configure-app.js';
import { ContentModerator } from '../../src/moderation/content-moderator.js';
import { PushSender } from '../../src/push/push-sender.js';
import { FakeLanguageModel } from './fake-language-model.js';
import { FakeModerator } from './fake-moderator.js';
import { FakePushSender } from './fake-push-sender.js';
import { getTestDatabaseUrl } from './test-database.js';

export type TestApp = NestExpressApplication<Server>;

/** Time between two simulated balls in these tests, in milliseconds. */
export const SIMULATOR_INTERVAL_MS = 20;

export interface TestAppOptions {
  logger?: LoggerService;
  /** Keeps what another application of the same test has stored. */
  keepData?: boolean;
  /** Decides about chat messages. A new {@link FakeModerator} by default: tests never call Groq. */
  moderator?: ContentModerator;
  /** Writes ball commentary. A new {@link FakeLanguageModel} by default: tests never call Groq. */
  commentaryModel?: LanguageModel;
  /** Answers what Ask the Match cannot work out itself. A new fake by default, too. */
  askModel?: LanguageModel;
  /** Writes the highlights of innings that end. A new fake by default, too. */
  summaryModel?: LanguageModel;
  /**
   * Sends wicket alerts. A new {@link FakePushSender} by default: tests never call a real push
   * service. Null keeps the one that the VAPID settings of the environment choose.
   */
  pushSender?: PushSender | null;
}

/** Puts the demo match back to the moment before its first ball, without predictions. */
export async function resetDemoMatch(dataSource: DataSource): Promise<void> {
  await dataSource.query(
    `UPDATE match_simulations SET state = 'stopped', lease_owner = NULL, lease_expires_at = NULL`,
  );
  // A test may have taken it away, to have a match that is not played again.
  await dataSource.query(
    `INSERT INTO match_simulations (match_id) VALUES ('demo') ON CONFLICT (match_id) DO NOTHING`,
  );
  await dataSource.query('TRUNCATE prediction_events, predictions');
  await dataSource.query('TRUNCATE chat_messages, chat_counters, chat_rate_limits');
  await dataSource.query('TRUNCATE ball_commentaries, commentary_counters, ask_rate_limits');
  await dataSource.query('TRUNCATE innings_summaries, summary_counters');
  await dataSource.query(
    'TRUNCATE wicket_alert_deliveries, wicket_alerts, push_subscriptions, push_rate_limits',
  );
  await dataSource.query('DELETE FROM innings');
  await dataSource.query(
    `UPDATE matches SET status = 'scheduled', starts_at = NULL, round = 1, last_sequence = 0`,
  );
}

/** Starts the complete application on the test database, migrated, with no users and no balls. */
export async function createTestApp(options: TestAppOptions = {}): Promise<TestApp> {
  process.env['DATABASE_URL'] = getTestDatabaseUrl();
  process.env['DATABASE_SSL'] = 'false';
  process.env['JWT_SECRET'] ??= randomBytes(32).toString('hex');
  process.env['SIMULATOR_INTERVAL_MS'] = String(SIMULATOR_INTERVAL_MS);
  // AppModule validates the environment when it is imported.
  const { AppModule } = await import('../../src/app.module.js');

  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ContentModerator)
    .useValue(options.moderator ?? new FakeModerator())
    .overrideProvider(COMMENTARY_MODEL)
    .useValue(options.commentaryModel ?? new FakeLanguageModel())
    .overrideProvider(ASK_MODEL)
    .useValue(options.askModel ?? new FakeLanguageModel())
    .overrideProvider(SUMMARY_MODEL)
    .useValue(options.summaryModel ?? new FakeLanguageModel());
  if (options.pushSender !== null) {
    builder = builder
      .overrideProvider(PushSender)
      .useValue(options.pushSender ?? new FakePushSender());
  }
  const testingModule = await builder.compile();
  // Before the application starts, because the simulator looks for its tables right away.
  if (!options.keepData) {
    const dataSource = testingModule.get(DataSource);
    await dataSource.runMigrations();
    await resetDemoMatch(dataSource);
    await dataSource.query('DELETE FROM users');
  }
  const app = testingModule.createNestApplication<TestApp>();
  if (options.logger) app.useLogger(options.logger);
  // One trusted proxy, so that tests can act as clients with different addresses.
  configureApp(app, { CORS_ORIGINS: ['http://localhost:5173'], TRUST_PROXY_HOPS: 1 });
  await app.init();
  return app;
}
