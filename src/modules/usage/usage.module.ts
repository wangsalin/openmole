import { Module } from '@nestjs/common';
import { UsageController } from './usage.controller';
import { UsageMaintenanceService } from './usage-maintenance.service';
import { UsageService } from './usage.service';
import { WalletPointsService } from './wallet-points.service';

@Module({
  controllers: [UsageController],
  providers: [UsageService, WalletPointsService, UsageMaintenanceService],
  exports: [UsageService, WalletPointsService, UsageMaintenanceService],
})
export class UsageModule {}
