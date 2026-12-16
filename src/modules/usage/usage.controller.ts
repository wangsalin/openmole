import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { CurrentTenantContext } from '../../common/decorators/tenant-context.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { ModuleEnabledGuard } from '../../common/modules/module-enabled.guard';
import { RequireModule } from '../../common/modules/require-module.decorator';
import {
  AuthenticatedRequest,
  TenantContext,
} from '../../common/types/authenticated-request';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  CheckEntitlementDto,
  CreateUsageLedgerDto,
  ListUsageLedgerDto,
  RunUsageCleanupDto,
  UsageMaintenanceQueryDto,
  UsageQuotaSummaryQueryDto,
} from './dto/usage.dto';
import { UsageMaintenanceService } from './usage-maintenance.service';
import { UsageService } from './usage.service';
import { UsageQuotaSummary } from './usage.types';

@UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
@RequireModule('billing')
@Controller('admin/v1/usage')
export class UsageController {
  constructor(
    private readonly usage: UsageService,
    private readonly maintenance: UsageMaintenanceService,
  ) {}

  @Get('operations/health')
  @RequirePermissions('usage.operations.read')
  operationsHealth(
    @Query() query: UsageMaintenanceQueryDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.maintenance.health(query, tenantContext);
  }

  @Post('operations/cleanup')
  @RequirePermissions('usage.operations.cleanup')
  cleanupOperations(
    @Body() body: RunUsageCleanupDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.maintenance.runManual(body, tenantContext, request);
  }

  @Get('ledger')
  @RequirePermissions('usage.ledger.read')
  ledger(
    @Query() query: ListUsageLedgerDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.usage.ledger(query, tenantContext);
  }

  @Post('ledger')
  @RequirePermissions('usage.ledger.create')
  createLedger(
    @Body() body: CreateUsageLedgerDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.usage.record(body, tenantContext);
  }

  @Get('quotas')
  @RequirePermissions('usage.quota.read')
  quotas(
    @Query() query: ListUsageLedgerDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.usage.quotas(query, tenantContext);
  }

  @Get('quotas/summary')
  @RequirePermissions('usage.quota.read')
  quotaSummary(
    @Query() query: UsageQuotaSummaryQueryDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ): Promise<UsageQuotaSummary> {
    return this.usage.quotaSummary(query, tenantContext);
  }

  @Post('entitlements/check')
  @RequirePermissions('usage.entitlement.check')
  check(
    @Body() body: CheckEntitlementDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.usage.checkEntitlement(body, tenantContext);
  }
}
