import type { DataSourceOptions } from 'typeorm';
import { AskRateLimit } from '../ask/ask-rate-limit.entity.js';
import { ChatCounter } from '../chat/chat-counter.entity.js';
import { ChatMessage } from '../chat/chat-message.entity.js';
import { ChatRateLimit } from '../chat/chat-rate-limit.entity.js';
import { BallCommentary } from '../commentary/ball-commentary.entity.js';
import { CommentaryCounter } from '../commentary/commentary-counter.entity.js';
import type { DatabaseEnv } from '../config/env.js';
import { Ball } from '../matches/ball.entity.js';
import { Innings } from '../matches/innings.entity.js';
import { MatchSimulation } from '../matches/match-simulation.entity.js';
import { Match } from '../matches/match.entity.js';
import { Player } from '../matches/player.entity.js';
import { Team } from '../matches/team.entity.js';
import { PredictionEvent } from '../predictions/prediction-event.entity.js';
import { Prediction } from '../predictions/prediction.entity.js';
import { PushRateLimit } from '../push/push-rate-limit.entity.js';
import { PushSubscriptionRecord } from '../push/push-subscription.entity.js';
import { WicketAlertDelivery } from '../push/wicket-alert-delivery.entity.js';
import { WicketAlert } from '../push/wicket-alert.entity.js';
import { InningsSummaryRecord } from '../summaries/innings-summary.entity.js';
import { SummaryCounter } from '../summaries/summary-counter.entity.js';
import { User } from '../users/user.entity.js';
import { migrations } from './migrations/index.js';

/**
 * The single definition of the database connection, used by both the running
 * application and the TypeORM CLI so that the two cannot drift apart.
 */
export function createDataSourceOptions(env: DatabaseEnv): DataSourceOptions {
  return {
    type: 'postgres',
    url: env.DATABASE_URL,
    ssl: env.DATABASE_SSL,
    applicationName: 'krikbuzz-live',
    connectTimeoutMS: 5_000,
    entities: [
      User,
      Team,
      Player,
      Match,
      Innings,
      Ball,
      MatchSimulation,
      Prediction,
      PredictionEvent,
      ChatCounter,
      ChatMessage,
      ChatRateLimit,
      BallCommentary,
      CommentaryCounter,
      InningsSummaryRecord,
      SummaryCounter,
      AskRateLimit,
      PushSubscriptionRecord,
      WicketAlert,
      WicketAlertDelivery,
      PushRateLimit,
    ],
    migrations,
    // Built into PostgreSQL 13 and later, so no extension has to be installed.
    uuidExtension: 'pgcrypto',
    installExtensions: false,
    // The schema changes only through reviewed migrations, run as an explicit step.
    synchronize: false,
    migrationsRun: false,
  };
}
