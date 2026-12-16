import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { CurrentTenantContext } from '../../common/decorators/tenant-context.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { ModuleEnabledGuard } from '../../common/modules/module-enabled.guard';
import { RequireModule } from '../../common/modules/require-module.decorator';
import { TenantContext } from '../../common/types/authenticated-request';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  CreateAiCostRuleDto,
  DisableAiCostRuleDto,
  ListAiCostRulesDto,
  ProviderCostQueryDto,
  ReviewAiCostRuleDto,
  UpdateAiCostRuleDto,
} from './dto/finops.dto';
import { FinOpsService } from './finops.service';

@Controller('admin/v1/finance')
@RequireModule('billing')
@UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
export class FinOpsController {
  constructor(private readonly finops: FinOpsService) {}

  @Get('provider-costs/summary')
  @RequirePermissions('billing.provider_cost.read')
  summary(
    @Query() query: ProviderCostQueryDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.finops.summary(query, tenantContext);
  }

  @Get('provider-costs/details')
  @RequirePermissions('billing.provider_cost.read')
  details(
    @Query() query: ProviderCostQueryDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.finops.details(query, tenantContext).then((result) => {
      response.setHeader('X-Page', String(result.page));
      response.setHeader('X-Page-Size', String(result.pageSize));
      response.setHeader('X-Total-Count', String(result.total));
      response.setHeader('X-Has-More', String(result.hasMore));
      return result;
    });
  }

  @Get('provider-cost-rules')
  @RequirePermissions('billing.provider_cost.read')
  rules(
    @Query() query: ListAiCostRulesDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.finops.listRules(query, tenantContext).then((result) => {
      response.setHeader('X-Page', String(result.page));
      response.setHeader('X-Page-Size', String(result.pageSize));
      response.setHeader('X-Total-Count', String(result.total));
      response.setHeader('X-Has-More', String(result.hasMore));
      return result;
    });
  }

  @Get('provider-cost-rules/catalog')
  @RequirePermissions('billing.provider_cost.read')
  catalog(@CurrentTenantContext() tenantContext: TenantContext) {
    return this.finops.catalog(tenantContext);
  }

  @Get('provider-cost-rules/:id')
  @RequirePermissions('billing.provider_cost.read')
  rule(
    @Param('id') id: string,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.finops.rule(id, tenantContext);
  }

  @Post('provider-cost-rules')
  @RequirePermissions('billing.provider_cost.update')
  createRule(
    @Body() body: CreateAiCostRuleDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.finops.createRule(body, tenantContext);
  }

  @Patch('provider-cost-rules/:id')
  @RequirePermissions('billing.provider_cost.update')
  updateRule(
    @Param('id') id: string,
    @Body() body: UpdateAiCostRuleDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.finops.updateRule(id, body, tenantContext);
  }

  @Post('provider-cost-rules/:id/review')
  @RequirePermissions('billing.provider_cost.review')
  reviewRule(
    @Param('id') id: string,
    @Body() body: ReviewAiCostRuleDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.finops.reviewRule(id, body, tenantContext);
  }

  @Post('provider-cost-rules/:id/disable')
  @RequirePermissions('billing.provider_cost.update')
  disableRule(
    @Param('id') id: string,
    @Body() body: DisableAiCostRuleDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.finops.disableRule(id, body, tenantContext);
  }
}
