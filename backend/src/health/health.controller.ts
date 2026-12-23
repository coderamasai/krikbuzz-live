import { Controller, Get, Header } from '@nestjs/common';
import { API_ROUTES, type HealthResponse } from '@krikbuzz/shared';
import { Public } from '../auth/public.decorator.js';

@Controller(API_ROUTES.health)
export class HealthController {
  @Public()
  @Get()
  @Header('Cache-Control', 'no-store')
  getHealth(): HealthResponse {
    return { status: 'ok' };
  }
}
