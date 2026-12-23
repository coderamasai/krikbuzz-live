import { Module } from '@nestjs/common';
import { MatchesModule } from '../matches/matches.module.js';
import { ModerationModule } from '../moderation/moderation.module.js';
import { ChatRateLimiter } from './chat-rate-limiter.js';
import { ChatController } from './chat.controller.js';
import { ChatService } from './chat.service.js';

@Module({
  imports: [MatchesModule, ModerationModule],
  controllers: [ChatController],
  providers: [ChatService, ChatRateLimiter],
  exports: [ChatService],
})
export class ChatModule {}
