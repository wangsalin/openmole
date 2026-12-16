import assert from 'node:assert/strict';
import { BadRequestException, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { test } from 'node:test';
import {
  BUILTIN_MODULES,
  findModuleIdForMenuKey,
  isMenuVisibleForEnabledModules,
  mergeModuleOverrideConfig,
  resolveModulesState,
} from './module-registry';
import { ModuleEnabledGuard } from './module-enabled.guard';
import { ModuleRegistryService } from './module-registry.service';
import { REQUIRED_MODULE_KEY } from './require-module.decorator';

function makeConfig(values: Record<string, string> = {}) {
  return { get: (key: string) => values[key] };
}

test('BUILTIN_MODULES declares required built-in modules and metadata', () => {
  const ids = BUILTIN_MODULES.map((m) => m.id);
  assert.deepEqual(ids, ['core', 'billing', 'ai-center', 'knowledge', 'developer', 'support']);
  const core = BUILTIN_MODULES.find((m) => m.id === 'core')!;
  const billing = BUILTIN_MODULES.find((m) => m.id === 'billing')!;
  const support = BUILTIN_MODULES.find((m) => m.id === 'support')!;
  const aiCenter = BUILTIN_MODULES.find((m) => m.id === 'ai-center')!;
  assert.ok(core.menuKeys.includes('platform.members'));
  assert.ok(billing.menuKeys.includes('billing.wallets'));
  assert.ok(billing.menuKeys.includes('billing.pricing'));
  assert.ok(billing.permissions.includes('finance.wallet.adjust'));
  assert.ok(billing.permissions.includes('finance.pricing.update'));
  assert.equal(support.category, 'business');
  assert.equal(support.defaultEnabled, true);
  assert.equal(support.profileGuard, 'none');
  assert.deepEqual(support.menuKeys, ['support']);
  assert.ok(support.permissions.includes('support.ticket.read'));
  assert.ok(support.permissions.includes('support.module.manage'));
  assert.ok(aiCenter.permissions.includes('ai.prompt.update'));
  assert.deepEqual(aiCenter.menuKeys, [
    'ai-center',
    'ai.prompts',
    'ai.scenarios',
    'ai.workflows',
    'ai.monitor',
  ]);
});

test('resolveModulesState respects OPENMOLE_PROFILE=core and app/tenant overrides', () => {
  const coreStates = resolveModulesState({
    config: makeConfig({ OPENMOLE_PROFILE: 'core' }),
    appConfig: { locale: 'zh-CN', modules: { 'ai-center': true, support: true } },
  });
  assert.equal(coreStates.find((m) => m.id === 'ai-center')?.effectiveEnabled, false);
  assert.equal(coreStates.find((m) => m.id === 'ai-center')?.disabledReason, 'profile_disabled');
  assert.equal(coreStates.find((m) => m.id === 'knowledge')?.effectiveEnabled, false);
  assert.equal(coreStates.find((m) => m.id === 'support')?.effectiveEnabled, true);

  const tenantDisabled = resolveModulesState({
    config: makeConfig({ OPENMOLE_PROFILE: 'core' }),
    appConfig: { modules: { support: true } },
    tenantConfig: { modules: { support: false } },
    hasTenantScope: true,
  });
  assert.equal(tenantDisabled.find((m) => m.id === 'support')?.appEnabled, true);
  assert.equal(tenantDisabled.find((m) => m.id === 'support')?.tenantEnabled, false);
  assert.equal(tenantDisabled.find((m) => m.id === 'support')?.effectiveEnabled, false);
  assert.equal(tenantDisabled.find((m) => m.id === 'support')?.disabledReason, 'tenant_disabled');

  assert.equal(isMenuVisibleForEnabledModules('support', tenantDisabled), false);
  assert.equal(isMenuVisibleForEnabledModules('system.audit', tenantDisabled), true);
});

test('menu manifest module IDs use exact and longest-prefix registry matches', () => {
  assert.equal(findModuleIdForMenuKey('ai.prompts'), 'ai-center');
  assert.equal(findModuleIdForMenuKey('knowledge.rag'), 'knowledge');
  assert.equal(findModuleIdForMenuKey('knowledge.custom-review'), 'knowledge');
  assert.equal(findModuleIdForMenuKey('support.custom'), 'support');
  assert.equal(findModuleIdForMenuKey('external.widget'), null);
});

test('mergeModuleOverrideConfig preserves existing config keys', () => {
  const merged = mergeModuleOverrideConfig(
    { locale: 'zh-CN', theme: 'light', modules: { billing: true } },
    'support',
    false,
  );
  assert.deepEqual(merged, {
    locale: 'zh-CN',
    theme: 'light',
    modules: { billing: true, support: false },
  });
});

test('ModuleRegistryService enforces core immutability, dependency guards, app/tenant overrides, and audit', async () => {
  let appConfig: Record<string, unknown> = { locale: 'zh-CN' };
  let tenantConfig: Record<string, unknown> = { timezone: 'Asia/Shanghai' };
  const auditLogs: Array<Record<string, unknown>> = [];

  const prisma = {
    app: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === 'app-1' ? { id: 'app-1', config: appConfig } : null,
      update: async ({ data }: { data: { config: Record<string, unknown> } }) => {
        appConfig = data.config;
        return { id: 'app-1', config: appConfig };
      },
    },
    tenant: {
      findFirst: async ({ where }: { where: { id: string; appId: string } }) =>
        where.id === 't-1' && where.appId === 'app-1'
          ? { id: 't-1', appId: 'app-1', config: tenantConfig }
          : null,
      update: async ({ data }: { data: { config: Record<string, unknown> } }) => {
        tenantConfig = data.config;
        return { id: 't-1', config: tenantConfig };
      },
    },
    $transaction: async <T>(fn: (tx: typeof prisma) => Promise<T>) => fn(prisma),
  };

  const service = new ModuleRegistryService(
    prisma as never,
    makeConfig({ OPENMOLE_PROFILE: 'full' }) as never,
    { write: async (entry: Record<string, unknown>) => auditLogs.push(entry) } as never,
  );

  await assert.rejects(
    () => service.setAppModuleEnabled('app-1', 'core', false),
    BadRequestException,
  );

  await assert.rejects(
    () => service.setAppModuleEnabled('app-1', 'ai-center', false),
    BadRequestException,
  );

  await service.setAppModuleEnabled('app-1', 'support', false, {
    userId: 'admin-1',
    isPlatform: true,
    roleIds: [],
  });
  assert.equal((appConfig as { locale?: string }).locale, 'zh-CN');
  assert.equal(
    (await service.isModuleEnabled('support', { appId: 'app-1', tenantId: 't-1' })).enabled,
    false,
  );

  await assert.rejects(
    () => service.setTenantModuleEnabled('app-1', 't-1', 'support', true),
    BadRequestException,
  );

  await service.setAppModuleEnabled('app-1', 'support', true);
  await service.setTenantModuleEnabled('app-1', 't-1', 'support', false);
  assert.equal((tenantConfig as { timezone?: string }).timezone, 'Asia/Shanghai');
  assert.equal(
    (await service.isModuleEnabled('support', { appId: 'app-1', tenantId: 't-1' })).enabled,
    false,
  );
  assert.equal(
    (await service.isModuleEnabled('support', { appId: 'app-1' })).enabled,
    true,
  );
  assert.equal(auditLogs.length, 3);
});

test('ModuleEnabledGuard blocks disabled modules with ForbiddenException MODULE_DISABLED', async () => {
  const reflector = new Reflector();
  const guard = new ModuleEnabledGuard(reflector, {
    assertModuleEnabled: async (moduleId: string) => {
      if (moduleId === 'support') {
        throw new ForbiddenException({
          code: 'MODULE_DISABLED',
          message: "Module 'support' is disabled",
        });
      }
    },
  } as never);

  const handler = () => undefined;
  Reflect.defineMetadata('required_module', 'support', handler);

  const ctx = {
    getHandler: () => handler,
    getClass: () => class DummyController {},
    switchToHttp: () => ({
      getRequest: () => ({
        headers: {},
        user: {
          sub: 'u1',
          memberships: [{ appId: 'app-1', tenantId: 't-1', userId: 'u1', roleId: 'r1' }],
          roles: [{ id: 'r1', roleKey: 'tenant_owner', dataScope: 'tenant', appId: 'app-1', tenantId: 't-1', status: 'active' }],
          activeContext: { appId: 'app-1', tenantId: 't-1' },
        },
      }),
    }),
  } as unknown as ExecutionContext;

  await assert.rejects(() => guard.canActivate(ctx), ForbiddenException);
});

test('ModuleEnabledGuard forwards the current app or tenant scope for every workspace type', async () => {
  const calls: Array<{
    moduleId: string;
    scope: { appId?: string; tenantId?: string | null };
  }> = [];
  const guard = new ModuleEnabledGuard(new Reflector(), {
    assertModuleEnabled: async (
      moduleId: string,
      scope: { appId?: string; tenantId?: string | null },
    ) => {
      calls.push({ moduleId, scope });
    },
  } as never);

  const handler = () => undefined;
  Reflect.defineMetadata(REQUIRED_MODULE_KEY, 'support', handler);

  const contexts = [
    {
      name: 'app',
      user: {
        sub: 'app-user',
        memberships: [
          {
            appId: 'app-1',
            tenantId: null,
            userId: 'app-user',
            roleId: 'role-app',
          },
        ],
        roles: [
          {
            id: 'role-app',
            roleKey: 'app_admin',
            dataScope: 'app',
            appId: 'app-1',
            tenantId: null,
            status: 'active',
            isBuiltin: false,
          },
        ],
        activeContext: { appId: 'app-1', tenantId: null },
      },
      expectedScope: { appId: 'app-1', tenantId: null },
    },
    {
      name: 'tenant',
      user: {
        sub: 'tenant-user',
        memberships: [
          {
            appId: 'app-1',
            tenantId: 'tenant-1',
            userId: 'tenant-user',
            roleId: 'role-tenant',
          },
        ],
        roles: [
          {
            id: 'role-tenant',
            roleKey: 'tenant_owner',
            dataScope: 'tenant',
            appId: 'app-1',
            tenantId: 'tenant-1',
            status: 'active',
            isBuiltin: true,
          },
        ],
        activeContext: { appId: 'app-1', tenantId: 'tenant-1' },
      },
      expectedScope: { appId: 'app-1', tenantId: 'tenant-1' },
    },
    {
      name: 'platform',
      user: {
        sub: 'platform-user',
        memberships: [
          {
            appId: 'app-1',
            tenantId: null,
            userId: 'platform-user',
            roleId: 'role-platform',
          },
        ],
        roles: [
          {
            id: 'role-platform',
            roleKey: 'platform_operator',
            dataScope: 'platform',
            appId: 'app-1',
            tenantId: null,
            status: 'active',
            isBuiltin: true,
          },
        ],
        activeContext: { appId: 'app-1', tenantId: null },
      },
      expectedScope: { appId: 'app-1', tenantId: null },
    },
  ];

  for (const item of contexts) {
    const ctx = {
      getHandler: () => handler,
      getClass: () => class DummyController {},
      switchToHttp: () => ({
        getRequest: () => ({
          headers: {},
          user: item.user,
        }),
      }),
    } as unknown as ExecutionContext;

    await guard.canActivate(ctx);
    assert.deepEqual(calls.at(-1), {
      moduleId: 'support',
      scope: item.expectedScope,
    }, `${item.name} context must enforce the module at its exact workspace scope`);
  }
});
