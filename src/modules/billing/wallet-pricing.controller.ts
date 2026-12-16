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
  AdjustWalletDto,
  CreateRechargePackageDto,
  ListPricingFeaturesDto,
  ListRechargePackagesDto,
  ListWalletsDto,
  ListWalletTransactionsDto,
  UpdatePricingFeatureDto,
  UpdatePricingFeaturesBatchDto,
  UpdateRechargePackageDto,
} from './dto/wallet-pricing.dto';
import { WalletPricingService } from './wallet-pricing.service';

@RequireModule('billing')
@Controller()
@UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
export class WalletPricingController {
  constructor(private readonly walletPricing: WalletPricingService) {}

  @Get('admin/v1/wallets')
  @RequirePermissions('finance.wallet.read')
  wallets(
    @Query() query: ListWalletsDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.walletPricing.wallets(query, tenantContext).then((result) => {
      this.setPageHeaders(response, result);
      return result;
    });
  }

  @Get('admin/v1/tenants/:tenantId/wallet')
  @RequirePermissions('finance.wallet.read')
  tenantWallet(
    @Param('tenantId') tenantId: string,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.walletPricing.tenantWallet(tenantId, tenantContext);
  }

  @Get('admin/v1/tenants/:tenantId/wallet/transactions')
  @RequirePermissions('finance.wallet.read')
  walletTransactions(
    @Param('tenantId') tenantId: string,
    @Query() query: ListWalletTransactionsDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.walletPricing
      .walletTransactions(tenantId, query, tenantContext)
      .then((result) => {
        this.setPageHeaders(response, result);
        return result;
      });
  }

  @Post('admin/v1/tenants/:tenantId/wallet/adjustments')
  @RequirePermissions('finance.wallet.adjust')
  adjustWallet(
    @Param('tenantId') tenantId: string,
    @Body() body: AdjustWalletDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.walletPricing.adjustWallet(tenantId, body, tenantContext);
  }

  @Get('admin/v1/recharge-packages')
  @RequirePermissions('finance.recharge.read')
  rechargePackages(
    @Query() query: ListRechargePackagesDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.walletPricing
      .rechargePackages(query, tenantContext)
      .then((result) => {
        this.setPageHeaders(response, result);
        return result;
      });
  }

  @Post('admin/v1/recharge-packages')
  @RequirePermissions('finance.recharge.update')
  createRechargePackage(
    @Body() body: CreateRechargePackageDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.walletPricing.createRechargePackage(body, tenantContext);
  }

  @Patch('admin/v1/recharge-packages/:id')
  @RequirePermissions('finance.recharge.update')
  updateRechargePackage(
    @Param('id') id: string,
    @Body() body: UpdateRechargePackageDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.walletPricing.updateRechargePackage(
      id,
      body,
      tenantContext,
    );
  }

  @Get('admin/v1/pricing/features')
  @RequirePermissions('finance.pricing.read')
  pricingFeatures(
    @Query() query: ListPricingFeaturesDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.walletPricing
      .pricingFeatures(query, tenantContext)
      .then((result) => {
        this.setPageHeaders(response, result);
        return result;
      });
  }

  @Patch('admin/v1/pricing/features/batch')
  @RequirePermissions('finance.pricing.update')
  updatePricingFeaturesBatch(
    @Body() body: UpdatePricingFeaturesBatchDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.walletPricing.updatePricingFeaturesBatch(
      body,
      tenantContext,
    );
  }

  @Patch('admin/v1/pricing/features/:id')
  @RequirePermissions('finance.pricing.update')
  updatePricingFeature(
    @Param('id') id: string,
    @Body() body: UpdatePricingFeatureDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.walletPricing.updatePricingFeature(id, body, tenantContext);
  }

  private setPageHeaders(
    response: Response,
    result: {
      page: number;
      pageSize: number;
      total: number;
      hasMore: boolean;
    },
  ) {
    response.setHeader('X-Page', String(result.page));
    response.setHeader('X-Page-Size', String(result.pageSize));
    response.setHeader('X-Total-Count', String(result.total));
    response.setHeader('X-Has-More', String(result.hasMore));
  }
}
