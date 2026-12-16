import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { CurrentTenantContext } from '../../common/decorators/tenant-context.decorator';
import { PermissionGuard } from '../../common/guards/permission.guard';
import {
  AuthenticatedRequest,
  TenantContext,
} from '../../common/types/authenticated-request';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  CreateUserDto,
  DeleteUserDto,
  ListUsersDto,
  UpdateUserDto,
} from './dto/user.dto';
import { UsersService } from './users.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('admin/v1/users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @RequirePermissions('identity.user.read')
  list(
    @Query() query: ListUsersDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.users.list(query, tenantContext);
  }

  @Post()
  @RequirePermissions('identity.user.create')
  create(
    @Body() body: CreateUserDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.users.create(body, tenantContext);
  }

  @Get(':id')
  @RequirePermissions('identity.user.read')
  get(
    @Param('id') id: string,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.users.get(id, tenantContext);
  }

  @Patch(':id')
  @RequirePermissions('identity.user.update')
  update(
    @Param('id') id: string,
    @Body() body: UpdateUserDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.users.update(id, body, tenantContext);
  }

  @Delete(':id')
  @RequirePermissions('identity.user.delete')
  remove(
    @Param('id') id: string,
    @Body() body: DeleteUserDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.users.remove(id, body, tenantContext, request);
  }

  @Post(':id/restore')
  @RequirePermissions('identity.user.restore')
  restore(
    @Param('id') id: string,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.users.restore(id, tenantContext, request);
  }

  @RateLimit({
    name: 'admin.users.email_verification',
    limit: 10,
    windowSec: 60,
    keyBy: 'authorization-or-ip',
  })
  @Post(':id/email-verification')
  @RequirePermissions('identity.user.update')
  @HttpCode(HttpStatus.OK)
  @Header('cache-control', 'no-store')
  @Header('pragma', 'no-cache')
  resendEmailVerification(
    @Param('id') id: string,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.users.resendEmailVerification(id, tenantContext, request);
  }
}
