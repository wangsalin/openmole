import { Global, Module } from '@nestjs/common';
import { AuditModule } from '../modules/audit/audit.module';
import { PermissionGuard } from './guards/permission.guard';
import { RateLimitService } from './rate-limit/rate-limit.service';

@Global()
@Module({
  imports: [AuditModule],
  providers: [PermissionGuard, RateLimitService],
  exports: [PermissionGuard, RateLimitService],
})
export class SecurityModule {}
