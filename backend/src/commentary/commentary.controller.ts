import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import {
  API_ROUTES,
  commentaryQuerySchema,
  matchParamsSchema,
  type CommentaryPage,
  type CommentaryQuery,
  type MatchParams,
} from '@krikbuzz/shared';
import { Public } from '../auth/public.decorator.js';
import { CommentaryService } from './commentary.service.js';

@Controller(API_ROUTES.matches)
export class CommentaryController {
  constructor(private readonly commentary: CommentaryService) {}

  /** Everybody may read the commentary of a match, like its balls, without logging in. */
  @Get(':id/commentary')
  @Public()
  @Header('Cache-Control', 'no-cache')
  list(
    @Param({ schema: matchParamsSchema }) { id }: MatchParams,
    @Query({ schema: commentaryQuerySchema }) query: CommentaryQuery,
  ): Promise<CommentaryPage> {
    return this.commentary.list(id, query);
  }
}
