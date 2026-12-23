import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  API_ROUTES,
  chatMessageRequestSchema,
  chatQuerySchema,
  idempotencyKeySchema,
  IDEMPOTENCY_KEY_HEADER,
  matchParamsSchema,
  type ChatMessage,
  type ChatMessageRequest,
  type ChatPage,
  type ChatQuery,
  type MatchParams,
} from '@krikbuzz/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { Public } from '../auth/public.decorator.js';
import { Roles } from '../auth/roles.decorator.js';
import type { User } from '../users/user.entity.js';
import { ChatService } from './chat.service.js';

/** Nest runs no pipes on headers, so this one is checked here. */
function readIdempotencyKey(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const result = idempotencyKeySchema.safeParse(value);
  if (!result.success) {
    throw new BadRequestException([
      `${IDEMPOTENCY_KEY_HEADER}: ${result.error.issues[0]!.message}`,
    ]);
  }
  return result.data;
}

@Controller(API_ROUTES.matches)
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  /**
   * Fans only: the token is checked again for every message, and administrators, who run
   * the match, take no part in its chat. The sender and the time come from the server.
   */
  @Post(':id/chat')
  @Roles('fan')
  @Header('Cache-Control', 'no-store')
  send(
    @CurrentUser() user: User,
    @Param({ schema: matchParamsSchema }) { id }: MatchParams,
    @Body({ schema: chatMessageRequestSchema }) { text }: ChatMessageRequest,
    @Headers(IDEMPOTENCY_KEY_HEADER.toLowerCase()) idempotencyKey: string | undefined,
  ): Promise<ChatMessage> {
    return this.chat.send(user, id, text, readIdempotencyKey(idempotencyKey));
  }

  /** Everybody may read the chat of a match, without logging in. */
  @Get(':id/chat')
  @Public()
  @Header('Cache-Control', 'no-cache')
  list(
    @Param({ schema: matchParamsSchema }) { id }: MatchParams,
    @Query({ schema: chatQuerySchema }) query: ChatQuery,
  ): Promise<ChatPage> {
    return this.chat.list(id, query);
  }
}
