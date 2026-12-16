import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isAiModuleEnabled } from '../../common/config/deployment-profile';
import { CurrentTenantContext } from '../../common/decorators/tenant-context.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { ModuleRegistryService } from '../../common/modules/module-registry.service';
import { assertTenantScopedAccess } from '../../common/tenant-scope';
import { TenantContext } from '../../common/types/authenticated-request';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import {
  AppModulesQueryDto,
  ListModulesQueryDto,
  ToggleModuleDto,
} from './dto/module.dto';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('admin/v1')
export class ModulesController {
  constructor(
    private readonly moduleRegistry: ModuleRegistryService,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  @Get('modules/context')
  async currentContextModules(
    @CurrentTenantContext() tenantContext?: TenantContext,
  ) {
    const appId = tenantContext?.appId;
    const tenantId = tenantContext?.tenantId ?? null;
    const items = await this.moduleRegistry.getResolvedModules({
      appId,
      tenantId,
    });
    return {
      profile: isAiModuleEnabled(this.config) ? 'full' : 'core',
      appId: appId ?? null,
      tenantId,
      items,
    };
  }

  @Get('modules')
  @RequirePermissions('app.read')
  async list(
    @Query() query: ListModulesQueryDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    let appId = tenantContext.appId;
    let tenantId: string | null = tenantContext.tenantId ?? null;

    if (tenantContext.isSuperAdmin) {
      if (query.appId) {
        appId = query.appId;
        tenantId = query.tenantId ?? (query.appId === tenantContext.appId ? tenantId : null);
      } else if (query.tenantId !== undefined) {
        tenantId = query.tenantId || null;
      }
    } else {
      if (query.appId && query.appId !== tenantContext.appId) {
        throw new ForbiddenException('App is outside current context');
      }
      if (!tenantContext.isAppScope && !tenantContext.isPlatform) {
        if (query.tenantId && query.tenantId !== tenantContext.tenantId) {
          throw new ForbiddenException('Tenant is outside current context');
        }
      } else if (query.tenantId !== undefined) {
        tenantId = query.tenantId || null;
      }
    }

    if (appId && tenantId) {
      await this.assertTenantInApp(appId, tenantId);
    }

    const items = await this.moduleRegistry.getResolvedModules({
      appId,
      tenantId,
    });
    return {
      profile: isAiModuleEnabled(this.config) ? 'full' : 'core',
      appId: appId ?? null,
      tenantId,
      items,
    };
  }

  @Get('apps/:id/modules')
  @RequirePermissions('app.read')
  async listForApp(
    @Param('id') appId: string,
    @Query() query: AppModulesQueryDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    this.assertAppAccess(appId, tenantContext);
    const tenantId = query.tenantId || null;
    if (tenantId) {
      assertTenantScopedAccess({ appId, tenantId }, tenantContext);
      await this.assertTenantInApp(appId, tenantId);
    }
    const items = await this.moduleRegistry.getResolvedModules({
      appId,
      tenantId,
    });
    return {
      profile: isAiModuleEnabled(this.config) ? 'full' : 'core',
      appId,
      tenantId,
      items,
    };
  }

  @Patch('apps/:id/modules/:moduleId')
  @RequirePermissions('app.update')
  async toggleForApp(
    @Param('id') appId: string,
    @Param('moduleId') moduleId: string,
    @Body() body: ToggleModuleDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    this.assertAppAccess(appId, tenantContext);
    if (
      !tenantContext.isSuperAdmin &&
      !tenantContext.isPlatform &&
      !tenantContext.isAppScope
    ) {
      throw new ForbiddenException('App-level scope is required to toggle app modules');
    }
    return this.moduleRegistry.setAppModuleEnabled(
      appId,
      moduleId,
      body.enabled,
      tenantContext,
    );
  }

  @Get('apps/:id/tenants/:tenantId/modules')
  @RequirePermissions('tenant.read')
  async listForTenant(
    @Param('id') appId: string,
    @Param('tenantId') tenantId: string,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    assertTenantScopedAccess({ appId, tenantId }, tenantContext);
    await this.assertTenantInApp(appId, tenantId);
    const items = await this.moduleRegistry.getResolvedModules({
      appId,
      tenantId,
    });
    return {
      profile: isAiModuleEnabled(this.config) ? 'full' : 'core',
      appId,
      tenantId,
      items,
    };
  }

  @Patch('apps/:id/tenants/:tenantId/modules/:moduleId')
  @RequirePermissions('tenant.update')
  async toggleForTenant(
    @Param('id') appId: string,
    @Param('tenantId') tenantId: string,
    @Param('moduleId') moduleId: string,
    @Body() body: ToggleModuleDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    assertTenantScopedAccess({ appId, tenantId }, tenantContext);
    return this.moduleRegistry.setTenantModuleEnabled(
      appId,
      tenantId,
      moduleId,
      body.enabled,
      tenantContext,
    );
  }

  private assertAppAccess(appId: string, tenantContext?: TenantContext) {
    if (!tenantContext?.isSuperAdmin && tenantContext?.appId !== appId) {
      throw new ForbiddenException('App is outside current context');
    }
  }

  private async assertTenantInApp(appId: string, tenantId: string) {
    const tenant = await this.prisma.tenant.findFirst({
      where: { id: tenantId, appId, deletedAt: null },
      select: { id: true },
    });
    if (!tenant) {
      throw new NotFoundException('Tenant not found');
    }
  }
}
