import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { MatchesModule } from '../matches/matches.module.js';
import { AskController } from './ask.controller.js';
import { AskService } from './ask.service.js';
import { MatchContextService } from './match-context.service.js';

@Module({
  imports: [AiModule, MatchesModule],
  controllers: [AskController],
  providers: [AskService, MatchContextService],
})
export class AskModule {}
