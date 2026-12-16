import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { CurrentTenantContext } from '../../common/decorators/tenant-context.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { PermissionGuard } from '../../common/guards/permission.guard';
import {
  AuthenticatedRequest,
  RequestUser,
  TenantContext,
} from '../../common/types/authenticated-request';
import { AuthPolicyService } from './auth-policy.service';
import {
  ListSessionsDto,
  RevokeAllSessionsDto,
  UpdateAuthPolicyDto,
} from './dto/auth-admin.dto';
import { JwtAuthGuard } from './jwt-auth.guard';
import { SessionService } from './session.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('admin/v1/system')
export class AuthAdminController {
  constructor(
    private readonly policy: AuthPolicyService,
    private readonly sessions: SessionService,
  ) {}

  @Get('auth-policy')
  @RequirePermissions('auth.policy.read')
  authPolicy() {
    return this.policy.getPublicPolicy();
  }

  @Patch('auth-policy')
  @RequirePermissions('auth.policy.update')
  updateAuthPolicy(
    @Body() body: UpdateAuthPolicyDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.policy.updatePolicy(body, tenantContext, request);
  }

  @Get('sessions')
  @RequirePermissions('auth.session.read')
  listSessions(
    @Query() query: ListSessionsDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @CurrentUser() user: RequestUser,
  ) {
    return this.sessions.list(query, tenantContext, user);
  }

  @Delete('sessions/:id')
  @RequirePermissions('auth.session.revoke')
  revokeSession(
    @Param('id') id: string,
    @CurrentTenantContext() tenantContext: TenantContext,
    @CurrentUser() user: RequestUser,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.sessions.revoke(id, tenantContext, user, request);
  }

  @Post('sessions/revoke-all')
  @RequirePermissions('auth.session.revoke')
  revokeAllSessions(
    @Body() body: RevokeAllSessionsDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @CurrentUser() user: RequestUser,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.sessions.revokeAll(body, tenantContext, user, request);
  }
}
