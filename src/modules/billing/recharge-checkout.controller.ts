import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentTenantContext } from '../../common/decorators/tenant-context.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { ModuleEnabledGuard } from '../../common/modules/module-enabled.guard';
import { RequireModule } from '../../common/modules/require-module.decorator';
import { TenantContext } from '../../common/types/authenticated-request';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  CancelRechargeOrderDto,
  CreateRechargeOrderDto,
  StartRechargeCheckoutDto,
} from './dto/recharge-checkout.dto';
import { RechargeCheckoutService } from './recharge-checkout.service';

@RequireModule('billing')
@Controller()
@UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
export class RechargeCheckoutController {
  constructor(private readonly recharge: RechargeCheckoutService) {}

  @Get('tenant/v1/recharge-packages')
  @RequirePermissions('finance.recharge.read')
  packages(@CurrentTenantContext() tenantContext: TenantContext) {
    return this.recharge.packages(tenantContext);
  }

  @Post('tenant/v1/recharge-orders')
  @RequirePermissions('billing.order.create')
  createOrder(
    @Body() body: CreateRechargeOrderDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.recharge.createOrder(body, tenantContext);
  }

  @Get('tenant/v1/recharge-orders/:id')
  @RequirePermissions('billing.order.read')
  order(
    @Param('id') id: string,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.recharge.order(id, tenantContext);
  }

  @Post('tenant/v1/recharge-orders/:id/checkout')
  @RequirePermissions('billing.order.pay')
  checkout(
    @Param('id') id: string,
    @Body() body: StartRechargeCheckoutDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.recharge.checkout(id, body, tenantContext);
  }

  @Post('tenant/v1/recharge-orders/:id/cancel')
  @RequirePermissions('billing.order.pay')
  cancel(
    @Param('id') id: string,
    @Body() body: CancelRechargeOrderDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.recharge.cancel(id, body, tenantContext);
  }
}
