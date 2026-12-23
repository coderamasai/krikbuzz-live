import { Body, Controller, HttpCode, Logger, Param, Post } from '@nestjs/common';
import {
  API_ROUTES,
  matchParamsSchema,
  simulateRequestSchema,
  type MatchParams,
  type SimulateRequest,
  type SimulateResponse,
} from '@krikbuzz/shared';
import { Roles } from '../auth/roles.decorator.js';
import { SimulatorService } from './simulator.service.js';

@Roles('admin')
@Controller(API_ROUTES.matches)
export class SimulatorController {
  private readonly logger = new Logger('Simulator');

  constructor(private readonly simulator: SimulatorService) {}

  @Post(':id/simulate')
  @HttpCode(200)
  async simulate(
    @Param({ schema: matchParamsSchema }) { id }: MatchParams,
    @Body({ schema: simulateRequestSchema }) { action }: SimulateRequest,
  ): Promise<SimulateResponse> {
    const response = await this.simulator[action](id);
    if (response.changed) {
      this.logger.log(`Match ${id}: ${action === 'start' ? 'started' : 'stopped'} by an admin`);
    }
    return response;
  }
}
