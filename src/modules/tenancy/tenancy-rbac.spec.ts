import assert from 'node:assert/strict';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { test } from 'node:test';
import { TenantContext } from '../../common/types/authenticated-request';
import { TenantsService } from './tenants.service';

interface MockTenant {
  id: string;
  appId: string;
  name: string;
  contactName?: string | null;
  email?: string | null;
  phone?: string | null;
  status: string;
  expiredAt?: Date | null;
  createdAt?: Date;
  deletedAt: Date | null;
}

function makeTenancyFixture() {
  const now = new Date();
  const in3Days = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);
  const in20Days = new Date(now.getTime() + 20 * 24 * 60 * 60 * 1000);

  const userAuthVersions: Record<string, number> = {
    'user-sa': 0,
    'user-owner': 0,
    'user-admin': 0,
    'user-member': 0,
  };
  const tenants: MockTenant[] = [
    {
      id: 'tenant-1',
      appId: 'app-1',
      name: 'Tenant 1',
      contactName: 'Alice',
      email: 'alice@t1.example.com',
      phone: '13800000001',
      status: 'active',
      expiredAt: in3Days,
      createdAt: new Date(now.getTime() - 5000),
      deletedAt: null,
    },
    {
      id: 'tenant-2',
      appId: 'app-1',
      name: 'Tenant 2',
      contactName: 'Bob',
      email: 'bob@t2.example.com',
      phone: '13800000002',
      status: 'active',
      expiredAt: in20Days,
      createdAt: new Date(now.getTime() - 4000),
      deletedAt: null,
    },
  ];
  const roles = [
    { id: 'role-sa', appId: 'app-1', tenantId: null, roleKey: 'platform_super_admin', dataScope: 'platform', isBuiltin: true, status: 'active' },
    { id: 'role-app', appId: 'app-1', tenantId: null, roleKey: 'app_admin', dataScope: 'app', isBuiltin: false, status: 'active' },
    { id: 'role-owner-1', appId: 'app-1', tenantId: 'tenant-1', roleKey: 'tenant_owner', dataScope: 'tenant', isBuiltin: true, status: 'active' },
    { id: 'role-admin-1', appId: 'app-1', tenantId: 'tenant-1', roleKey: 'tenant_admin', dataScope: 'tenant', isBuiltin: true, status: 'active' },
    { id: 'role-member-1', appId: 'app-1', tenantId: 'tenant-1', roleKey: 'tenant_member', dataScope: 'own', isBuiltin: true, status: 'active' },
    { id: 'role-other-tenant', appId: 'app-1', tenantId: 'tenant-2', roleKey: 'tenant_admin', dataScope: 'tenant', isBuiltin: true, status: 'active' },
  ];
  const rolePermissions = [
    { roleId: 'role-owner-1', permissionId: 'p-read' },
    { roleId: 'role-owner-1', permissionId: 'p-update-tenant' },
    { roleId: 'role-owner-1', permissionId: 'p-member-create' },
    { roleId: 'role-owner-1', permissionId: 'p-member-update' },
    { roleId: 'role-admin-1', permissionId: 'p-read' },
    { roleId: 'role-admin-1', permissionId: 'p-member-create' },
    { roleId: 'role-admin-1', permissionId: 'p-member-update' },
    { roleId: 'role-member-1', permissionId: 'p-read' },
  ];
  const permissions = [
    { id: 'p-read', status: 'active' },
    { id: 'p-update-tenant', status: 'active' },
    { id: 'p-member-create', status: 'active' },
    { id: 'p-member-update', status: 'active' },
  ];
  const memberships = [
    { id: 'm-sa', appId: 'app-1', tenantId: null, userId: 'user-sa', roleId: 'role-sa', status: 'active' },
    { id: 'm-owner', appId: 'app-1', tenantId: 'tenant-1', userId: 'user-owner', roleId: 'role-owner-1', status: 'active' },
    { id: 'm-admin', appId: 'app-1', tenantId: 'tenant-1', userId: 'user-admin', roleId: 'role-admin-1', status: 'active' },
    { id: 'm-member', appId: 'app-1', tenantId: 'tenant-1', userId: 'user-member', roleId: 'role-member-1', status: 'active' },
  ];
  const users = [
    { id: 'user-owner', email: 'owner@example.com', status: 'active', deletedAt: null },
    { id: 'user-admin', email: 'admin@example.com', status: 'active', deletedAt: null },
    { id: 'user-member', email: 'member@example.com', status: 'active', deletedAt: null },
  ];
  const plans = [{ id: 'plan-pro', name: 'Pro Plan' }];
  const subscriptions = [
    {
      id: 'sub-1',
      appId: 'app-1',
      tenantId: 'tenant-1',
      planId: 'plan-pro',
      status: 'active',
      startAt: new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000),
      endAt: in3Days,
      autoRenew: true,
    },
  ];
  const quotaBuckets = [
    {
      id: 'qb-1',
      appId: 'app-1',
      tenantId: 'tenant-1',
      featureKey: 'ai_text_generate',
      metric: 'tokens',
      limit: 1000,
      used: 250,
      periodStart: new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000),
      periodEnd: in3Days,
    },
  ];
  const orders = [
    {
      id: 'ord-1',
      appId: 'app-1',
      tenantId: 'tenant-1',
      createdAt: new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000),
    },
    {
      id: 'ord-2',
      appId: 'app-1',
      tenantId: 'tenant-2',
      createdAt: new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000),
    },
  ];
  const auditLogs: Array<{
    id: string;
    appId?: string | null;
    tenantId?: string | null;
    userId?: string | null;
    action: string;
    resource: string;
    resourceId?: string | null;
    before?: unknown;
    after?: unknown;
    createdAt: Date;
  }> = [];

  const matchesTenantWhere = (
    t: MockTenant,
    where: {
      id?: string;
      appId?: string;
      status?: string | { not?: string };
      deletedAt?: null | { not: null };
      expiredAt?: { gte?: Date; lte?: Date };
      OR?: Array<Record<string, { contains: string }>>;
    },
  ) => {
    if (where.id && t.id !== where.id) return false;
    if (where.appId && t.appId !== where.appId) return false;
    if (where.status) {
      if (typeof where.status === 'string' && t.status !== where.status) return false;
      if (
        typeof where.status === 'object' &&
        where.status.not &&
        t.status === where.status.not
      ) {
        return false;
      }
    }
    if (where.deletedAt === null && t.deletedAt !== null) return false;
    if (
      where.deletedAt &&
      typeof where.deletedAt === 'object' &&
      'not' in where.deletedAt &&
      where.deletedAt.not === null &&
      t.deletedAt === null
    ) {
      return false;
    }
    if (where.expiredAt) {
      if (!t.expiredAt) return false;
      if (where.expiredAt.gte && t.expiredAt < where.expiredAt.gte) return false;
      if (where.expiredAt.lte && t.expiredAt > where.expiredAt.lte) return false;
    }
    if (where.OR?.length) {
      const matched = where.OR.some((clause) =>
        Object.entries(clause).some(([key, cond]) => {
          const raw = (t as unknown as Record<string, unknown>)[key];
          return (
            typeof raw === 'string' &&
            raw.toLowerCase().includes(cond.contains.toLowerCase())
          );
        }),
      );
      if (!matched) return false;
    }
    return true;
  };

  let lastTake: number | undefined;
  let lastOrderBy: unknown;

  const tx = {
    tenant: {
      findFirst: async ({ where }: { where: { id: string; deletedAt?: null } }) => {
        const found = tenants.find((t) =>
          matchesTenantWhere(t, where),
        );
        return found ? { ...found } : null;
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Partial<MockTenant>;
      }) => {
        const target = tenants.find((t) => t.id === where.id)!;
        Object.assign(target, data);
        return { ...target };
      },
    },
    role: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        roles.find((r) => r.id === where.id) ?? null,
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        roles.filter((r) => where.id.in.includes(r.id) && r.status === 'active'),
    },
    rolePermission: {
      findMany: async ({ where }: { where: { roleId: string | { in: string[] } } }) => {
        const ids = typeof where.roleId === 'string' ? [where.roleId] : where.roleId.in;
        return rolePermissions.filter((rp) => ids.includes(rp.roleId));
      },
    },
    permission: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        permissions.filter((p) => where.id.in.includes(p.id) && p.status === 'active'),
    },
    tenantMembership: {
      findMany: async ({ where }: { where: { userId?: string; roleId?: { in: string[] }; tenantId?: string; status?: string } }) =>
        memberships.filter(
          (m) =>
            (!where.userId || m.userId === where.userId) &&
            (!where.roleId || where.roleId.in.includes(m.roleId)) &&
            (!where.tenantId || m.tenantId === where.tenantId) &&
            (!where.status || m.status === where.status),
        ),
      count: async ({
        where,
      }: {
        where: { appId?: string; tenantId?: string; status?: string };
      }) =>
        memberships.filter(
          (m) =>
            (!where.appId || m.appId === where.appId) &&
            (!where.tenantId || m.tenantId === where.tenantId) &&
            (!where.status || m.status === where.status),
        ).length,
      findUnique: async ({ where }: { where: { id: string } }) => {
        const found = memberships.find((m) => m.id === where.id);
        return found ? { ...found } : null;
      },
      upsert: async ({ create }: { create: (typeof memberships)[number] }) => {
        const record = { ...create, id: `m-${memberships.length + 1}` };
        memberships.push(record);
        return record;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<(typeof memberships)[number]> }) => {
        const target = memberships.find((m) => m.id === where.id)!;
        Object.assign(target, data);
        return target;
      },
    },
    user: {
      findUnique: async ({ where }: { where: { id?: string; email?: string } }) =>
        users.find((u) => (where.id ? u.id === where.id : u.email === where.email)) ?? null,
      updateMany: async ({ where, data }: { where: { id: string | { in: string[] } }; data: { authVersion: { increment: number } } }) => {
        const ids = typeof where.id === 'string' ? [where.id] : where.id.in;
        for (const id of ids) {
          userAuthVersions[id] = (userAuthVersions[id] ?? 0) + data.authVersion.increment;
        }
        return { count: ids.length };
      },
    },
    userSession: {
      findMany: async ({ where }: { where: { tenantId: string } }) =>
        where.tenantId === 'tenant-1'
          ? [
              { userId: 'user-owner' },
              { userId: 'user-admin' },
              { userId: 'user-member' },
            ]
          : [],
      updateMany: async ({
        where,
      }: {
        where: { tenantId?: string; userId?: string };
      }) => {
        const userIds = where.userId
          ? [where.userId]
          : where.tenantId === 'tenant-1'
            ? ['user-owner', 'user-admin', 'user-member']
            : [];
        for (const userId of userIds) {
          userAuthVersions[userId] =
            (userAuthVersions[userId] ?? 0) + 1;
        }
        return { count: userIds.length };
      },
    },
    auditLog: {
      create: async ({
        data,
      }: {
        data: Omit<(typeof auditLogs)[number], 'id' | 'createdAt'>;
      }) => {
        const record = {
          ...data,
          id: `audit-${auditLogs.length + 1}`,
          createdAt: new Date(),
        };
        auditLogs.unshift(record);
        return record;
      },
      findMany: async ({
        where,
        take,
      }: {
        where: { appId?: string; tenantId?: string };
        take?: number;
      }) =>
        auditLogs
          .filter(
            (a) =>
              (!where.appId || a.appId === where.appId) &&
              (!where.tenantId || a.tenantId === where.tenantId),
          )
          .slice(0, take ?? 10),
    },
  };

  const prisma = {
    ...tx,
    tenant: {
      ...tx.tenant,
      findMany: async ({
        where,
        skip = 0,
        take = 20,
        orderBy,
      }: {
        where: Parameters<typeof matchesTenantWhere>[1];
        skip?: number;
        take?: number;
        orderBy?: unknown;
      }) => {
        lastTake = take;
        lastOrderBy = orderBy;
        return tenants
          .filter((t) => matchesTenantWhere(t, where))
          .slice(skip, skip + take);
      },
      count: async ({
        where,
      }: {
        where: Parameters<typeof matchesTenantWhere>[1];
      }) => tenants.filter((t) => matchesTenantWhere(t, where)).length,
    },
    subscription: {
      findFirst: async ({
        where,
      }: {
        where: { appId?: string; tenantId?: string };
      }) =>
        subscriptions.find(
          (s) =>
            (!where.appId || s.appId === where.appId) &&
            (!where.tenantId || s.tenantId === where.tenantId),
        ) ?? null,
    },
    plan: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        plans.find((p) => p.id === where.id) ?? null,
    },
    quotaBucket: {
      findMany: async ({
        where,
      }: {
        where: { appId?: string; tenantId?: string };
      }) =>
        quotaBuckets.filter(
          (q) =>
            (!where.appId || q.appId === where.appId) &&
            (!where.tenantId || q.tenantId === where.tenantId),
        ),
    },
    order: {
      count: async ({
        where,
      }: {
        where: { appId?: string; tenantId?: string };
      }) =>
        orders.filter(
          (o) =>
            (!where.appId || o.appId === where.appId) &&
            (!where.tenantId || o.tenantId === where.tenantId),
        ).length,
    },
    $transaction: async <T>(fn: (client: typeof tx) => Promise<T>) => fn(tx),
  };

  return {
    service: new TenantsService(prisma as never),
    userAuthVersions,
    tenants,
    auditLogs,
    getLastTake: () => lastTake,
    getLastOrderBy: () => lastOrderBy,
  };
}

const ownerCtx: TenantContext = {
  appId: 'app-1',
  tenantId: 'tenant-1',
  userId: 'user-owner',
  isPlatform: false,
  isAppScope: false,
  roleIds: ['role-owner-1'],
};

const adminCtx: TenantContext = {
  appId: 'app-1',
  tenantId: 'tenant-1',
  userId: 'user-admin',
  isPlatform: false,
  isAppScope: false,
  roleIds: ['role-admin-1'],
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

test('TenantsService enforces cross-tenant isolation on list, get, update, and addMember', async () => {
  const { service } = makeTenancyFixture();

  const listed = await service.list({ appId: 'app-1' }, ownerCtx);
  assert.deepEqual(listed.map((t) => t.id), ['tenant-1']);

  assert.throws(() => service.list({ appId: 'app-1' }), ForbiddenException);
  await assert.rejects(() => service.get('tenant-2', ownerCtx), ForbiddenException);
  await assert.rejects(() => service.update('tenant-2', { status: 'disabled' }, ownerCtx), ForbiddenException);
  await assert.rejects(
    () => service.addMember('tenant-1', { userId: 'user-member', roleId: 'role-other-tenant' }, ownerCtx),
    BadRequestException,
  );
});

test('TenantsService blocks platform role delegation and privilege escalation on addMember and updateMember', async () => {
  const { service, userAuthVersions } = makeTenancyFixture();

  // Platform role cannot be assigned to tenant members (even by super admin)
  await assert.rejects(
    () => service.addMember('tenant-1', { userId: 'user-member', roleId: 'role-sa' }, superAdminCtx),
    BadRequestException,
  );
  await assert.rejects(
    () => service.updateMember('tenant-1', 'm-member', { roleId: 'role-sa' }, superAdminCtx),
    BadRequestException,
  );

  // App role cannot be delegated by tenant-scoped caller
  await assert.rejects(
    () => service.addMember('tenant-1', { userId: 'user-member', roleId: 'role-app' }, ownerCtx),
    BadRequestException,
  );

  // Tenant admin cannot assign tenant_owner or demote/disable existing tenant_owner
  await assert.rejects(
    () => service.addMember('tenant-1', { userId: 'user-member', roleId: 'role-owner-1' }, adminCtx),
    ForbiddenException,
  );
  await assert.rejects(
    () => service.updateMember('tenant-1', 'm-owner', { roleId: 'role-member-1' }, adminCtx),
    ForbiddenException,
  );
  await assert.rejects(
    () => service.updateMember('tenant-1', 'm-owner', { status: 'disabled' }, adminCtx),
    ForbiddenException,
  );

  // Tenant owner can assign tenant_admin (subset of owner permissions) and revoke member session on role/status change
  const added = await service.addMember('tenant-1', { userId: 'user-member', roleId: 'role-admin-1' }, ownerCtx);
  assert.equal(added.roleId, 'role-admin-1');

  const prevVersion = userAuthVersions['user-member'];
  await service.updateMember('tenant-1', 'm-member', { roleId: 'role-admin-1' }, ownerCtx);
  assert.equal(userAuthVersions['user-member'], prevVersion + 1);

  await service.updateMember('tenant-1', 'm-member', { status: 'disabled' }, ownerCtx);
  assert.equal(userAuthVersions['user-member'], prevVersion + 2);
});

test('TenantsService revokes active tenant members authVersion when tenant status changes', async () => {
  const { service, userAuthVersions } = makeTenancyFixture();
  const prevOwner = userAuthVersions['user-owner'];
  const prevAdmin = userAuthVersions['user-admin'];

  await service.update('tenant-1', { status: 'disabled' }, superAdminCtx);
  assert.equal(userAuthVersions['user-owner'], prevOwner + 1);
  assert.equal(userAuthVersions['user-admin'], prevAdmin + 1);
});

test('TenantsService list supports search, status filters, pageSize cap, and scoped summary', async () => {
  const { service, getLastTake } = makeTenancyFixture();

  // pageSize capped at 100
  const allAppTenants = await service.list({ pageSize: 500 }, appAdminCtx);
  assert.equal(getLastTake(), 100);
  assert.equal(allAppTenants.length, 2);

  // search filters by name/contact/email/phone
  const searchResult = await service.list({ search: 'bob' }, appAdminCtx);
  assert.deepEqual(searchResult.map((t) => t.id), ['tenant-2']);

  // expiring7d filter
  const expiring = await service.list({ expiring7d: true }, appAdminCtx);
  assert.deepEqual(expiring.map((t) => t.id), ['tenant-1']);

  // summary scoped to tenant vs app
  const tenantSummary = await service.summary({ appId: 'app-1' }, ownerCtx);
  assert.deepEqual(tenantSummary, {
    all: 1,
    active: 1,
    suspended: 0,
    archived: 0,
    expiring7d: 1,
  });

  const appSummary = await service.summary({}, appAdminCtx);
  assert.deepEqual(appSummary, {
    all: 2,
    active: 2,
    suspended: 0,
    archived: 0,
    expiring7d: 1,
  });

  await assert.rejects(() => service.summary({}), ForbiddenException);
});

test('TenantsService list applies whitelisted server sorting and falls back for unknown fields', async () => {
  const { service, getLastOrderBy } = makeTenancyFixture();

  await service.list({ sortBy: 'name', sortOrder: 'asc' }, appAdminCtx);
  assert.deepEqual(getLastOrderBy(), [{ name: 'asc' }, { id: 'asc' }]);

  await service.list({ sortBy: 'deletedAt', sortOrder: 'asc' }, appAdminCtx);
  assert.deepEqual(getLastOrderBy(), [{ createdAt: 'desc' }, { id: 'desc' }]);
});

test('TenantsService overview enforces assertTenantScopedAccess and aggregates tenant details', async () => {
  const { service, auditLogs } = makeTenancyFixture();
  auditLogs.push({
    id: 'audit-sensitive',
    appId: 'app-1',
    tenantId: 'tenant-1',
    userId: 'user-owner',
    action: 'tenant.update',
    resource: 'tenant',
    resourceId: 'tenant-1',
    before: {
      name: 'Previous tenant name',
      password: 'plain-password',
      nested: {
        rawPayload: { private: true },
      },
    },
    after: {
      name: 'Current tenant name',
      messages: [{ authorization: 'Bearer plain-token' }],
      enabled: true,
    },
    createdAt: new Date('2026-12-14T08:00:00.000Z'),
  });

  await assert.rejects(() => service.overview('tenant-1'), ForbiddenException);
  await assert.rejects(() => service.overview('tenant-2', ownerCtx), ForbiddenException);
  await assert.rejects(() => service.overview('missing-tenant', superAdminCtx), NotFoundException);

  const overview = await service.overview('tenant-1', ownerCtx);
  assert.equal(overview.tenant.id, 'tenant-1');
  assert.equal(overview.tenant.lifecycleStatus, 'active');
  assert.equal(overview.memberCount, 3);
  assert.equal(overview.totalMemberCount, 3);
  assert.equal(overview.activeSubscription?.planName, 'Pro Plan');
  assert.equal(overview.quotaSummary.totalLimit, 1000);
  assert.equal(overview.quotaSummary.totalUsed, 250);
  assert.equal(overview.quotaSummary.utilizationPercent, 25);
  assert.equal(overview.recentOrdersCount, 1);
  assert.equal(overview.recentAudits.length, 1);
  assert.deepEqual(
    (overview.recentAudits[0].before as Record<string, unknown>).name,
    'Previous tenant name',
  );
  assert.deepEqual(
    (overview.recentAudits[0].after as Record<string, unknown>).enabled,
    true,
  );
  const serializedAudits = JSON.stringify(overview.recentAudits);
  assert.doesNotMatch(serializedAudits, /plain-password|private|plain-token/);
});

test('TenantsService lifecycle state machine enforces transitions, audit logging, and authVersion revocation', async () => {
  const { service, userAuthVersions, auditLogs, tenants } = makeTenancyFixture();

  // Cross-tenant rejection & blank reason rejection
  await assert.rejects(
    () => service.suspend('tenant-2', { reason: 'violation' }, ownerCtx),
    ForbiddenException,
  );
  await assert.rejects(
    () => service.suspend('tenant-1', { reason: '   ' }, superAdminCtx),
    BadRequestException,
  );
  await assert.rejects(
    () => service.restore('tenant-1', { reason: 'already active' }, superAdminCtx),
    BadRequestException,
  );

  // Suspend active tenant -> disabled + revokes authVersion + writes audit
  const ownerVer0 = userAuthVersions['user-owner'];
  const adminVer0 = userAuthVersions['user-admin'];
  const memberVer0 = userAuthVersions['user-member'];
  const suspended = await service.suspend(
    'tenant-1',
    { reason: 'Overdue invoice' },
    superAdminCtx,
  );
  assert.equal(suspended.tenant.status, 'disabled');
  assert.equal(suspended.tenant.deletedAt, null);
  assert.equal(suspended.revokedUsers, 3);
  assert.equal(userAuthVersions['user-owner'], ownerVer0 + 1);
  assert.equal(userAuthVersions['user-admin'], adminVer0 + 1);
  assert.equal(userAuthVersions['user-member'], memberVer0 + 1);
  assert.equal(auditLogs[0].action, 'tenant.suspend');
  assert.equal((auditLogs[0].after as { reason: string }).reason, 'Overdue invoice');

  // Cannot suspend an already suspended tenant
  await assert.rejects(
    () => service.suspend('tenant-1', { reason: 'duplicate' }, superAdminCtx),
    BadRequestException,
  );

  // Filter suspended in list & summary
  const suspendedList = await service.list({ status: 'suspended' }, appAdminCtx);
  assert.deepEqual(suspendedList.map((t) => t.id), ['tenant-1']);

  // Restore suspended tenant -> active (no authVersion revocation on restore)
  const restored = await service.restore(
    'tenant-1',
    { reason: 'Payment received' },
    superAdminCtx,
  );
  assert.equal(restored.tenant.status, 'active');
  assert.equal(restored.revokedUsers, 0);
  assert.equal(userAuthVersions['user-owner'], ownerVer0 + 1);
  assert.equal(auditLogs[0].action, 'tenant.restore');

  // Archive active tenant -> disabled + deletedAt + revokes authVersion + writes audit
  const archived = await service.archive(
    'tenant-1',
    { reason: 'Customer churned' },
    superAdminCtx,
  );
  assert.equal(archived.tenant.status, 'disabled');
  assert.ok(archived.tenant.deletedAt instanceof Date);
  assert.equal(archived.revokedUsers, 3);
  assert.equal(userAuthVersions['user-owner'], ownerVer0 + 2);
  assert.equal(auditLogs[0].action, 'tenant.archive');

  // Cannot archive twice or suspend while archived
  await assert.rejects(
    () => service.archive('tenant-1', { reason: 'again' }, superAdminCtx),
    BadRequestException,
  );
  await assert.rejects(
    () => service.suspend('tenant-1', { reason: 'suspend archived' }, superAdminCtx),
    BadRequestException,
  );

  // Summary & list status=archived reflect archived tenant
  const summaryAfterArchive = await service.summary({}, appAdminCtx);
  assert.deepEqual(summaryAfterArchive, {
    all: 2,
    active: 1,
    suspended: 0,
    archived: 1,
    expiring7d: 0,
  });
  const archivedList = await service.list({ status: 'archived' }, appAdminCtx);
  assert.deepEqual(archivedList.map((t) => t.id), ['tenant-1']);

  // Restore archived tenant -> clears deletedAt and sets active
  const restoredArchived = await service.restore(
    'tenant-1',
    { reason: 'Re-activated' },
    superAdminCtx,
  );
  assert.equal(restoredArchived.tenant.status, 'active');
  assert.equal(restoredArchived.tenant.deletedAt, null);

  // Non-suspended/non-archived status like pending_review cannot be restored
  tenants[1].status = 'pending_review';
  await assert.rejects(
    () => service.restore('tenant-2', { reason: 'skip review' }, superAdminCtx),
    BadRequestException,
  );
});
