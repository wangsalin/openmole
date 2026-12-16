import assert from 'node:assert/strict';
import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { test } from 'node:test';
import { PermissionGuard } from './guards/permission.guard';
import {
  REQUIRED_ANY_PERMISSIONS_KEY,
} from './decorators/require-any-permissions.decorator';
import { REQUIRED_PERMISSIONS_KEY } from './decorators/require-permissions.decorator';
import {
  isPlatformStaff,
  isSuperAdmin,
  isValidRoleMembership,
  resolveTenantContext,
} from './tenant-context';
import { assertTenantScopedAccess, requireTenantWriteScope, tenantScopedQuery } from './tenant-scope';
import { AuthenticatedRequest, RequestUser, TenantContext } from './types/authenticated-request';

function makeExecutionContext(request: AuthenticatedRequest): ExecutionContext {
  return {
    getHandler: () => (() => undefined),
    getClass: () => class DummyController {},
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
}

test('resolveTenantContext supports non-super-admin platform roles across app-wide contexts', () => {
  const user: RequestUser = {
    sub: 'user-1',
    roles: [
      { id: 'role-platform-viewer', roleKey: 'platform_viewer', dataScope: 'platform', appId: 'app-1', tenantId: null, status: 'active' },
    ],
    memberships: [
      { id: 'm-1', userId: 'user-1', appId: 'app-1', tenantId: null, roleId: 'role-platform-viewer' },
    ],
  };

  assert.equal(isSuperAdmin(user), false);
  assert.equal(isPlatformStaff(user), true);
  const homeContext = resolveTenantContext(user, {});
  assert.equal(homeContext.appId, 'app-1');
  assert.equal(homeContext.tenantId, null);
  assert.equal(homeContext.isPlatform, true);
  assert.equal(homeContext.isSuperAdmin, false);
  assert.deepEqual(homeContext.roleIds, ['role-platform-viewer']);

  const otherAppContext = resolveTenantContext(user, {
    'x-app-id': 'app-2',
    'x-tenant-id': '',
  });
  assert.equal(otherAppContext.appId, 'app-2');
  assert.equal(otherAppContext.tenantId, null);
  assert.equal(otherAppContext.isPlatform, true);
  assert.equal(otherAppContext.isSuperAdmin, false);

  const tenantContext = resolveTenantContext(user, {
    'x-app-id': 'app-2',
    'x-tenant-id': 'tenant-2',
  });
  assert.equal(tenantContext.appId, 'app-2');
  assert.equal(tenantContext.tenantId, 'tenant-2');
  assert.equal(tenantContext.isPlatform, true);
});

test('resolveTenantContext isolates tenant members from spoofing tenantId=null or other tenants', () => {
  const user: RequestUser = {
    sub: 'user-tenant',
    roles: [
      { id: 'role-owner', roleKey: 'tenant_owner', dataScope: 'tenant', appId: 'app-1', tenantId: 'tenant-1', status: 'active', isBuiltin: true },
    ],
    memberships: [
      { id: 'm-1', userId: 'user-tenant', appId: 'app-1', tenantId: 'tenant-1', roleId: 'role-owner' },
    ],
    activeContext: { appId: 'app-1', tenantId: 'tenant-1' },
  };

  const resolved = resolveTenantContext(user, {});
  assert.equal(resolved.appId, 'app-1');
  assert.equal(resolved.tenantId, 'tenant-1');
  assert.equal(resolved.isPlatform, false);
  assert.equal(resolved.isAppScope, false);
  assert.deepEqual(resolved.roleIds, ['role-owner']);

  assert.throws(() => resolveTenantContext(user, { 'x-tenant-id': '' }), ForbiddenException);
  assert.throws(() => resolveTenantContext(user, { 'x-tenant-id': 'tenant-2' }), ForbiddenException);
  assert.throws(() => resolveTenantContext(user, { 'x-app-id': 'app-2', 'x-tenant-id': 'tenant-1' }), ForbiddenException);
});

test('resolveTenantContext supports app-scope admins at tenantId=null and within their app only', () => {
  const user: RequestUser = {
    sub: 'user-app',
    roles: [
      { id: 'role-app', roleKey: 'app_admin', dataScope: 'app', appId: 'app-1', tenantId: null, status: 'active' },
    ],
    memberships: [
      { id: 'm-app', userId: 'user-app', appId: 'app-1', tenantId: null, roleId: 'role-app' },
    ],
    activeContext: { appId: 'app-1', tenantId: null },
  };

  const appWide = resolveTenantContext(user, {});
  assert.equal(appWide.appId, 'app-1');
  assert.equal(appWide.tenantId, null);
  assert.equal(appWide.isAppScope, true);
  assert.equal(appWide.isPlatform, false);

  const tenantScoped = resolveTenantContext(user, { 'x-tenant-id': 'tenant-9' });
  assert.equal(tenantScoped.appId, 'app-1');
  assert.equal(tenantScoped.tenantId, 'tenant-9');
  assert.equal(tenantScoped.isAppScope, false);

  assert.throws(() => resolveTenantContext(user, { 'x-app-id': 'app-2' }), ForbiddenException);
});

test('isValidRoleMembership rejects inactive/disabled roles and non-template cross-tenant roles', () => {
  const membership = { userId: 'u1', appId: 'app-1', tenantId: 't-1', roleId: 'r-1' };
  assert.equal(
    isValidRoleMembership(membership, { id: 'r-1', roleKey: 'tenant_admin', appId: 'app-1', tenantId: null, isBuiltin: true, status: 'active' }),
    true,
  );
  assert.equal(
    isValidRoleMembership(membership, { id: 'r-1', roleKey: 'tenant_admin', appId: 'app-1', tenantId: null, isBuiltin: true, status: 'disabled' }),
    false,
  );
  assert.equal(
    isValidRoleMembership(membership, { id: 'r-1', roleKey: 'custom_role', appId: 'app-1', tenantId: null, isBuiltin: false, status: 'active' }),
    false,
  );
  assert.equal(
    isValidRoleMembership(membership, { id: 'r-1', roleKey: 'tenant_admin', appId: 'app-2', tenantId: null, isBuiltin: true, status: 'active' }),
    false,
  );
});

test('PermissionGuard enforces active DB permissions and logs denied events', async () => {
  const auditEvents: Array<Record<string, unknown>> = [];
  const reflector = {
    getAllAndOverride: () => ['tenant.member.update'],
  } as unknown as Reflector;
  const audit = {
    writeSecurityEvent: async (event: Record<string, unknown>) => {
      auditEvents.push(event);
    },
  };
  let grantedKeys = ['tenant.read'];
  const prisma = {
    rolePermission: {
      findMany: async () => [{ permissionId: 'perm-1' }],
    },
    permission: {
      findMany: async () => grantedKeys.map((permissionKey) => ({ permissionKey })),
    },
  };
  const guard = new PermissionGuard(reflector, prisma as never, audit as never);

  const unauthReq: AuthenticatedRequest = { headers: {}, method: 'PATCH', url: '/admin/v1/tenants/t1/members/m1' };
  await assert.rejects(() => guard.canActivate(makeExecutionContext(unauthReq)), UnauthorizedException);
  assert.equal(auditEvents.at(-1)?.action, 'auth.permission.denied');

  const tenantReq: AuthenticatedRequest = {
    headers: {},
    method: 'PATCH',
    url: '/admin/v1/tenants/t1/members/m1',
    user: {
      sub: 'u1',
      roles: [{ id: 'r1', roleKey: 'tenant_member', dataScope: 'tenant', appId: 'app-1', tenantId: 't1', status: 'active' }],
      memberships: [{ userId: 'u1', appId: 'app-1', tenantId: 't1', roleId: 'r1' }],
    },
  };
  await assert.rejects(() => guard.canActivate(makeExecutionContext(tenantReq)), ForbiddenException);
  assert.equal((auditEvents.at(-1)?.after as { reason: string }).reason, 'insufficient_permissions');

  grantedKeys = ['tenant.member.update'];
  assert.equal(await guard.canActivate(makeExecutionContext(tenantReq)), true);

  const superAdminReq: AuthenticatedRequest = {
    headers: {},
    method: 'PATCH',
    url: '/admin/v1/tenants/t1/members/m1',
    user: {
      sub: 'sa',
      roles: [{ id: 'r-sa', roleKey: 'platform_super_admin', dataScope: 'platform', appId: 'app-1', tenantId: null, status: 'active' }],
      memberships: [{ userId: 'sa', appId: 'app-1', tenantId: null, roleId: 'r-sa' }],
    },
  };
  grantedKeys = [];
  assert.equal(await guard.canActivate(makeExecutionContext(superAdminReq)), true);
});

test('PermissionGuard supports any-of permission metadata', async () => {
  const metadata = new Map<string, string[]>([
    [REQUIRED_PERMISSIONS_KEY, []],
    [
      REQUIRED_ANY_PERMISSIONS_KEY,
      ['developer.api_key.read', 'developer.webhook.read'],
    ],
  ]);
  const reflector = {
    getAllAndOverride: (key: string) => metadata.get(key),
  } as unknown as Reflector;
  const audit = { writeSecurityEvent: async () => undefined };
  let grantedKeys = ['developer.webhook.read'];
  const prisma = {
    rolePermission: {
      findMany: async () => [{ permissionId: 'perm-1' }],
    },
    permission: {
      findMany: async () =>
        grantedKeys.map((permissionKey) => ({ permissionKey })),
    },
  };
  const guard = new PermissionGuard(reflector, prisma as never, audit as never);
  const request: AuthenticatedRequest = {
    headers: {},
    method: 'GET',
    url: '/admin/v1/developer/catalog',
    user: {
      sub: 'u1',
      roles: [
        {
          id: 'r1',
          roleKey: 'developer',
          dataScope: 'tenant',
          appId: 'app-1',
          tenantId: 't1',
          status: 'active',
        },
      ],
      memberships: [
        {
          userId: 'u1',
          appId: 'app-1',
          tenantId: 't1',
          roleId: 'r1',
        },
      ],
    },
  };

  assert.equal(
    await guard.canActivate(makeExecutionContext(request)),
    true,
  );
  grantedKeys = ['developer.api_key.read'];
  assert.equal(
    await guard.canActivate(makeExecutionContext(request)),
    true,
  );
  grantedKeys = ['tenant.read'];
  await assert.rejects(
    () => guard.canActivate(makeExecutionContext(request)),
    ForbiddenException,
  );
});

test('tenantScopedQuery, assertTenantScopedAccess, and requireTenantWriteScope reject cross-tenant and missing scope', () => {
  const tenantCtx: TenantContext = {
    appId: 'app-1',
    tenantId: 'tenant-1',
    userId: 'u1',
    isPlatform: false,
    isAppScope: false,
    roleIds: ['r1'],
  };
  assert.deepEqual(tenantScopedQuery({ appId: 'app-2', tenantId: 'tenant-2' }, tenantCtx), {
    appId: 'app-1',
    tenantId: 'tenant-1',
  });
  assert.throws(() => assertTenantScopedAccess({ appId: 'app-1', tenantId: 'tenant-2' }, tenantCtx), ForbiddenException);
  assert.throws(() => assertTenantScopedAccess({ appId: 'app-2', tenantId: 'tenant-1' }, tenantCtx), ForbiddenException);
  assert.throws(() => assertTenantScopedAccess({ appId: 'app-1', tenantId: null }, tenantCtx), ForbiddenException);

  const malformedNoTenantCtx: TenantContext = {
    appId: 'app-1',
    tenantId: null,
    userId: 'u1',
    isPlatform: false,
    isAppScope: false,
    roleIds: ['r1'],
  };
  assert.throws(() => tenantScopedQuery({}, malformedNoTenantCtx), ForbiddenException);
  assert.throws(() => assertTenantScopedAccess({ appId: 'app-1', tenantId: null }, malformedNoTenantCtx), ForbiddenException);
  assert.throws(() => requireTenantWriteScope({ appId: 'app-1', tenantId: null, isPlatform: false, isAppScope: true, roleIds: ['r-app'] }), ForbiddenException);
});

test('platform app-wide scope can access tenants in its current app only', () => {
  const platformContext: TenantContext = {
    appId: 'app-1',
    tenantId: null,
    userId: 'u-platform',
    isPlatform: true,
    isSuperAdmin: false,
    roleIds: ['r-platform'],
  };
  assert.deepEqual(tenantScopedQuery({ appId: 'app-2' }, platformContext), {
    appId: 'app-1',
    tenantId: undefined,
  });
  assert.doesNotThrow(() =>
    assertTenantScopedAccess(
      { appId: 'app-1', tenantId: 'tenant-1' },
      platformContext,
    ),
  );
  assert.throws(
    () =>
      assertTenantScopedAccess(
        { appId: 'app-2', tenantId: 'tenant-2' },
        platformContext,
      ),
    ForbiddenException,
  );
});

test('super administrators inherit the active context unless query filters override it', () => {
  const superAdminContext: TenantContext = {
    appId: 'app-1',
    tenantId: 'tenant-1',
    userId: 'super-admin',
    isPlatform: true,
    isSuperAdmin: true,
    roleIds: ['r-super-admin'],
  };

  assert.deepEqual(tenantScopedQuery({}, superAdminContext), {
    appId: 'app-1',
    tenantId: 'tenant-1',
  });
  assert.deepEqual(
    tenantScopedQuery(
      { appId: 'app-2', tenantId: 'tenant-2' },
      superAdminContext,
    ),
    {
      appId: 'app-2',
      tenantId: 'tenant-2',
    },
  );
  assert.deepEqual(
    tenantScopedQuery({ appId: 'app-2' }, superAdminContext),
    {
      appId: 'app-2',
      tenantId: undefined,
    },
    'Changing App must not carry the previous App tenant context',
  );
  assert.deepEqual(
    tenantScopedQuery({ tenantId: null }, superAdminContext),
    {
      appId: 'app-1',
      tenantId: undefined,
    },
    'An explicit null tenant filter should clear the active tenant',
  );
});
