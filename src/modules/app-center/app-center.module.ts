import { Module } from '@nestjs/common';
import { AppsController } from './apps.controller';
import { AppsService } from './apps.service';
import { ModulesController } from './modules.controller';

@Module({
  controllers: [AppsController, ModulesController],
  providers: [AppsService],
  exports: [AppsService],
})
export class AppCenterModule {}
