import assert from 'node:assert/strict';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { test } from 'node:test';
import { TenantContext } from '../../common/types/authenticated-request';
import { PermissionService } from './permission.service';

function makePermissionFixture() {
  const roles = [
    { id: 'role-sa', appId: 'app-1', tenantId: null, roleKey: 'platform_super_admin', dataScope: 'platform', isBuiltin: true, status: 'active' },
    { id: 'role-app', appId: 'app-1', tenantId: null, roleKey: 'app_admin', dataScope: 'app', isBuiltin: false, status: 'active' },
    { id: 'role-owner-1', appId: 'app-1', tenantId: 'tenant-1', roleKey: 'tenant_owner', dataScope: 'tenant', isBuiltin: true, status: 'active' },
    { id: 'role-admin-1', appId: 'app-1', tenantId: 'tenant-1', roleKey: 'tenant_admin', dataScope: 'tenant', isBuiltin: true, status: 'active' },
    { id: 'role-custom-1', appId: 'app-1', tenantId: 'tenant-1', roleKey: 'custom_1', dataScope: 'tenant', isBuiltin: false, status: 'active' },
    { id: 'role-custom-2', appId: 'app-1', tenantId: 'tenant-2', roleKey: 'custom_2', dataScope: 'tenant', isBuiltin: false, status: 'active' },
    { id: 'role-tpl-admin', appId: 'app-1', tenantId: null, roleKey: 'tenant_admin', dataScope: 'tenant', isBuiltin: true, status: 'active' },
  ];
  const permissions = [
    { id: 'p-read', permissionKey: 'tenant.read', status: 'active' },
    { id: 'p-role-update', permissionKey: 'permission.role.update', status: 'active' },
    { id: 'p-app-create', permissionKey: 'app.create', status: 'active' },
    { id: 'p-inactive', permissionKey: 'legacy.perm', status: 'disabled' },
  ];
  const rolePermissions: Array<{ roleId: string; permissionId: string }> = [
    { roleId: 'role-owner-1', permissionId: 'p-read' },
    { roleId: 'role-owner-1', permissionId: 'p-role-update' },
    { roleId: 'role-app', permissionId: 'p-read' },
    { roleId: 'role-app', permissionId: 'p-role-update' },
    { roleId: 'role-custom-1', permissionId: 'p-read' },
  ];
  const memberships = [
    { id: 'm-sa', appId: 'app-1', tenantId: null, userId: 'user-sa', roleId: 'role-sa', status: 'active' },
    { id: 'm-app', appId: 'app-1', tenantId: null, userId: 'user-app', roleId: 'role-app', status: 'active' },
    { id: 'm-owner', appId: 'app-1', tenantId: 'tenant-1', userId: 'user-owner', roleId: 'role-owner-1', status: 'active' },
  ];

  const tx = {
    role: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        roles.find((r) => r.id === where.id) ?? null,
      findMany: async ({ where }: { where: { id?: { in: string[] }; roleKey?: string; dataScope?: string; tenantId?: string | null; status?: string; appId?: string } }) =>
        roles.filter(
          (r) =>
            (!where.id || where.id.in.includes(r.id)) &&
            (!where.roleKey || r.roleKey === where.roleKey) &&
            (!where.dataScope || r.dataScope === where.dataScope) &&
            (where.tenantId === undefined || r.tenantId === where.tenantId) &&
            (!where.appId || r.appId === where.appId) &&
            (!where.status || r.status === where.status),
        ),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const created = { id: `role-${roles.length + 1}`, status: 'active', isBuiltin: false, ...data } as (typeof roles)[number];
        roles.push(created);
        return created;
      },
    },
    permission: {
      findMany: async ({ where }: { where: { id?: { in: string[] }; status?: string; OR?: Array<{ status?: string; id?: { in: string[] } }> } }) =>
        permissions.filter((p) => {
          if (where.id && !where.id.in.includes(p.id)) return false;
          if (where.status && p.status !== where.status) return false;
          if (where.OR) {
            return where.OR.some((clause) => (clause.status ? p.status === clause.status : clause.id?.in.includes(p.id)));
          }
          return true;
        }),
      create: async ({ data }: { data: Record<string, unknown> }) => ({ id: 'p-new', ...data }),
    },
    tenantMembership: {
      findMany: async ({ where }: { where: { userId?: string; roleId?: { in: string[] }; appId?: string; tenantId?: string | null; status?: string } }) =>
        memberships.filter(
          (m) =>
            (!where.userId || m.userId === where.userId) &&
            (!where.roleId || where.roleId.in.includes(m.roleId)) &&
            (!where.appId || m.appId === where.appId) &&
            (where.tenantId === undefined || m.tenantId === where.tenantId) &&
            (!where.status || m.status === where.status),
        ),
    },
    rolePermission: {
      findMany: async ({ where }: { where: { roleId: string | { in: string[] } } }) => {
        const ids = typeof where.roleId === 'string' ? [where.roleId] : where.roleId.in;
        return rolePermissions.filter((rp) => ids.includes(rp.roleId));
      },
      deleteMany: async ({ where }: { where: { roleId: string; permissionId?: { notIn: string[] } } }) => {
        for (let i = rolePermissions.length - 1; i >= 0; i--) {
          const item = rolePermissions[i];
          if (item.roleId === where.roleId && (!where.permissionId || !where.permissionId.notIn.includes(item.permissionId))) {
            rolePermissions.splice(i, 1);
          }
        }
        return { count: 1 };
      },
      createMany: async ({ data }: { data: Array<{ roleId: string; permissionId: string }> }) => {
        for (const item of data) {
          if (!rolePermissions.some((rp) => rp.roleId === item.roleId && rp.permissionId === item.permissionId)) {
            rolePermissions.push(item);
          }
        }
        return { count: data.length };
      },
    },
  };

  const prisma = {
    ...tx,
    $transaction: async <T>(fn: (client: typeof tx) => Promise<T>) => fn(tx),
  };

  return { service: new PermissionService(prisma as never), rolePermissions };
}

const ownerCtx: TenantContext = {
  appId: 'app-1',
  tenantId: 'tenant-1',
  userId: 'user-owner',
  isPlatform: false,
  isAppScope: false,
  roleIds: ['role-owner-1'],
};

const appAdminCtx: TenantContext = {
  appId: 'app-1',
  tenantId: null,
  userId: 'user-app',
  isPlatform: false,
  isAppScope: true,
  roleIds: ['role-app'],
};

const superAdminCtx: TenantContext = {
  appId: 'app-1',
  tenantId: null,
  userId: 'user-sa',
  isPlatform: true,
  isSuperAdmin: true,
  isAppScope: false,
  roleIds: ['role-sa'],
};

test('PermissionService blocks non-super-admin role/permission escalation and cross-tenant reads', async () => {
  const { service } = makePermissionFixture();

  await assert.rejects(
    () => service.createPermission({ permissionKey: 'x.y', name: 'XY', module: 'x', action: 'y' }, ownerCtx),
    ForbiddenException,
  );
  await assert.rejects(
    () => service.createRole({ roleKey: 'platform_hacker', name: 'Hacker', dataScope: 'platform' }, ownerCtx),
    ForbiddenException,
  );
  await assert.rejects(
    () => service.createRole({ roleKey: 'app_hacker', name: 'App Hacker', dataScope: 'app' }, ownerCtx),
    ForbiddenException,
  );
  await assert.rejects(() => service.rolePermissions('role-custom-2', ownerCtx), ForbiddenException);

  const created = await service.createRole(
    { appId: 'app-other', tenantId: 'tenant-2', roleKey: 'custom_ok', name: 'Custom', isBuiltin: true },
    ownerCtx,
  );
  assert.equal(created.appId, 'app-1');
  assert.equal(created.tenantId, 'tenant-1');
  assert.equal(created.isBuiltin, false);
});

test('PermissionService blocks privilege escalation, builtin tampering, and out-of-scope grants', async () => {
  const { service, rolePermissions } = makePermissionFixture();

  // Cannot grant permissions caller does not hold
  await assert.rejects(
    () => service.grantPermissions('role-custom-1', ['p-app-create'], ownerCtx),
    ForbiddenException,
  );
  // Cannot grant inactive permission
  await assert.rejects(
    () => service.grantPermissions('role-custom-1', ['p-inactive'], ownerCtx),
    NotFoundException,
  );
  // Cannot modify platform role, tenant_owner, or built-in roles (including template roles for app admin)
  await assert.rejects(
    () => service.grantPermissions('role-sa', ['p-read'], ownerCtx),
    ForbiddenException,
  );
  await assert.rejects(
    () => service.grantPermissions('role-owner-1', ['p-read'], ownerCtx),
    ForbiddenException,
  );
  await assert.rejects(
    () => service.grantPermissions('role-admin-1', ['p-read'], ownerCtx),
    ForbiddenException,
  );
  await assert.rejects(
    () => service.grantPermissions('role-tpl-admin', ['p-read'], appAdminCtx),
    ForbiddenException,
  );
  // Non-super-admin cannot replace (PUT) custom role permissions
  await assert.rejects(
    () => service.grantPermissions('role-custom-1', ['p-read'], ownerCtx, true),
    ForbiddenException,
  );
  // Spoofed superAdmin flag without DB membership is rejected
  await assert.rejects(
    () =>
      service.grantPermissions(
        'role-custom-1',
        ['p-read'],
        { ...ownerCtx, isPlatform: true, isSuperAdmin: true },
        true,
      ),
    ForbiddenException,
  );
  // Caller without DB membership cannot even perform an empty grant
  await assert.rejects(
    () => service.grantPermissions('role-custom-1', [], { ...ownerCtx, userId: 'ghost-user' }),
    ForbiddenException,
  );

  // Tenant owner can grant a subset of own active permissions to a custom role in same tenant
  const granted = await service.grantPermissions('role-custom-1', ['p-role-update'], ownerCtx);
  assert.ok(granted.some((g) => g.permissionId === 'p-role-update'));

  // Super admin cannot replace builtin role, but can replace custom role permissions
  await assert.rejects(
    () => service.grantPermissions('role-admin-1', ['p-read'], superAdminCtx, true),
    ForbiddenException,
  );
  const replaced = await service.grantPermissions('role-custom-1', ['p-app-create'], superAdminCtx, true);
  assert.deepEqual(replaced.map((g) => g.permissionId), ['p-app-create']);
  assert.equal(rolePermissions.filter((g) => g.roleId === 'role-custom-1').length, 1);

  // Once custom role holds p-app-create (outside ownerCtx), tenant owner cannot mutate it further
  await assert.rejects(
    () => service.grantPermissions('role-custom-1', ['p-read'], ownerCtx),
    ForbiddenException,
  );
});
