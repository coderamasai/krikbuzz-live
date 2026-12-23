import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ChatModule } from '../chat/chat.module.js';
import { CommentaryModule } from '../commentary/commentary.module.js';
import { MatchesModule } from '../matches/matches.module.js';
import { PredictionsModule } from '../predictions/predictions.module.js';
import { SummariesModule } from '../summaries/summaries.module.js';
import { LiveHub } from './live-hub.service.js';
import { LiveServer } from './live.server.js';

@Module({
  imports: [
    AuthModule,
    MatchesModule,
    PredictionsModule,
    ChatModule,
    CommentaryModule,
    SummariesModule,
  ],
  providers: [LiveHub, LiveServer],
})
export class LiveModule {}
