import assert from 'node:assert/strict';
import { ForbiddenException } from '@nestjs/common';
import { test } from 'node:test';
import { REQUIRED_PERMISSIONS_KEY } from '../decorators/require-permissions.decorator';
import { TenantContext } from '../types/authenticated-request';
import { ModulesController } from '../../modules/app-center/modules.controller';

test('ModulesController enforces RBAC metadata and tenant/app isolation', async () => {
  assert.deepEqual(
    Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, ModulesController.prototype.list),
    ['app.read'],
  );
  assert.deepEqual(
    Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, ModulesController.prototype.toggleForApp),
    ['app.update'],
  );
  assert.deepEqual(
    Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, ModulesController.prototype.toggleForTenant),
    ['tenant.update'],
  );

  const controller = new ModulesController(
    {
      getResolvedModules: async () => [],
      setAppModuleEnabled: async () => ({}),
      setTenantModuleEnabled: async () => ({}),
    } as never,
    {
      tenant: {
        findFirst: async () => ({ id: 't-1' }),
      },
    } as never,
    { get: () => 'core' } as never,
  );

  const tenantContext: TenantContext = {
    appId: 'app-1',
    tenantId: 't-1',
    userId: 'u-1',
    isPlatform: false,
    roleIds: ['r-1'],
  };

  // Single-tenant context cannot list or toggle another app or another tenant
  await assert.rejects(
    () => controller.list({ appId: 'app-2' }, tenantContext),
    ForbiddenException,
  );
  await assert.rejects(
    () => controller.list({ tenantId: 't-2' }, tenantContext),
    ForbiddenException,
  );
  await assert.rejects(
    () => controller.toggleForApp('app-1', 'support', { enabled: false }, tenantContext),
    ForbiddenException,
  );
  await assert.rejects(
    () => controller.toggleForTenant('app-1', 't-2', 'support', { enabled: false }, tenantContext),
    ForbiddenException,
  );
});
