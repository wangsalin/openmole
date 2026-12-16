import assert from 'node:assert/strict';
import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { test } from 'node:test';
import { AuthService } from './auth.service';
import { JwtStrategy } from './jwt.strategy';

function makeStrategy(state: {
  user?: {
    id: string;
    email: string;
    displayName: string;
    authVersion: number;
    status: string;
    deletedAt: Date | null;
  } | null;
  memberships?: Array<{ id: string; appId: string; tenantId: string | null; userId: string; roleId: string; status: string }>;
  roles?: Array<{ id: string; roleKey: string; dataScope: string; appId: string; tenantId: string | null; status: string; isBuiltin: boolean }>;
  apps?: Array<{ id: string; status: string }>;
  tenants?: Array<{ id: string; appId: string; status: string; deletedAt: Date | null }>;
  sessions?: Array<{
    id: string;
    userId: string;
    authVersion: number;
    appId: string | null;
    tenantId: string | null;
    revokedAt: Date | null;
    expiresAt: Date;
  }>;
}) {
  const prisma = {
    user: { findUnique: async () => state.user ?? null },
    tenantMembership: { findMany: async () => state.memberships ?? [] },
    role: { findMany: async () => state.roles ?? [] },
    app: {
      findMany: async () => state.apps ?? [],
      findFirst: async ({ where }: { where: { id: string } }) =>
        (state.apps ?? []).find((app) => app.id === where.id && app.status === 'active') ?? null,
    },
    tenant: {
      findMany: async () => state.tenants ?? [],
      findFirst: async ({ where }: { where: { id: string; appId: string } }) =>
        (state.tenants ?? []).find(
          (tenant) =>
            tenant.id === where.id &&
            tenant.appId === where.appId &&
            tenant.status === 'active' &&
            tenant.deletedAt === null,
        ) ?? null,
    },
    userSession: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        (state.sessions ?? []).find((session) => session.id === where.id) ??
        null,
    },
  };
  const config = { get: (key: string) => (key === 'JWT_SECRET' ? 'unit-test-secret-with-at-least-32-bytes' : undefined) };
  return new JwtStrategy(config as never, prisma as never);
}

test('JwtStrategy enforces authVersion match and filters disabled tenants/apps', async () => {
  const activeRole = {
    id: 'r-owner',
    roleKey: 'tenant_owner',
    dataScope: 'tenant',
    appId: 'app-1',
    tenantId: 't-1',
    status: 'active',
    isBuiltin: true,
  };
  const activeMembership = {
    id: 'm-1',
    appId: 'app-1',
    tenantId: 't-1',
    userId: 'user-1',
    roleId: 'r-owner',
    status: 'active',
  };
  const strategy = makeStrategy({
    user: { id: 'user-1', email: 'u@example.com', displayName: 'User', authVersion: 3, status: 'active', deletedAt: null },
    memberships: [activeMembership],
    roles: [activeRole],
    apps: [{ id: 'app-1', status: 'active' }],
    tenants: [{ id: 't-1', appId: 'app-1', status: 'active', deletedAt: null }],
    sessions: [
      {
        id: 'session-1',
        userId: 'user-1',
        authVersion: 3,
        appId: 'app-1',
        tenantId: 't-1',
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
      },
    ],
  });

  await assert.rejects(
    () => strategy.validate({ sub: 'user-1', authVersion: 2, sessionId: 'session-1' }),
    UnauthorizedException,
  );
  await assert.rejects(() => strategy.validate({ sub: 'user-1' }), UnauthorizedException);

  const validated = await strategy.validate({
    sub: 'user-1',
    sessionId: 'session-1',
    authVersion: 3,
    activeContext: { appId: 'app-1', tenantId: 't-1' },
  });
  assert.equal(validated.sub, 'user-1');
  assert.equal(validated.authVersion, 3);
  assert.deepEqual(validated.activeContext, { appId: 'app-1', tenantId: 't-1' });
  assert.equal(validated.memberships?.length, 1);

  const disabledTenantStrategy = makeStrategy({
    user: { id: 'user-1', email: 'u@example.com', displayName: 'User', authVersion: 3, status: 'active', deletedAt: null },
    memberships: [activeMembership],
    roles: [activeRole],
    apps: [{ id: 'app-1', status: 'active' }],
    tenants: [],
    sessions: [
      {
        id: 'session-1',
        userId: 'user-1',
        authVersion: 3,
        appId: 'app-1',
        tenantId: 't-1',
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
      },
    ],
  });
  const withoutDisabledTenant = await disabledTenantStrategy.validate({
    sub: 'user-1',
    sessionId: 'session-1',
    authVersion: 3,
    activeContext: { appId: 'app-1', tenantId: 't-1' },
  });
  assert.equal(withoutDisabledTenant.memberships?.length, 0);
  assert.equal(withoutDisabledTenant.activeContext, undefined);
});

test('JwtStrategy accepts active platform-role contexts outside the home app', async () => {
  const strategy = makeStrategy({
    user: {
      id: 'operator-1',
      email: 'operator@example.com',
      displayName: 'Operator',
      authVersion: 1,
      status: 'active',
      deletedAt: null,
    },
    memberships: [
      {
        id: 'm-platform',
        appId: 'app-1',
        tenantId: null,
        userId: 'operator-1',
        roleId: 'r-platform',
        status: 'active',
      },
    ],
    roles: [
      {
        id: 'r-platform',
        roleKey: 'platform_operator',
        dataScope: 'platform',
        appId: 'app-1',
        tenantId: null,
        status: 'active',
        isBuiltin: true,
      },
    ],
    apps: [
      { id: 'app-1', status: 'active' },
      { id: 'app-2', status: 'active' },
    ],
    tenants: [
      { id: 't-2', appId: 'app-2', status: 'active', deletedAt: null },
    ],
    sessions: [
      {
        id: 'session-app',
        userId: 'operator-1',
        authVersion: 1,
        appId: 'app-2',
        tenantId: null,
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
      },
      {
        id: 'session-tenant',
        userId: 'operator-1',
        authVersion: 1,
        appId: 'app-2',
        tenantId: 't-2',
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
      },
    ],
  });

  const appContext = await strategy.validate({
    sub: 'operator-1',
    sessionId: 'session-app',
    authVersion: 1,
    activeContext: { appId: 'app-2', tenantId: null },
  });
  assert.deepEqual(appContext.activeContext, {
    appId: 'app-2',
    tenantId: null,
  });

  const tenantContext = await strategy.validate({
    sub: 'operator-1',
    sessionId: 'session-tenant',
    authVersion: 1,
    activeContext: { appId: 'app-2', tenantId: 't-2' },
  });
  assert.deepEqual(tenantContext.activeContext, {
    appId: 'app-2',
    tenantId: 't-2',
  });
});

test('AuthService logout revokes the current session and changePassword revokes every session', async () => {
  let authVersion = 1;
  let passwordHash = await (await import('bcryptjs')).hash('OldPassword123!', 4);
  const prisma = {
    user: {
      findUnique: async () => ({ id: 'u1', email: 'u@example.com', status: 'active', passwordHash, authVersion }),
      updateMany: async ({ data }: { data: { authVersion?: { increment: number } } }) => {
        if (data.authVersion?.increment) authVersion += data.authVersion.increment;
        return { count: 1 };
      },
      update: async ({ data }: { data: { passwordHash?: string; authVersion?: { increment: number } } }) => {
        if (data.passwordHash) passwordHash = data.passwordHash;
        if (data.authVersion?.increment) authVersion += data.authVersion.increment;
        return { id: 'u1', authVersion };
      },
    },
    userSession: {
      updateMany: async () => ({ count: 1 }),
    },
    $transaction: async <T>(callback: (transaction: unknown) => Promise<T>) =>
      callback(prisma),
  };
  const audit = { writeSecurityEvent: async () => ({}) };
  const policy = {
    getStoredPolicy: async () => ({
      emailPasswordEnabled: true,
      passwordMinLength: 8,
      sessionHours: 168,
    }),
    assertPassword: async (password: string) => {
      if (password.length < 8) throw new BadRequestException('Password too short');
    },
  };
  const auth = new AuthService(
    prisma as never,
    {} as never,
    audit as never,
    { get: () => undefined } as never,
    policy as never,
  );

  await auth.logout({
    sub: 'u1',
    sessionId: 'session-1',
    email: 'u@example.com',
  });
  assert.equal(authVersion, 1);

  await assert.rejects(
    () => auth.changePassword({ sub: 'u1' }, { currentPassword: 'WrongPassword', newPassword: 'NewPassword123!' }),
    UnauthorizedException,
  );
  assert.equal(authVersion, 1);

  await auth.changePassword({ sub: 'u1' }, { currentPassword: 'OldPassword123!', newPassword: 'NewPassword123!' });
  assert.equal(authVersion, 2);
});

test('AuthService switchContext enforces tenantId=null restrictions by role scope', async () => {
  const state = {
    user: { id: 'u1', email: 'u1@example.com', displayName: 'U1', status: 'active', deletedAt: null, authVersion: 1 },
    apps: [
      { id: 'app-1', status: 'active' },
      { id: 'app-2', status: 'active' },
      { id: 'app-disabled', status: 'disabled' },
    ],
    tenants: [
      { id: 't-1', appId: 'app-1', status: 'active', deletedAt: null },
      { id: 't-2', appId: 'app-2', status: 'active', deletedAt: null },
    ],
    roles: [] as Array<{ id: string; roleKey: string; dataScope: string; appId: string; tenantId: string | null; status: string; isBuiltin: boolean }>,
    memberships: [] as Array<{ id: string; appId: string; tenantId: string | null; userId: string; roleId: string; status: string }>,
  };

  const prisma = {
    user: { findUniqueOrThrow: async () => state.user },
    app: {
      findUnique: async ({ where }: { where: { id: string } }) => state.apps.find((a) => a.id === where.id) ?? null,
      findFirst: async ({ where }: { where: { id: string; status: string } }) =>
        state.apps.find((a) => a.id === where.id && a.status === where.status) ?? null,
      findMany: async () => state.apps.filter((a) => a.status === 'active'),
    },
    tenant: {
      findFirst: async ({ where }: { where: { id: string; appId: string } }) =>
        state.tenants.find((t) => t.id === where.id && t.appId === where.appId && t.status === 'active' && !t.deletedAt) ?? null,
      findMany: async () => state.tenants.filter((t) => t.status === 'active' && !t.deletedAt),
    },
    role: { findMany: async () => state.roles },
    tenantMembership: { findMany: async () => state.memberships },
    userSession: {
      create: async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'session-new',
        ...data,
      }),
      updateMany: async () => ({ count: 1 }),
    },
  };
  const policy = {
    getStoredPolicy: async () => ({
      emailPasswordEnabled: true,
      passwordMinLength: 8,
      sessionHours: 168,
    }),
    assertPassword: async () => undefined,
  };
  const auth = new AuthService(
    prisma as never,
    { signAsync: async (payload: unknown) => JSON.stringify(payload) } as never,
    { writeSecurityEvent: async () => ({}) } as never,
    { get: () => undefined } as never,
    policy as never,
  );

  // Tenant-only user cannot switch to tenantId=null
  state.roles = [{ id: 'r-t1', roleKey: 'tenant_owner', dataScope: 'tenant', appId: 'app-1', tenantId: 't-1', status: 'active', isBuiltin: true }];
  state.memberships = [{ id: 'm-1', appId: 'app-1', tenantId: 't-1', userId: 'u1', roleId: 'r-t1', status: 'active' }];
  await assert.rejects(() => auth.switchContext({ sub: 'u1' }, { appId: 'app-1' }), ForbiddenException);

  // Non-super-admin platform role can switch across apps and active tenants.
  state.roles = [{ id: 'r-p', roleKey: 'platform_operator', dataScope: 'platform', appId: 'app-1', tenantId: null, status: 'active', isBuiltin: true }];
  state.memberships = [{ id: 'm-p', appId: 'app-1', tenantId: null, userId: 'u1', roleId: 'r-p', status: 'active' }];
  const operatorApp2 = await auth.switchContext({ sub: 'u1' }, { appId: 'app-2' });
  assert.deepEqual(operatorApp2.activeContext, { appId: 'app-2', tenantId: null });
  const operatorTenant2 = await auth.switchContext(
    { sub: 'u1' },
    { appId: 'app-2', tenantId: 't-2' },
  );
  assert.deepEqual(operatorTenant2.activeContext, {
    appId: 'app-2',
    tenantId: 't-2',
  });

  // Finance is also platform staff, but remains distinct from super admin.
  state.roles = [{ id: 'r-finance', roleKey: 'platform_finance', dataScope: 'platform', appId: 'app-1', tenantId: null, status: 'active', isBuiltin: true }];
  state.memberships = [{ id: 'm-finance', appId: 'app-1', tenantId: null, userId: 'u1', roleId: 'r-finance', status: 'active' }];
  const financeTenant2 = await auth.switchContext(
    { sub: 'u1' },
    { appId: 'app-2', tenantId: 't-2' },
  );
  assert.deepEqual(financeTenant2.activeContext, {
    appId: 'app-2',
    tenantId: 't-2',
  });

  // App-scope admin can switch to tenantId=null for own app, not another app or unjoined tenant
  state.roles = [{ id: 'r-app', roleKey: 'app_admin', dataScope: 'app', appId: 'app-1', tenantId: null, status: 'active', isBuiltin: false }];
  state.memberships = [{ id: 'm-app', appId: 'app-1', tenantId: null, userId: 'u1', roleId: 'r-app', status: 'active' }];
  const appSession = await auth.switchContext({ sub: 'u1' }, { appId: 'app-1' });
  assert.deepEqual(appSession.activeContext, { appId: 'app-1', tenantId: null });
  await assert.rejects(() => auth.switchContext({ sub: 'u1' }, { appId: 'app-2' }), ForbiddenException);
  await assert.rejects(() => auth.switchContext({ sub: 'u1' }, { appId: 'app-1', tenantId: 't-1' }), ForbiddenException);

  // Platform super admin can switch to any active app/tenant or tenantId=null, but not disabled app
  state.roles = [{ id: 'r-sa', roleKey: 'platform_super_admin', dataScope: 'platform', appId: 'app-1', tenantId: null, status: 'active', isBuiltin: true }];
  state.memberships = [{ id: 'm-sa', appId: 'app-1', tenantId: null, userId: 'u1', roleId: 'r-sa', status: 'active' }];
  const saApp2 = await auth.switchContext({ sub: 'u1' }, { appId: 'app-2' });
  assert.deepEqual(saApp2.activeContext, { appId: 'app-2', tenantId: null });
  const saTenant2 = await auth.switchContext({ sub: 'u1' }, { appId: 'app-2', tenantId: 't-2' });
  assert.deepEqual(saTenant2.activeContext, { appId: 'app-2', tenantId: 't-2' });
  await assert.rejects(() => auth.switchContext({ sub: 'u1' }, { appId: 'app-disabled' }), BadRequestException);
});

test('JwtStrategy rejects a revoked session even when authVersion is unchanged', async () => {
  const strategy = makeStrategy({
    user: {
      id: 'user-1',
      email: 'u@example.com',
      displayName: 'User',
      authVersion: 1,
      status: 'active',
      deletedAt: null,
    },
    sessions: [
      {
        id: 'session-revoked',
        userId: 'user-1',
        authVersion: 1,
        appId: null,
        tenantId: null,
        revokedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      },
    ],
  });
  await assert.rejects(
    () =>
      strategy.validate({
        sub: 'user-1',
        sessionId: 'session-revoked',
        authVersion: 1,
      }),
    UnauthorizedException,
  );
});
