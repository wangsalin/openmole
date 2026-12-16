import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { CurrentTenantContext } from '../../common/decorators/tenant-context.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { TenantContext } from '../../common/types/authenticated-request';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { DashboardService } from './dashboard.service';
import { DashboardQueryDto } from './dto/dashboard-query.dto';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('admin/v1/dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  @RequirePermissions('dashboard.read')
  getDashboard(
    @Query() query: DashboardQueryDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.dashboard.overview(query, tenantContext);
  }

  @Get('summary')
  @RequirePermissions('dashboard.read')
  summary(
    @Query() query: DashboardQueryDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.dashboard.overview(query, tenantContext);
  }

  @Get('insights')
  @RequirePermissions('dashboard.read')
  insights(
    @Query() query: DashboardQueryDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.dashboard.insights(query, tenantContext);
  }
}
