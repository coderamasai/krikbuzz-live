import { Body, Controller, Get, Header, Param, Post, Query } from '@nestjs/common';
import {
  API_ROUTES,
  leaderboardQuerySchema,
  matchParamsSchema,
  ownPredictionsQuerySchema,
  predictionRequestSchema,
  type Leaderboard,
  type MatchParams,
  type OwnPredictions,
  type PageQuery,
  type Prediction,
  type PredictionRequest,
} from '@krikbuzz/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { Public } from '../auth/public.decorator.js';
import { Roles } from '../auth/roles.decorator.js';
import type { User } from '../users/user.entity.js';
import { PredictionsService } from './predictions.service.js';

@Controller(API_ROUTES.matches)
export class PredictionsController {
  constructor(private readonly predictions: PredictionsService) {}

  // Fans only: administrators start and stop the match that is being predicted.
  @Post(':id/predictions')
  @Roles('fan')
  @Header('Cache-Control', 'no-store')
  submit(
    @CurrentUser() user: User,
    @Param({ schema: matchParamsSchema }) { id }: MatchParams,
    @Body({ schema: predictionRequestSchema }) request: PredictionRequest,
  ): Promise<Prediction> {
    return this.predictions.submit(user.id, id, request);
  }

  @Get(':id/predictions/me')
  @Roles('fan')
  @Header('Cache-Control', 'no-store')
  listOwn(
    @CurrentUser() user: User,
    @Param({ schema: matchParamsSchema }) { id }: MatchParams,
    @Query({ schema: ownPredictionsQuerySchema }) page: PageQuery,
  ): Promise<OwnPredictions> {
    return this.predictions.listOwn(user.id, id, page);
  }

  @Get(':id/leaderboard')
  @Public()
  @Header('Cache-Control', 'no-cache')
  leaderboard(
    @Param({ schema: matchParamsSchema }) { id }: MatchParams,
    @Query({ schema: leaderboardQuerySchema }) page: PageQuery,
  ): Promise<Leaderboard> {
    return this.predictions.leaderboard(id, page);
  }
}
