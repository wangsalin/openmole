import {
  Body,
  Controller,
  Get,
  Headers,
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
  AttachPlanFeatureDto,
  BillingSummaryQueryDto,
  CreateFeatureDto,
  CreatePlanDto,
  CreateSubscriptionDto,
  CreateTenantOrderDto,
  ExportOrdersDto,
  ListFeaturesDto,
  ListOrdersDto,
  ListPlansDto,
  ListSubscriptionsDto,
  OpenSubscriptionDto,
  PaymentWebhookDto,
  StartOrderPaymentDto,
  UpdateFeatureDto,
  UpdatePlanDto,
} from './dto/billing.dto';
import { BillingService } from './billing.service';
import { PaginatedBillingResponse } from './billing.types';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';

@RequireModule('billing')
@Controller()
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Get('admin/v1/billing/summary')
  @RequirePermissions('billing.order.read')
  summary(
    @Query() query: BillingSummaryQueryDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.billing.summary(query, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Get('admin/v1/features')
  @RequirePermissions('billing.feature.read')
  features(@Query() query: ListFeaturesDto) {
    return this.billing.features(query);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Post('admin/v1/features')
  @RequirePermissions('billing.feature.create')
  createFeature(@Body() body: CreateFeatureDto) {
    return this.billing.createFeature(body);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Patch('admin/v1/features/:id')
  @RequirePermissions('billing.feature.update')
  updateFeature(@Param('id') id: string, @Body() body: UpdateFeatureDto) {
    return this.billing.updateFeature(id, body);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Get('admin/v1/plans')
  @RequirePermissions('billing.plan.read')
  plans(
    @Query() query: ListPlansDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.billing.plans(query, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Post('admin/v1/plans')
  @RequirePermissions('billing.plan.create')
  createPlan(
    @Body() body: CreatePlanDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.billing.createPlan(body, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Patch('admin/v1/plans/:id')
  @RequirePermissions('billing.plan.update')
  updatePlan(
    @Param('id') id: string,
    @Body() body: UpdatePlanDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.billing.updatePlan(id, body, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Get('admin/v1/plans/:id/features')
  @RequirePermissions('billing.plan.read')
  planFeatures(
    @Param('id') planId: string,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.billing.planFeatures(planId, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Post('admin/v1/plans/:id/features')
  @RequirePermissions('billing.plan.update')
  attachFeature(
    @Param('id') planId: string,
    @Body() body: AttachPlanFeatureDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.billing.attachFeature(planId, body, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Get('admin/v1/subscriptions')
  @RequirePermissions('billing.subscription.read')
  subscriptions(
    @Query() query: ListSubscriptionsDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.billing
      .subscriptions(query, tenantContext)
      .then((result) =>
        this.paginatedResponse(response, result, query.paginated),
      );
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Post('admin/v1/subscriptions')
  @RequirePermissions('billing.subscription.create')
  createSubscription(
    @Body() body: CreateSubscriptionDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.billing.createSubscription(body, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Post('admin/v1/subscriptions/open')
  @RequirePermissions('billing.subscription.create')
  openSubscription(
    @Body() body: OpenSubscriptionDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.billing.openSubscription(body, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Get('admin/v1/orders')
  @RequirePermissions('billing.order.read')
  adminOrders(
    @Query() query: ListOrdersDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.billing
      .orders(query, tenantContext)
      .then((result) =>
        this.paginatedResponse(response, result, query.paginated),
      );
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Get('admin/v1/orders/export')
  @RequirePermissions('billing.order.read')
  async exportOrders(
    @Query() query: ExportOrdersDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Res() response: Response,
  ) {
    const result = await this.billing.exportOrders(query, tenantContext);
    response.setHeader('Content-Type', result.contentType);
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${result.filename}"`,
    );
    response.setHeader('Content-Length', String(Buffer.byteLength(result.csv)));
    response.setHeader('X-Export-Row-Count', String(result.rowCount));
    response.setHeader('X-Export-Truncated', String(result.truncated));
    response.send(result.csv);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Get('admin/v1/orders/:id')
  @RequirePermissions('billing.order.read')
  adminOrder(
    @Param('id') id: string,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.billing.orderForAdmin(id, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Post('tenant/v1/orders')
  @RequirePermissions('billing.order.create')
  createOrder(
    @Body() body: CreateTenantOrderDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.billing.createTenantOrder(body, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Get('tenant/v1/orders/:id')
  @RequirePermissions('billing.order.read')
  order(
    @Param('id') id: string,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.billing.orderForTenant(id, tenantContext);
  }

  @UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
  @Post('tenant/v1/orders/:id/pay')
  @RequirePermissions('billing.order.pay')
  pay(
    @Param('id') id: string,
    @Body() body: StartOrderPaymentDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.billing.markTenantOrderPendingPayment(id, body, tenantContext);
  }

  @RateLimit({
    name: 'payment.webhook',
    limit: 120,
    windowSec: 60,
    keyBy: 'ip',
  })
  @Post('payment/webhook/:provider')
  paymentWebhook(
    @Param('provider') provider: string,
    @Body() body: PaymentWebhookDto,
    @Headers('x-payment-signature') signature?: string,
  ) {
    return this.billing.handlePaymentWebhook(provider, body, signature);
  }

  private paginatedResponse(
    response: Response,
    result: PaginatedBillingResponse<unknown>,
    paginated?: boolean,
  ) {
    response.setHeader('X-Page', String(result.page));
    response.setHeader('X-Page-Size', String(result.pageSize));
    response.setHeader('X-Total-Count', String(result.total));
    response.setHeader('X-Has-More', String(result.hasMore));
    return paginated ? result : result.items;
  }
}
