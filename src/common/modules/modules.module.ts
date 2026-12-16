import { Global, Module } from '@nestjs/common';
import { AuditModule } from '../../modules/audit/audit.module';
import { ModuleEnabledGuard } from './module-enabled.guard';
import { ModuleRegistryService } from './module-registry.service';

@Global()
@Module({
  imports: [AuditModule],
  providers: [ModuleRegistryService, ModuleEnabledGuard],
  exports: [ModuleRegistryService, ModuleEnabledGuard],
})
export class ModulesModule {}
