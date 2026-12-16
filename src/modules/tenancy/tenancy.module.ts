import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SystemModule } from '../system/system.module';
import { UsageModule } from '../usage/usage.module';
import { SelfRegistrationController } from './self-registration.controller';
import { SelfRegistrationService } from './self-registration.service';
import { TenantsController } from './tenants.controller';
import { TenantsService } from './tenants.service';
import { TenantExportService } from './tenant-export.service';

@Module({
  imports: [AuthModule, SystemModule, UsageModule],
  controllers: [TenantsController, SelfRegistrationController],
  providers: [TenantsService, TenantExportService, SelfRegistrationService],
  exports: [TenantsService],
})
export class TenancyModule {}
