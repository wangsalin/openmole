import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditService } from '../../modules/audit/audit.service';
import { PrismaService } from '../../modules/prisma/prisma.service';
import { TenantContext } from '../types/authenticated-request';
import {
  BuiltinModuleId,
  findDependentModules,
  getBuiltinModule,
  isModuleAllowedByProfile,
  listBuiltinModules,
  mergeModuleOverrideConfig,
  ResolvedModuleState,
  resolveModulesState,
} from './module-registry';

export interface ModuleScopeInput {
  appId?: string;
  tenantId?: string | null;
}

@Injectable()
export class ModuleRegistryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  listDefinitions() {
    return listBuiltinModules();
  }

  async getResolvedModules(scope: ModuleScopeInput = {}): Promise<ResolvedModuleState[]> {
    const app = scope.appId
      ? await this.prisma.app.findUnique({
          where: { id: scope.appId },
          select: { id: true, config: true },
        })
      : null;

    const hasTenantScope = Boolean(scope.appId && scope.tenantId);
    const tenant =
      hasTenantScope && scope.tenantId
        ? await this.prisma.tenant.findFirst({
            where: {
              id: scope.tenantId,
              appId: scope.appId,
              deletedAt: null,
            },
            select: { id: true, config: true },
          })
        : null;

    return resolveModulesState({
      config: this.config,
      appConfig: app?.config,
      tenantConfig: tenant?.config,
      hasTenantScope: Boolean(tenant),
    });
  }

  async isModuleEnabled(
    moduleId: BuiltinModuleId | string,
    scope: ModuleScopeInput = {},
  ): Promise<{ enabled: boolean; state?: ResolvedModuleState }> {
    const states = await this.getResolvedModules(scope);
    const state = states.find((entry) => entry.id === moduleId);
    return {
      enabled: Boolean(state?.effectiveEnabled),
      state,
    };
  }

  async assertModuleEnabled(
    moduleId: BuiltinModuleId | string,
    scope: ModuleScopeInput = {},
  ): Promise<void> {
    const { enabled, state } = await this.isModuleEnabled(moduleId, scope);
    if (!enabled) {
      throw new ForbiddenException({
        code: 'MODULE_DISABLED',
        message: `Module '${moduleId}' is disabled for the current workspace`,
        details: {
          moduleId,
          reason: state?.disabledReason ?? 'module_not_enabled',
          appId: scope.appId ?? null,
          tenantId: scope.tenantId ?? null,
        },
      });
    }
  }

  async setAppModuleEnabled(
    appId: string,
    moduleId: string,
    enabled: boolean,
    actor?: TenantContext,
  ) {
    const mod = getBuiltinModule(moduleId);
    if (!mod) {
      throw new NotFoundException({
        code: 'MODULE_NOT_FOUND',
        message: `Unknown module '${moduleId}'`,
      });
    }
    if (!mod.canDisable && !enabled) {
      throw new BadRequestException({
        code: 'CORE_MODULE_IMMUTABLE',
        message: 'Core module cannot be disabled',
      });
    }
    if (enabled && !isModuleAllowedByProfile(mod, this.config)) {
      throw new BadRequestException({
        code: 'MODULE_PROFILE_LOCKED',
        message: `Module '${moduleId}' is disabled by deployment profile`,
      });
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const app = await tx.app.findUnique({
        where: { id: appId },
        select: { id: true, config: true },
      });
      if (!app) {
        throw new NotFoundException('App not found');
      }

      const currentStates = resolveModulesState({
        config: this.config,
        appConfig: app.config,
        hasTenantScope: false,
      });

      if (enabled) {
        const disabledDeps = mod.dependencies.filter(
          (depId) => !currentStates.find((item) => item.id === depId)?.appEnabled,
        );
        if (disabledDeps.length) {
          throw new BadRequestException({
            code: 'MODULE_DEPENDENCY_DISABLED',
            message: `Enable dependency modules first: ${disabledDeps.join(', ')}`,
            details: { dependencies: disabledDeps },
          });
        }
      } else {
        const dependents = findDependentModules(mod.id, currentStates, 'app');
        if (dependents.length) {
          throw new BadRequestException({
            code: 'MODULE_HAS_DEPENDENTS',
            message: `Disable dependent modules first: ${dependents.map((d) => d.id).join(', ')}`,
            details: { dependents: dependents.map((d) => d.id) },
          });
        }
      }

      const previousState = currentStates.find((item) => item.id === mod.id);
      const nextConfig = mergeModuleOverrideConfig(app.config, mod.id, enabled);
      await tx.app.update({
        where: { id: appId },
        data: { config: nextConfig as never },
      });

      const updatedStates = resolveModulesState({
        config: this.config,
        appConfig: nextConfig,
        hasTenantScope: false,
      });

      return {
        previousState,
        updatedStates,
        updatedState: updatedStates.find((item) => item.id === mod.id)!,
      };
    });

    await this.audit?.write({
      appId,
      tenantId: null,
      userId: actor?.userId,
      action: 'module.app.toggle',
      resource: 'app_module',
      resourceId: `${appId}:${mod.id}`,
      before: {
        moduleId: mod.id,
        enabled: result.previousState?.appEnabled,
        appOverride: result.previousState?.appOverride,
      },
      after: {
        moduleId: mod.id,
        enabled: result.updatedState.appEnabled,
        appOverride: result.updatedState.appOverride,
      },
    });

    return {
      appId,
      tenantId: null,
      module: result.updatedState,
      items: result.updatedStates,
    };
  }

  async setTenantModuleEnabled(
    appId: string,
    tenantId: string,
    moduleId: string,
    enabled: boolean,
    actor?: TenantContext,
  ) {
    const mod = getBuiltinModule(moduleId);
    if (!mod) {
      throw new NotFoundException({
        code: 'MODULE_NOT_FOUND',
        message: `Unknown module '${moduleId}'`,
      });
    }
    if (!mod.canDisable && !enabled) {
      throw new BadRequestException({
        code: 'CORE_MODULE_IMMUTABLE',
        message: 'Core module cannot be disabled',
      });
    }
    if (enabled && !isModuleAllowedByProfile(mod, this.config)) {
      throw new BadRequestException({
        code: 'MODULE_PROFILE_LOCKED',
        message: `Module '${moduleId}' is disabled by deployment profile`,
      });
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const app = await tx.app.findUnique({
        where: { id: appId },
        select: { id: true, config: true },
      });
      if (!app) {
        throw new NotFoundException('App not found');
      }
      const tenant = await tx.tenant.findFirst({
        where: { id: tenantId, appId, deletedAt: null },
        select: { id: true, appId: true, config: true },
      });
      if (!tenant) {
        throw new NotFoundException('Tenant not found');
      }

      const currentStates = resolveModulesState({
        config: this.config,
        appConfig: app.config,
        tenantConfig: tenant.config,
        hasTenantScope: true,
      });

      const targetCurrent = currentStates.find((item) => item.id === mod.id);
      if (enabled) {
        if (!targetCurrent?.appEnabled) {
          throw new BadRequestException({
            code: 'MODULE_DISABLED_AT_APP',
            message: `Module '${moduleId}' is disabled at the app level`,
          });
        }
        const disabledDeps = mod.dependencies.filter(
          (depId) => !currentStates.find((item) => item.id === depId)?.tenantEnabled,
        );
        if (disabledDeps.length) {
          throw new BadRequestException({
            code: 'MODULE_DEPENDENCY_DISABLED',
            message: `Enable dependency modules first: ${disabledDeps.join(', ')}`,
            details: { dependencies: disabledDeps },
          });
        }
      } else {
        const dependents = findDependentModules(mod.id, currentStates, 'tenant');
        if (dependents.length) {
          throw new BadRequestException({
            code: 'MODULE_HAS_DEPENDENTS',
            message: `Disable dependent modules first: ${dependents.map((d) => d.id).join(', ')}`,
            details: { dependents: dependents.map((d) => d.id) },
          });
        }
      }

      const nextConfig = mergeModuleOverrideConfig(tenant.config, mod.id, enabled);
      await tx.tenant.update({
        where: { id: tenantId },
        data: { config: nextConfig as never },
      });

      const updatedStates = resolveModulesState({
        config: this.config,
        appConfig: app.config,
        tenantConfig: nextConfig,
        hasTenantScope: true,
      });

      return {
        previousState: targetCurrent,
        updatedStates,
        updatedState: updatedStates.find((item) => item.id === mod.id)!,
      };
    });

    await this.audit?.write({
      appId,
      tenantId,
      userId: actor?.userId,
      action: 'module.tenant.toggle',
      resource: 'tenant_module',
      resourceId: `${tenantId}:${mod.id}`,
      before: {
        moduleId: mod.id,
        enabled: result.previousState?.tenantEnabled,
        tenantOverride: result.previousState?.tenantOverride,
      },
      after: {
        moduleId: mod.id,
        enabled: result.updatedState.tenantEnabled,
        tenantOverride: result.updatedState.tenantOverride,
      },
    });

    return {
      appId,
      tenantId,
      module: result.updatedState,
      items: result.updatedStates,
    };
  }
}
