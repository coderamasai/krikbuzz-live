import { Controller, Get, Header, Param } from '@nestjs/common';
import {
  API_ROUTES,
  inningsSummaryParamsSchema,
  type InningsAiSummary,
  type InningsSummaryParams,
} from '@krikbuzz/shared';
import { Public } from '../auth/public.decorator.js';
import { InningsSummaryReader } from './innings-summary-reader.js';

@Controller(API_ROUTES.matches)
export class InningsSummaryController {
  constructor(private readonly summaries: InningsSummaryReader) {}

  /** Everybody may read the summary of an innings, like its balls, without logging in. */
  @Get(':id/innings/:inningsId/summary')
  @Public()
  @Header('Cache-Control', 'no-cache')
  get(
    @Param({ schema: inningsSummaryParamsSchema }) { id, inningsId }: InningsSummaryParams,
  ): Promise<InningsAiSummary> {
    return this.summaries.get(id, inningsId);
  }
}
