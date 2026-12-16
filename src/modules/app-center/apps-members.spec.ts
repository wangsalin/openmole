import assert from 'node:assert/strict';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { test } from 'node:test';
import { TenantContext } from '../../common/types/authenticated-request';
import { AppsService } from './apps.service';

const superAdminContext: TenantContext = {
  appId: 'app-1',
  tenantId: null,
  userId: 'platform-admin',
  isPlatform: true,
  isSuperAdmin: true,
  isAppScope: false,
  roleIds: ['role-platform'],
};

const appAdminContext: TenantContext = {
  appId: 'app-1',
  tenantId: null,
  userId: 'app-admin',
  isPlatform: false,
  isAppScope: true,
  roleIds: ['role-app-1'],
};

function makeFixture() {
  const authVersions: Record<string, number> = {
    'user-app-admin': 0,
    'user-member': 0,
  };
  const apps = [
    { id: 'app-1', name: 'App 1', status: 'active' },
    { id: 'app-2', name: 'App 2', status: 'active' },
    { id: 'app-disabled', name: 'Disabled App', status: 'disabled' },
  ];
  const roles = [
    {
      id: 'role-platform',
      appId: 'app-1',
      tenantId: null,
      roleKey: 'platform_super_admin',
      name: 'Platform Super Admin',
      dataScope: 'platform',
      isBuiltin: true,
      status: 'active',
    },
    {
      id: 'role-app-1',
      appId: 'app-1',
      tenantId: null,
      roleKey: 'app_admin',
      name: 'App Admin',
      dataScope: 'app',
      isBuiltin: false,
      status: 'active',
    },
    {
      id: 'role-app-1-readonly',
      appId: 'app-1',
      tenantId: null,
      roleKey: 'app_readonly',
      name: 'App Read Only',
      dataScope: 'app',
      isBuiltin: false,
      status: 'active',
    },
    {
      id: 'role-tenant-1',
      appId: 'app-1',
      tenantId: 'tenant-1',
      roleKey: 'tenant_admin',
      name: 'Tenant Admin',
      dataScope: 'tenant',
      isBuiltin: true,
      status: 'active',
    },
    {
      id: 'role-app-2',
      appId: 'app-2',
      tenantId: null,
      roleKey: 'app_admin',
      name: 'App 2 Admin',
      dataScope: 'app',
      isBuiltin: false,
      status: 'active',
    },
  ];
  const users = [
    {
      id: 'user-app-admin',
      email: 'admin@example.com',
      displayName: 'App Admin',
      status: 'active',
      deletedAt: null,
    },
    {
      id: 'user-member',
      email: 'member@example.com',
      displayName: 'Member',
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
      id: 'membership-app-admin',
      appId: 'app-1',
      tenantId: null,
      userId: 'user-app-admin',
      roleId: 'role-app-1',
      status: 'active',
      createdAt: new Date('2026-01-02T00:00:00Z'),
    },
    {
      id: 'membership-member-disabled',
      appId: 'app-1',
      tenantId: null,
      userId: 'user-member',
      roleId: 'role-app-1-readonly',
      status: 'disabled',
      createdAt: new Date('2026-01-01T00:00:00Z'),
    },
    {
      id: 'membership-tenant',
      appId: 'app-1',
      tenantId: 'tenant-1',
      userId: 'user-member',
      roleId: 'role-tenant-1',
      status: 'active',
      createdAt: new Date('2026-01-03T00:00:00Z'),
    },
  ];

  const transaction = {
    app: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        apps.find((app) => app.id === where.id) ?? null,
    },
    role: {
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
          NOT?: { roleKey: { startsWith: string } };
        };
      }) =>
        roles.filter(
          (role) =>
            (!where.id || where.id.in.includes(role.id)) &&
            (!where.appId || role.appId === where.appId) &&
            (where.tenantId === undefined ||
              role.tenantId === where.tenantId) &&
            (!where.dataScope || role.dataScope === where.dataScope) &&
            (!where.status || role.status === where.status) &&
            (!where.NOT ||
              !role.roleKey.startsWith(where.NOT.roleKey.startsWith)),
        ),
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
    userSession: {
      updateMany: async ({
        where,
      }: {
        where: { userId: string; appId: string; revokedAt: null };
      }) => {
        authVersions[where.userId] =
          (authVersions[where.userId] ?? 0) + 1;
        return { count: 1 };
      },
    },
    tenantMembership: {
      findMany: async ({
        where,
      }: {
        where: {
          appId?: string;
          tenantId?: null;
          status?: string;
        };
      }) =>
        memberships
          .filter(
            (membership) =>
              (!where.appId || membership.appId === where.appId) &&
              (where.tenantId === undefined ||
                membership.tenantId === where.tenantId) &&
              (!where.status || membership.status === where.status),
          )
          .sort(
            (left, right) =>
              right.createdAt.getTime() - left.createdAt.getTime(),
          ),
      findFirst: async ({
        where,
      }: {
        where: {
          id?: string;
          appId?: string;
          tenantId?: null;
          userId?: string;
          roleId?: string;
        };
      }) =>
        memberships.find(
          (membership) =>
            (!where.id || membership.id === where.id) &&
            (!where.appId || membership.appId === where.appId) &&
            (where.tenantId === undefined ||
              membership.tenantId === where.tenantId) &&
            (!where.userId || membership.userId === where.userId) &&
            (!where.roleId || membership.roleId === where.roleId),
        ) ?? null,
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Partial<(typeof memberships)[number]>;
      }) => {
        const index = memberships.findIndex(({ id }) => id === where.id);
        const updated = { ...memberships[index], ...data };
        memberships[index] = updated;
        return { ...updated };
      },
      create: async ({
        data,
      }: {
        data: Omit<(typeof memberships)[number], 'id' | 'createdAt'>;
      }) => {
        const membership = {
          id: `membership-${memberships.length + 1}`,
          createdAt: new Date(),
          ...data,
        };
        memberships.push(membership);
        return membership;
      },
    },
  };

  return {
    authVersions,
    prisma: {
      ...transaction,
      $transaction: async <T>(
        callback: (client: typeof transaction) => Promise<T>,
      ) => callback(transaction),
    },
  };
}

test('app CRUD rejects direct module overrides', async () => {
  const fixture = makeFixture();
  const service = new AppsService(fixture.prisma as never);

  assert.throws(
    () =>
      service.create(
        {
          name: 'Module bypass',
          appKey: 'module-bypass',
          appType: 'web',
          config: { modules: { support: false } },
        },
        superAdminContext,
      ),
    BadRequestException,
  );
  assert.throws(
    () =>
      service.update(
        'app-1',
        { config: { modules: { support: false } } },
        superAdminContext,
      ),
    BadRequestException,
  );
});

test('app member management is restricted to platform super administrators', async () => {
  const fixture = makeFixture();
  const service = new AppsService(fixture.prisma as never);

  await assert.rejects(
    () => service.members('app-1', {}, appAdminContext),
    ForbiddenException,
  );
  await assert.rejects(
    () => service.memberRoles('app-1', appAdminContext),
    ForbiddenException,
  );
  await assert.rejects(
    () =>
      service.addMember(
        'app-1',
        { email: 'member@example.com', roleId: 'role-app-1' },
        appAdminContext,
      ),
    ForbiddenException,
  );
});

test('app member list and role catalog stay inside the requested app', async () => {
  const fixture = makeFixture();
  const service = new AppsService(fixture.prisma as never);

  const members = await service.members(
    'app-1',
    { page: 1, pageSize: 20 },
    superAdminContext,
  );
  assert.deepEqual(
    members.map((member) => member.id),
    ['membership-app-admin', 'membership-member-disabled'],
  );
  assert.equal(members[0].user?.email, 'admin@example.com');
  assert.equal(members[0].role?.roleKey, 'app_admin');

  const roles = await service.memberRoles('app-1', superAdminContext);
  assert.deepEqual(
    roles.map((role) => role.id),
    ['role-app-1', 'role-app-1-readonly'],
  );
});

test('app member binding validates users and app-scoped roles', async () => {
  const fixture = makeFixture();
  const service = new AppsService(fixture.prisma as never);

  await assert.rejects(
    () =>
      service.addMember(
        'app-1',
        { email: 'disabled@example.com', roleId: 'role-app-1' },
        superAdminContext,
      ),
    BadRequestException,
  );
  await assert.rejects(
    () =>
      service.addMember(
        'app-1',
        { email: 'member@example.com', roleId: 'role-platform' },
        superAdminContext,
      ),
    BadRequestException,
  );
  await assert.rejects(
    () =>
      service.addMember(
        'app-1',
        { email: 'member@example.com', roleId: 'role-app-2' },
        superAdminContext,
      ),
    BadRequestException,
  );

  const reactivated = await service.addMember(
    'app-1',
    { email: 'MEMBER@example.com', roleId: 'role-app-1-readonly' },
    superAdminContext,
  );
  assert.equal(reactivated.status, 'active');
  assert.equal(reactivated.user?.id, 'user-member');
  assert.equal(fixture.authVersions['user-member'], 1);
});

test('app member changes revoke sessions and reject non-app memberships', async () => {
  const fixture = makeFixture();
  const service = new AppsService(fixture.prisma as never);

  const updated = await service.updateMember(
    'app-1',
    'membership-app-admin',
    { status: 'disabled' },
    superAdminContext,
  );
  assert.equal(updated.status, 'disabled');
  assert.equal(fixture.authVersions['user-app-admin'], 1);

  await assert.rejects(
    () =>
      service.updateMember(
        'app-1',
        'membership-tenant',
        { status: 'disabled' },
        superAdminContext,
      ),
    /App member not found/,
  );
  await assert.rejects(
    () =>
      service.updateMember(
        'app-1',
        'membership-app-admin',
        { roleId: 'role-app-2' },
        superAdminContext,
      ),
    BadRequestException,
  );
});
