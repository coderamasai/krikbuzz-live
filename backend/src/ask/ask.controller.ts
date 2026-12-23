import { Body, Controller, Header, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import {
  API_ROUTES,
  askRequestSchema,
  matchParamsSchema,
  type AskRequest,
  type AskResponse,
  type MatchParams,
} from '@krikbuzz/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { User } from '../users/user.entity.js';
import { AskService } from './ask.service.js';

@Controller(API_ROUTES.matches)
export class AskController {
  constructor(private readonly ask: AskService) {}

  /**
   * Any signed-in user may ask: every answer may cost a request to the AI provider, so each
   * one is counted against its user. Answers `{ "answer": "..." }` and nothing else.
   */
  @Post(':id/ask')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  answer(
    @CurrentUser() user: User,
    @Param({ schema: matchParamsSchema }) { id }: MatchParams,
    @Body({ schema: askRequestSchema }) { question }: AskRequest,
  ): Promise<AskResponse> {
    return this.ask.ask(user, id, question);
  }
}
