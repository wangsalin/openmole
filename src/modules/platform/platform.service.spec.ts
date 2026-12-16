import assert from 'node:assert/strict';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { test } from 'node:test';
import { TenantContext } from '../../common/types/authenticated-request';
import { PlatformService } from './platform.service';

const superAdminContext: TenantContext = {
  appId: 'app-1',
  tenantId: null,
  userId: 'user-super',
  isPlatform: true,
  isSuperAdmin: true,
  isAppScope: false,
  roleIds: ['role-super'],
};

const operatorContext: TenantContext = {
  appId: 'app-1',
  tenantId: null,
  userId: 'user-operator',
  isPlatform: true,
  isSuperAdmin: false,
  isAppScope: false,
  roleIds: ['role-operator'],
};

const financeContext: TenantContext = {
  appId: 'app-1',
  tenantId: null,
  userId: 'user-finance',
  isPlatform: true,
  isSuperAdmin: false,
  isAppScope: false,
  roleIds: ['role-finance'],
};

function makeFixture() {
  const authVersions: Record<string, number> = {
    'user-super': 0,
    'user-operator': 0,
    'user-finance': 0,
    'user-disabled': 0,
  };
  const roles = [
    {
      id: 'role-super',
      appId: 'app-1',
      tenantId: null,
      roleKey: 'platform_super_admin',
      name: 'Platform Super Admin',
      dataScope: 'platform',
      isBuiltin: true,
      status: 'active',
      createdAt: new Date('2026-01-01T00:00:00Z'),
    },
    {
      id: 'role-operator',
      appId: 'app-1',
      tenantId: null,
      roleKey: 'platform_operator',
      name: 'Platform Operator',
      dataScope: 'platform',
      isBuiltin: true,
      status: 'active',
      createdAt: new Date('2026-01-02T00:00:00Z'),
    },
    {
      id: 'role-finance',
      appId: 'app-1',
      tenantId: null,
      roleKey: 'platform_finance',
      name: 'Platform Finance',
      dataScope: 'platform',
      isBuiltin: true,
      status: 'active',
      createdAt: new Date('2026-01-03T00:00:00Z'),
    },
    {
      id: 'role-tenant',
      appId: 'app-1',
      tenantId: 'tenant-1',
      roleKey: 'tenant_admin',
      name: 'Tenant Admin',
      dataScope: 'tenant',
      isBuiltin: true,
      status: 'active',
      createdAt: new Date('2026-01-04T00:00:00Z'),
    },
    {
      id: 'role-other-app',
      appId: 'app-2',
      tenantId: null,
      roleKey: 'platform_operator',
      name: 'Other Operator',
      dataScope: 'platform',
      isBuiltin: true,
      status: 'active',
      createdAt: new Date('2026-01-05T00:00:00Z'),
    },
  ];
  const users = [
    {
      id: 'user-super',
      email: 'super@example.com',
      displayName: 'Super',
      status: 'active',
      deletedAt: null,
    },
    {
      id: 'user-operator',
      email: 'operator@example.com',
      displayName: 'Operator',
      status: 'active',
      deletedAt: null,
    },
    {
      id: 'user-finance',
      email: 'finance@example.com',
      displayName: 'Finance',
      status: 'active',
      deletedAt: null,
    },
    {
      id: 'user-disabled',
      email: 'disabled@example.com',
      displayName: 'Disabled',
      status: 'disabled',
      deletedAt: null,
    },
  ];
  const memberships = [
    {
      id: 'm-super',
      appId: 'app-1',
      tenantId: null,
      userId: 'user-super',
      roleId: 'role-super',
      status: 'active',
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    },
    {
      id: 'm-operator',
      appId: 'app-1',
      tenantId: null,
      userId: 'user-operator',
      roleId: 'role-operator',
      status: 'inactive',
      createdAt: new Date('2026-01-02T00:00:00Z'),
      updatedAt: new Date('2026-01-02T00:00:00Z'),
    },
    {
      id: 'm-tenant',
      appId: 'app-1',
      tenantId: 'tenant-1',
      userId: 'user-finance',
      roleId: 'role-tenant',
      status: 'active',
      createdAt: new Date('2026-01-03T00:00:00Z'),
      updatedAt: new Date('2026-01-03T00:00:00Z'),
    },
  ];
  const auditLogs: Array<Record<string, unknown>> = [];

  const matchesMembership = (
    membership: (typeof memberships)[number],
    where: {
      id?: string;
      appId?: string;
      tenantId?: null;
      userId?: string;
      roleId?: string | { in: string[] };
      status?: string;
    },
  ) =>
    (!where.id || membership.id === where.id) &&
    (!where.appId || membership.appId === where.appId) &&
    (where.tenantId === undefined || membership.tenantId === where.tenantId) &&
    (!where.userId || membership.userId === where.userId) &&
    (!where.roleId ||
      (typeof where.roleId === 'string'
        ? membership.roleId === where.roleId
        : where.roleId.in.includes(membership.roleId))) &&
    (!where.status || membership.status === where.status);

  const transaction = {
    role: {
      findFirst: async ({
        where,
      }: {
        where: {
          id?: string;
          appId?: string;
          tenantId?: null;
          dataScope?: string;
          status?: string;
        };
      }) =>
        roles.find(
          (role) =>
            (!where.id || role.id === where.id) &&
            (!where.appId || role.appId === where.appId) &&
            (where.tenantId === undefined ||
              role.tenantId === where.tenantId) &&
            (!where.dataScope || role.dataScope === where.dataScope) &&
            (!where.status || role.status === where.status),
        ) ?? null,
      findUnique: async ({ where }: { where: { id: string } }) =>
        roles.find((role) => role.id === where.id) ?? null,
      findMany: async ({
        where,
      }: {
        where: {
          id?: { in: string[] };
          appId?: string;
          tenantId?: null;
          dataScope?: string;
          status?: string;
          roleKey?: { startsWith: string };
        };
      }) =>
        roles
          .filter(
            (role) =>
              (!where.id || where.id.in.includes(role.id)) &&
              (!where.appId || role.appId === where.appId) &&
              (where.tenantId === undefined ||
                role.tenantId === where.tenantId) &&
              (!where.dataScope || role.dataScope === where.dataScope) &&
              (!where.status || role.status === where.status) &&
              (!where.roleKey ||
                role.roleKey.startsWith(where.roleKey.startsWith)),
          )
          .sort(
            (left, right) =>
              right.createdAt.getTime() - left.createdAt.getTime(),
          ),
    },
    tenantMembership: {
      findMany: async ({
        where,
        skip = 0,
        take = 20,
      }: {
        where: Parameters<typeof matchesMembership>[1];
        skip?: number;
        take?: number;
      }) =>
        memberships
          .filter((membership) => matchesMembership(membership, where))
          .sort(
            (left, right) =>
              right.createdAt.getTime() - left.createdAt.getTime(),
          )
          .slice(skip, skip + take),
      count: async ({ where }: { where: Parameters<typeof matchesMembership>[1] }) =>
        memberships.filter((membership) => matchesMembership(membership, where))
          .length,
      findFirst: async ({
        where,
      }: {
        where: Parameters<typeof matchesMembership>[1];
      }) =>
        memberships
          .filter((membership) => matchesMembership(membership, where))
          .sort(
            (left, right) =>
              left.createdAt.getTime() - right.createdAt.getTime(),
          )[0] ?? null,
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Partial<(typeof memberships)[number]>;
      }) => {
        const index = memberships.findIndex(({ id }) => id === where.id);
        memberships[index] = {
          ...memberships[index],
          ...data,
          updatedAt: new Date(),
        };
        return { ...memberships[index] };
      },
      create: async ({
        data,
      }: {
        data: Omit<
          (typeof memberships)[number],
          'id' | 'createdAt' | 'updatedAt'
        >;
      }) => {
        const membership = {
          id: `m-${memberships.length + 1}`,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        memberships.push(membership);
        return membership;
      },
    },
    user: {
      findFirst: async ({
        where,
      }: {
        where: {
          email: { equals: string };
          status?: string;
          deletedAt?: null;
        };
      }) =>
        users.find(
          (user) =>
            user.email.toLowerCase() === where.email.equals.toLowerCase() &&
            (!where.status || user.status === where.status) &&
            (where.deletedAt === undefined ||
              user.deletedAt === where.deletedAt),
        ) ?? null,
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        users
          .filter((user) => where.id.in.includes(user.id))
          .map(({ id, email, displayName, status }) => ({
            id,
            email,
            displayName,
            status,
          })),
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: { authVersion: { increment: number } };
      }) => {
        authVersions[where.id] += data.authVersion.increment;
        return { count: 1 };
      },
    },
    auditLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        auditLogs.push(data);
        return { id: `audit-${auditLogs.length}`, ...data };
      },
    },
  };

  return {
    authVersions,
    auditLogs,
    prisma: {
      ...transaction,
      $transaction: async <T>(
        callback: (client: typeof transaction) => Promise<T>,
      ) => callback(transaction),
    },
  };
}

test('platform member management is restricted to super administrators', async () => {
  const fixture = makeFixture();
  const service = new PlatformService(fixture.prisma as never);

  await assert.rejects(
    () => service.members({ page: 1, pageSize: 20 }, operatorContext),
    ForbiddenException,
  );
  await assert.rejects(
    () => service.memberRoles(operatorContext),
    ForbiddenException,
  );
  await assert.rejects(
    () =>
      service.addMember(
        { email: 'finance@example.com', roleId: 'role-finance' },
        operatorContext,
      ),
    ForbiddenException,
  );
  await assert.rejects(
    () => service.members({ page: 1, pageSize: 20 }, financeContext),
    ForbiddenException,
  );
  await assert.rejects(
    () =>
      service.updateMember(
        'm-operator',
        { status: 'disabled' },
        financeContext,
      ),
    ForbiddenException,
  );
});

test('platform member list and role catalog exclude tenant and other-app roles', async () => {
  const fixture = makeFixture();
  const service = new PlatformService(fixture.prisma as never);

  const result = await service.members(
    { page: 1, pageSize: 20 },
    superAdminContext,
  );
  assert.deepEqual(
    result.items.map(({ id }) => id),
    ['m-operator', 'm-super'],
  );
  assert.equal(result.total, 2);
  assert.equal(result.items[0].user?.email, 'operator@example.com');
  assert.equal(result.items[0].role?.roleKey, 'platform_operator');

  const roles = await service.memberRoles(superAdminContext);
  assert.deepEqual(
    roles.map(({ id }) => id),
    ['role-finance', 'role-operator', 'role-super'],
  );
});

test('platform member binding validates users and roles and revokes restored sessions', async () => {
  const fixture = makeFixture();
  const service = new PlatformService(fixture.prisma as never);

  await assert.rejects(
    () =>
      service.addMember(
        { email: 'disabled@example.com', roleId: 'role-operator' },
        superAdminContext,
      ),
    BadRequestException,
  );
  await assert.rejects(
    () =>
      service.addMember(
        { email: 'finance@example.com', roleId: 'role-tenant' },
        superAdminContext,
      ),
    BadRequestException,
  );
  await assert.rejects(
    () =>
      service.addMember(
        { email: 'finance@example.com', roleId: 'role-other-app' },
        superAdminContext,
      ),
    BadRequestException,
  );

  const restored = await service.addMember(
    { email: 'OPERATOR@example.com', roleId: 'role-operator' },
    superAdminContext,
  );
  assert.equal(restored.status, 'active');
  assert.equal(restored.user?.id, 'user-operator');
  assert.equal(fixture.authVersions['user-operator'], 1);
  assert.equal(fixture.auditLogs.at(-1)?.action, 'platform.member.bind');
});

test('platform member role and status changes revoke sessions', async () => {
  const fixture = makeFixture();
  const service = new PlatformService(fixture.prisma as never);

  await assert.rejects(
    () =>
      service.updateMember(
        'm-tenant',
        { status: 'inactive' },
        superAdminContext,
      ),
    NotFoundException,
  );
  await assert.rejects(
    () =>
      service.updateMember(
        'm-operator',
        { roleId: 'role-other-app' },
        superAdminContext,
      ),
    BadRequestException,
  );

  const updated = await service.updateMember(
    'm-super',
    { roleId: 'role-finance', status: 'inactive' },
    superAdminContext,
  );
  assert.equal(updated.roleId, 'role-finance');
  assert.equal(updated.status, 'inactive');
  assert.equal(fixture.authVersions['user-super'], 1);
  assert.equal(fixture.auditLogs.at(-1)?.action, 'platform.member.update');
});
