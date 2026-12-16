import { Module } from '@nestjs/common';
import { DeveloperModule } from '../developer/developer.module';
import { UsageModule } from '../usage/usage.module';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { PaymentOperationsController } from './payment-operations.controller';
import { PaymentOperationsService } from './payment-operations.service';
import { RechargeCheckoutController } from './recharge-checkout.controller';
import { RechargeCheckoutService } from './recharge-checkout.service';
import { WalletPricingController } from './wallet-pricing.controller';
import { WalletPricingService } from './wallet-pricing.service';

@Module({
  imports: [DeveloperModule, UsageModule],
  controllers: [
    BillingController,
    PaymentOperationsController,
    RechargeCheckoutController,
    WalletPricingController,
  ],
  providers: [
    BillingService,
    PaymentOperationsService,
    RechargeCheckoutService,
    WalletPricingService,
  ],
  exports: [BillingService, RechargeCheckoutService],
})
export class BillingModule {}
