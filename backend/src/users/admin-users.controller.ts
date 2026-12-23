import { Controller, Get, Header, Query } from '@nestjs/common';
import {
  adminUserListQuerySchema,
  API_ROUTES,
  type AdminUserList,
  type AdminUserListQuery,
} from '@krikbuzz/shared';
import { Roles } from '../auth/roles.decorator.js';
import { toAdminUser } from './user.mapper.js';
import { UsersService } from './users.service.js';

@Roles('admin')
@Controller(API_ROUTES.adminUsers)
export class AdminUsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(
    @Query({ schema: adminUserListQuerySchema }) page: AdminUserListQuery,
  ): Promise<AdminUserList> {
    const [users, total] = await this.users.list(page);
    return { users: users.map(toAdminUser), total };
  }
}
