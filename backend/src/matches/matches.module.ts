import { Module } from '@nestjs/common';
import { MatchChanges } from './match-changes.service.js';
import { MatchScorer } from './match-scorer.service.js';
import { MatchesController } from './matches.controller.js';
import { MatchesService } from './matches.service.js';

@Module({
  controllers: [MatchesController],
  providers: [MatchesService, MatchScorer, MatchChanges],
  exports: [MatchesService, MatchScorer, MatchChanges],
})
export class MatchesModule {}
