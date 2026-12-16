import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentTenantContext } from '../../common/decorators/tenant-context.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { TenantContext } from '../../common/types/authenticated-request';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  AddPlatformMemberDto,
  ListPlatformMembersDto,
  UpdatePlatformMemberDto,
} from './dto/platform-member.dto';
import { PlatformService } from './platform.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('admin/v1/platform')
export class PlatformController {
  constructor(private readonly platform: PlatformService) {}

  @Get('members')
  @RequirePermissions('app.read')
  members(
    @Query() query: ListPlatformMembersDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.platform.members(query, tenantContext);
  }

  @Get('member-roles')
  @RequirePermissions('app.read')
  memberRoles(@CurrentTenantContext() tenantContext: TenantContext) {
    return this.platform.memberRoles(tenantContext);
  }

  @Post('members')
  @RequirePermissions('app.update')
  addMember(
    @Body() body: AddPlatformMemberDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.platform.addMember(body, tenantContext);
  }

  @Patch('members/:membershipId')
  @RequirePermissions('app.update')
  updateMember(
    @Param('membershipId') membershipId: string,
    @Body() body: UpdatePlatformMemberDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.platform.updateMember(membershipId, body, tenantContext);
  }
}
