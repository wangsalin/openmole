import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { resolveTenantContext } from '../tenant-context';
import { AuthenticatedRequest } from '../types/authenticated-request';
import { ModuleRegistryService } from './module-registry.service';
import { REQUIRED_MODULE_KEY } from './require-module.decorator';

@Injectable()
export class ModuleEnabledGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly moduleRegistry: ModuleRegistryService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredModule = this.reflector.getAllAndOverride<string>(
      REQUIRED_MODULE_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredModule) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.user) {
      throw new UnauthorizedException();
    }

    const tenantContext =
      request.tenantContext ?? resolveTenantContext(request.user, request.headers);
    request.tenantContext = tenantContext;

    await this.moduleRegistry.assertModuleEnabled(requiredModule, {
      appId: tenantContext.appId,
      tenantId: tenantContext.tenantId,
    });

    return true;
  }
}
