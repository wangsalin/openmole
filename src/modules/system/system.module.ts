import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BackupCommandRunner } from './backup-command.runner';
import { BackupObjectStorageGateway } from './backup-object-storage.gateway';
import { BackupController } from './backup.controller';
import { BackupService } from './backup.service';
import { ObjectStorageController } from './object-storage.controller';
import { ObjectStorageService } from './object-storage.service';
import {
  PublicSiteSettingsController,
  PublicSiteStatusController,
  SiteSettingsController,
} from './site-settings.controller';
import { SiteSettingsService } from './site-settings.service';
import { SystemController } from './system.controller';
import { SystemService } from './system.service';

@Module({
  imports: [AuthModule],
  controllers: [
    SystemController,
    BackupController,
    ObjectStorageController,
    PublicSiteSettingsController,
    PublicSiteStatusController,
    SiteSettingsController,
  ],
  providers: [
    SystemService,
    BackupService,
    BackupCommandRunner,
    BackupObjectStorageGateway,
    ObjectStorageService,
    SiteSettingsService,
  ],
  exports: [SiteSettingsService],
})
export class SystemModule {}
