import { Readable } from 'node:stream';
import { Controller, Get, Header, Param, Query, StreamableFile } from '@nestjs/common';
import {
  API_ROUTES,
  ballHistoryQuerySchema,
  matchParamsSchema,
  type BallHistoryQuery,
  type MatchDetail,
  type MatchList,
  type MatchParams,
} from '@krikbuzz/shared';
import { Public } from '../auth/public.decorator.js';
import { MatchesService, type BallHistoryPages } from './matches.service.js';

/** Writes the response body of the ball history page by page. */
async function* toJson({ lastSequence, pages }: BallHistoryPages): AsyncGenerator<string> {
  yield `{"lastSequence":${lastSequence},"balls":[`;
  let separator = '';
  for await (const page of pages) {
    yield separator + page.map((ball) => JSON.stringify(ball)).join(',');
    separator = ',';
  }
  yield ']}';
}

@Public()
@Controller(API_ROUTES.matches)
export class MatchesController {
  constructor(private readonly matches: MatchesService) {}

  // `no-cache` lets a browser keep the answer, but it has to ask whether it is still current.
  @Get()
  @Header('Cache-Control', 'no-cache')
  async list(): Promise<MatchList> {
    return { matches: await this.matches.list() };
  }

  @Get(':id')
  @Header('Cache-Control', 'no-cache')
  detail(@Param({ schema: matchParamsSchema }) { id }: MatchParams): Promise<MatchDetail> {
    return this.matches.detail(id);
  }

  @Get(':id/balls')
  @Header('Cache-Control', 'no-store')
  async balls(
    @Param({ schema: matchParamsSchema }) { id }: MatchParams,
    @Query({ schema: ballHistoryQuerySchema }) { since }: BallHistoryQuery,
  ): Promise<StreamableFile> {
    const history = await this.matches.ballHistory(id, since);
    return new StreamableFile(Readable.from(toJson(history)), {
      type: 'application/json; charset=utf-8',
    });
  }
}
