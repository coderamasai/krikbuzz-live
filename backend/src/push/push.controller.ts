import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import {
  API_ROUTES,
  matchParamsSchema,
  pushSubscriptionRequestSchema,
  pushUnsubscribeRequestSchema,
  type MatchParams,
  type PushKeyResponse,
  type PushSubscriptionRequest,
  type PushSubscriptionResponse,
  type PushUnsubscribeRequest,
} from '@krikbuzz/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { User } from '../users/user.entity.js';
import { PushSubscriptionsService } from './push-subscriptions.service.js';

/**
 * Wicket alerts. Every route is for signed-in fans only, and none of them is cached: they
 * concern one browser of one fan.
 */
@Controller()
export class PushController {
  constructor(private readonly subscriptions: PushSubscriptionsService) {}

  /** The VAPID public key that browsers subscribe with. 503 if push is not set up. */
  @Get(API_ROUTES.pushKey)
  @Header('Cache-Control', 'no-store')
  key(): PushKeyResponse {
    return this.subscriptions.publicKey();
  }

  /** Signs the browser up for the match's wickets. Body: `PushSubscription.toJSON()`. */
  @Post(`${API_ROUTES.matches}/:id/push-subscriptions`)
  @HttpCode(HttpStatus.CREATED)
  @Header('Cache-Control', 'no-store')
  subscribe(
    @CurrentUser() user: User,
    @Param({ schema: matchParamsSchema }) { id }: MatchParams,
    @Body({ schema: pushSubscriptionRequestSchema }) subscription: PushSubscriptionRequest,
  ): Promise<PushSubscriptionResponse> {
    return this.subscriptions.subscribe(user, id, subscription);
  }

  /** Takes the browser off the match's wickets. Answers 204, also if it was not signed up. */
  @Delete(`${API_ROUTES.matches}/:id/push-subscriptions`)
  @HttpCode(HttpStatus.NO_CONTENT)
  @Header('Cache-Control', 'no-store')
  unsubscribe(
    @CurrentUser() user: User,
    @Param({ schema: matchParamsSchema }) { id }: MatchParams,
    @Body({ schema: pushUnsubscribeRequestSchema }) { endpoint }: PushUnsubscribeRequest,
  ): Promise<void> {
    return this.subscriptions.unsubscribe(user, id, endpoint);
  }
}
