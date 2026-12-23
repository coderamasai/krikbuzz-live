import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { MatchesModule } from '../matches/matches.module.js';
import { CommentaryController } from './commentary.controller.js';
import { CommentaryService } from './commentary.service.js';
import { CommentaryWorker } from './commentary-worker.js';

@Module({
  imports: [AiModule, MatchesModule],
  controllers: [CommentaryController],
  providers: [CommentaryService, CommentaryWorker],
  exports: [CommentaryService],
})
export class CommentaryModule {}
