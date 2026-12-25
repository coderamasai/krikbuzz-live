import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AskModule } from './ask/ask.module.js';
import { AuthModule } from './auth/auth.module.js';
import { ChatModule } from './chat/chat.module.js';
import { CommentaryModule } from './commentary/commentary.module.js';
import { ENV_FILE_PATH } from './config/env-file.js';
import { validateEnv } from './config/env.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { LiveModule } from './live/live.module.js';
import { MatchesModule } from './matches/matches.module.js';
import { PredictionsModule } from './predictions/predictions.module.js';
import { PushModule } from './push/push.module.js';
import { SimulatorModule } from './simulator/simulator.module.js';
import { SummariesModule } from './summaries/summaries.module.js';
import { UsersModule } from './users/users.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ENV_FILE_PATH, validate: validateEnv }),
    DatabaseModule,
    HealthModule,
    UsersModule,
    AuthModule,
    MatchesModule,
    PredictionsModule,
    ChatModule,
    CommentaryModule,
    AskModule,
    SummariesModule,
    PushModule,
    SimulatorModule,
    LiveModule,
  ],
})
export class AppModule {}
