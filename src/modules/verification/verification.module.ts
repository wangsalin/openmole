import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { VerificationController } from './verification.controller';
import { VerificationMaterialStorageService } from './verification-material-storage.service';
import { VerificationService } from './verification.service';

@Module({
  imports: [AuditModule],
  controllers: [VerificationController],
  providers: [VerificationService, VerificationMaterialStorageService],
  exports: [VerificationService],
})
export class VerificationModule {}
