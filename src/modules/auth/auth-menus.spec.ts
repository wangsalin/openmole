import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TenantContext } from '../../common/types/authenticated-request';
import { AuthService } from './auth.service';

const context: TenantContext = {
  appId: 'app',
  tenantId: 'tenant',
  roleIds: ['workspace-role'],
  isPlatform: false,
};

const group = {
  id: 'system',
  menuKey: 'system',
  parentId: null,
  permissionKey: null,
  componentKey: null,
};
const auditMenu = {
  id: 'audit',
  menuKey: 'system.audit',
  parentId: 'system',
  permissionKey: 'system.audit.read',
  componentKey: 'audit',
};

function service({ bound, grant }: { bound: boolean; grant: boolean }) {
  const prisma = {
    menu: { findMany: async () => [group, auditMenu] },
    roleMenu: {
      findMany: async () => bound ? [{ roleId: 'workspace-role', menuId: 'audit' }] : [],
    },
    rolePermission: {
      findMany: async () => grant ? [{ roleId: 'workspace-role', permissionId: 'audit-read' }] : [],
    },
    permission: {
      findMany: async () => grant ? [{ id: 'audit-read', permissionKey: 'system.audit.read' }] : [],
    },
  };

  return new AuthService(
    prisma as never,
    {} as never,
    {} as never,
    { get: () => undefined } as never,
    {} as never,
  );
}

test('shows a permitted menu and its group for a role without menu bindings', async () => {
  const menus = await service({ bound: false, grant: true }).menus({ sub: 'user' }, context);
  assert.equal(menus.length, 1);
  assert.equal(menus[0].id, 'system');
  assert.deepEqual(menus[0].children.map(({ id }) => id), ['audit']);
  assert.equal(menus[0].children[0].componentKey, 'audit');
  assert.equal(menus[0].children[0].moduleId, 'core');
});

test('shows AI prompt and monitor child menus under an unpermissioned AI Center group', async () => {
  const aiGroup = { id: 'ai-center', menuKey: 'ai-center', parentId: null, permissionKey: null };
  const promptMenu = { id: 'ai-prompts', menuKey: 'ai.prompts', parentId: 'ai-center', permissionKey: 'ai.prompt.read' };
  const monitorMenu = { id: 'ai-monitor', menuKey: 'ai.monitor', parentId: 'ai-center', permissionKey: 'ai.call.read' };
  const prisma = {
    menu: { findMany: async () => [aiGroup, promptMenu, monitorMenu] },
    roleMenu: { findMany: async () => [
      { roleId: 'workspace-role', menuId: 'ai-prompts' },
      { roleId: 'workspace-role', menuId: 'ai-monitor' },
    ] },
    rolePermission: { findMany: async () => [
      { roleId: 'workspace-role', permissionId: 'prompt-read' },
      { roleId: 'workspace-role', permissionId: 'call-read' },
    ] },
    permission: { findMany: async () => [
      { id: 'prompt-read', permissionKey: 'ai.prompt.read' },
      { id: 'call-read', permissionKey: 'ai.call.read' },
    ] },
  };
  const auth = new AuthService(
    prisma as never,
    {} as never,
    {} as never,
    { get: () => undefined } as never,
    {} as never,
  );
  const menus = await auth.menus({ sub: 'user' }, context);
  assert.deepEqual(menus.map(({ menuKey }) => menuKey), ['ai-center']);
  assert.deepEqual(menus[0].children.map(({ menuKey }) => menuKey), ['ai.prompts', 'ai.monitor']);
});

test('hides a previously bound menu after the required permission is removed', async () => {
  const menus = await service({ bound: true, grant: false }).menus({ sub: 'user' }, context);
  assert.deepEqual(menus, []);
});

test('keeps the core menu and hides AI menus for the platform administrator in core mode', async () => {
  const role = { id: 'platform-admin', roleKey: 'platform_super_admin', dataScope: 'platform', appId: 'app', tenantId: null };
  const user = { sub: 'admin', roles: [role], memberships: [{ roleId: role.id, appId: 'app', tenantId: null, userId: 'admin' }] };
  const menus = [
    group, auditMenu,
    { id: 'ai', menuKey: 'ai-center', parentId: null, permissionKey: null },
    { id: 'rag', menuKey: 'knowledge.library', parentId: null, permissionKey: null },
  ];
  const prisma = { menu: { findMany: async () => menus } };
  const auth = new AuthService(
    prisma as never,
    {} as never,
    {} as never,
    { get: () => 'core' } as never,
    {} as never,
  );
  const visible = await auth.menus(user, { ...context, isPlatform: true, isSuperAdmin: true });
  assert.deepEqual(visible.map(({ id }) => id), ['system']);
  assert.deepEqual(visible[0].children.map(({ id }) => id), ['audit']);
});

test('hides menus for modules disabled at App or Tenant level and restores when re-enabled', async () => {
  let appModules: Record<string, boolean> = { support: false };
  let tenantModules: Record<string, boolean> = {};
  const supportMenu = {
    id: 'support',
    menuKey: 'support',
    parentId: null,
    permissionKey: 'support.ticket.read',
    componentKey: 'support',
  };
  const prisma = {
    menu: { findMany: async () => [group, auditMenu, supportMenu] },
    roleMenu: {
      findMany: async () => [
        { roleId: 'workspace-role', menuId: 'audit' },
        { roleId: 'workspace-role', menuId: 'support' },
      ],
    },
    rolePermission: {
      findMany: async () => [
        { roleId: 'workspace-role', permissionId: 'audit-read' },
        { roleId: 'workspace-role', permissionId: 'support-read' },
      ],
    },
    permission: {
      findMany: async () => [
        { id: 'audit-read', permissionKey: 'system.audit.read' },
        { id: 'support-read', permissionKey: 'support.ticket.read' },
      ],
    },
    app: {
      findUnique: async () => ({ config: { modules: appModules } }),
    },
    tenant: {
      findFirst: async () => ({ config: { modules: tenantModules } }),
    },
  };

  const auth = new AuthService(
    prisma as never,
    {} as never,
    {} as never,
    { get: () => 'core' } as never,
    {} as never,
  );
  const whenAppDisabled = await auth.menus({ sub: 'user' }, context);
  assert.deepEqual(whenAppDisabled.map(({ menuKey }) => menuKey), ['system']);

  appModules = { support: true };
  tenantModules = { support: false };
  const whenTenantDisabled = await auth.menus({ sub: 'user' }, context);
  assert.deepEqual(whenTenantDisabled.map(({ menuKey }) => menuKey), ['system']);

  tenantModules = { support: true };
  const whenReEnabled = await auth.menus({ sub: 'user' }, context);
  assert.deepEqual(whenReEnabled.map(({ menuKey }) => menuKey), ['system', 'support']);
  assert.equal(whenReEnabled[1].componentKey, 'support');
  assert.equal(whenReEnabled[1].moduleId, 'support');
});
