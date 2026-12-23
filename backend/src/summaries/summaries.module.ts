import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { MatchesModule } from '../matches/matches.module.js';
import { InningsSummaryContextService } from './innings-summary-context.service.js';
import { InningsSummaryController } from './innings-summary.controller.js';
import { InningsSummaryReader } from './innings-summary-reader.js';
import { InningsSummaryService } from './innings-summary.service.js';
import { InningsSummaryWorker } from './innings-summary-worker.js';

@Module({
  imports: [AiModule, MatchesModule],
  controllers: [InningsSummaryController],
  providers: [
    InningsSummaryContextService,
    InningsSummaryService,
    InningsSummaryWorker,
    InningsSummaryReader,
  ],
  exports: [InningsSummaryReader],
})
export class SummariesModule {}
