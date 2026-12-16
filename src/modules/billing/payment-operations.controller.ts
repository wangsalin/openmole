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
  CreatePaymentChannelDto,
  ListPaymentChannelsDto,
  RefundOrderDto,
  RenewSubscriptionDto,
  UpdateAutoRenewDto,
  UpdatePaymentChannelDto,
} from './dto/billing.dto';
import { PaymentOperationsService } from './payment-operations.service';

@RequireModule('billing')
@Controller()
@UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
export class PaymentOperationsController {
  constructor(private readonly payments: PaymentOperationsService) {}

  @Get('admin/v1/payment-channels')
  @RequirePermissions('billing.payment.read')
  paymentChannels(
    @Query() query: ListPaymentChannelsDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.payments
      .paymentChannels(query, tenantContext)
      .then((result) => {
        response.setHeader('X-Page', String(result.page));
        response.setHeader('X-Page-Size', String(result.pageSize));
        response.setHeader('X-Total-Count', String(result.total));
        response.setHeader('X-Has-More', String(result.hasMore));
        return result;
      });
  }

  @Get('admin/v1/payment-channels/:id')
  @RequirePermissions('billing.payment.read')
  paymentChannel(
    @Param('id') id: string,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.payments.paymentChannel(id, tenantContext);
  }

  @Post('admin/v1/payment-channels')
  @RequirePermissions('billing.payment.update')
  createPaymentChannel(
    @Body() body: CreatePaymentChannelDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.payments.createPaymentChannel(body, tenantContext);
  }

  @Patch('admin/v1/payment-channels/:id')
  @RequirePermissions('billing.payment.update')
  updatePaymentChannel(
    @Param('id') id: string,
    @Body() body: UpdatePaymentChannelDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.payments.updatePaymentChannel(id, body, tenantContext);
  }

  @Post('admin/v1/payment-channels/:id/check')
  @RequirePermissions('billing.payment.update')
  checkPaymentChannel(
    @Param('id') id: string,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.payments.checkPaymentChannel(id, tenantContext);
  }

  @Post('admin/v1/orders/:id/refund')
  @RequirePermissions('billing.order.refund')
  refundOrder(
    @Param('id') id: string,
    @Body() body: RefundOrderDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.payments.refundOrder(id, body, tenantContext);
  }

  @Post('admin/v1/subscriptions/:id/renew')
  @RequirePermissions('billing.subscription.renew')
  renewSubscription(
    @Param('id') id: string,
    @Body() body: RenewSubscriptionDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.payments.renewSubscription(id, body, tenantContext);
  }

  @Patch('admin/v1/subscriptions/:id/auto-renew')
  @RequirePermissions('billing.subscription.renew')
  updateAutoRenew(
    @Param('id') id: string,
    @Body() body: UpdateAutoRenewDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.payments.updateAutoRenew(id, body.enabled, tenantContext);
  }
}
