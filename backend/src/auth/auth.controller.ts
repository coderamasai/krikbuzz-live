import { Body, Controller, Get, Header, HttpCode, HttpStatus, Ip, Post } from '@nestjs/common';
import {
  API_ROUTES,
  loginRequestSchema,
  signupRequestSchema,
  type AuthResponse,
  type LoginRequest,
  type PublicUser,
  type SignupRequest,
} from '@krikbuzz/shared';
import { User } from '../users/user.entity.js';
import { toPublicUser } from '../users/user.mapper.js';
import { AuthService } from './auth.service.js';
import { CurrentUser } from './current-user.decorator.js';
import { Public } from './public.decorator.js';

@Controller()
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post(API_ROUTES.signup)
  @Header('Cache-Control', 'no-store')
  signup(
    @Body({ schema: signupRequestSchema }) body: SignupRequest,
    @Ip() ip: string,
  ): Promise<AuthResponse> {
    return this.auth.signup(body, ip);
  }

  @Public()
  @Post(API_ROUTES.login)
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  login(
    @Body({ schema: loginRequestSchema }) body: LoginRequest,
    @Ip() ip: string,
  ): Promise<AuthResponse> {
    return this.auth.login(body, ip);
  }

  @Get(API_ROUTES.currentUser)
  @Header('Cache-Control', 'no-store')
  currentUser(@CurrentUser() user: User): PublicUser {
    return toPublicUser(user);
  }
}
