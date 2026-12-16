import assert from 'node:assert/strict';
import { ForbiddenException } from '@nestjs/common';
import { test } from 'node:test';
import { TenantContext } from '../../common/types/authenticated-request';
import { UsersService } from './users.service';

const tenantAdmin: TenantContext = {
  appId: 'app-a',
  tenantId: 'tenant-a',
  userId: 'admin-a',
  isPlatform: false,
  isAppScope: false,
  roleIds: ['tenant-admin'],
};

test('user list returns a paginated deleted filter with active and deleted counts', async () => {
  const captured: {
    findManyWhere?: Record<string, unknown>;
    countWheres?: Array<Record<string, unknown>>;
  } = {};
  const prisma = {
    tenantMembership: {
      findMany: async () => [{ userId: 'user-a' }, { userId: 'user-b' }],
    },
    user: {
      findMany: async (args: { where: Record<string, unknown> }) => {
        captured.findManyWhere = args.where;
        return [{ id: 'user-a', deletedAt: new Date('2026-12-01') }];
      },
      count: async (args: { where: Record<string, unknown> }) => {
        captured.countWheres ??= [];
        captured.countWheres.push(args.where);
        return captured.countWheres.length === 1 ? 3 : 1;
      },
    },
  };
  const service = new UsersService(prisma as never);
  const result = await service.list(
    { page: 2, pageSize: 1, deleted: 'deleted' },
    tenantAdmin,
  );

  assert.equal(result.page, 2);
  assert.equal(result.pageSize, 1);
  assert.equal(result.total, 3);
  assert.equal(result.hasMore, true);
  assert.deepEqual(result.counts, { active: 1, deleted: 1 });
  assert.deepEqual(captured.findManyWhere, {
    id: { in: ['user-a', 'user-b'] },
    deletedAt: { not: null },
  });
  assert.deepEqual(captured.countWheres?.[0], captured.findManyWhere);
});

test('user list applies whitelisted server sorting and falls back for unknown fields', async () => {
  const orderByCalls: unknown[] = [];
  const prisma = {
    user: {
      findMany: async (args: { orderBy: unknown }) => {
        orderByCalls.push(args.orderBy);
        return [];
      },
      count: async () => 0,
    },
  };
  const service = new UsersService(prisma as never);
  const superAdmin: TenantContext = {
    userId: 'super-admin',
    isPlatform: true,
    isSuperAdmin: true,
    isAppScope: false,
    roleIds: [],
  };

  await service.list({ sortBy: 'email', sortOrder: 'asc' }, superAdmin);
  await service.list({ sortBy: 'passwordHash', sortOrder: 'asc' }, superAdmin);

  assert.deepEqual(orderByCalls[0], [{ email: 'asc' }, { id: 'asc' }]);
  assert.deepEqual(orderByCalls[1], [{ createdAt: 'desc' }, { id: 'desc' }]);
});

test('soft deleting a user revokes all sessions, increments authVersion, and audits once', async () => {
  const auditEntries: Array<Record<string, unknown>> = [];
  let updateData: Record<string, unknown> | undefined;
  let revokeWhere: Record<string, unknown> | undefined;
  const prisma = {
    tenantMembership: {
      findFirst: async () => ({ id: 'membership-a' }),
      findMany: async () => [
        { appId: 'app-a', tenantId: 'tenant-a', roleId: 'member-role' },
      ],
    },
    role: {
      findMany: async () => [
        { id: 'member-role', dataScope: 'tenant', roleKey: 'member' },
      ],
    },
    user: {
      findUnique: async () => ({
        id: 'user-a',
        email: 'user@example.com',
        displayName: 'User A',
        status: 'active',
        deletedAt: null,
        authVersion: 2,
      }),
      update: async (args: { data: Record<string, unknown> }) => {
        updateData = args.data;
        return {
          id: 'user-a',
          email: 'user@example.com',
          displayName: 'User A',
          status: 'active',
          deletedAt: new Date('2026-12-14'),
          updatedAt: new Date('2026-12-14'),
        };
      },
    },
    userSession: {
      updateMany: async (args: { where: Record<string, unknown> }) => {
        revokeWhere = args.where;
        return { count: 2 };
      },
    },
    $transaction: async <T>(
      callback: (transaction: unknown) => Promise<T>,
    ) => callback(prisma),
  };
  const service = new UsersService(
    prisma as never,
    undefined,
    {
      write: async (entry: Record<string, unknown>) => {
        auditEntries.push(entry);
      },
    } as never,
  );
  const result = await service.remove(
    'user-a',
    { reason: 'customer requested deletion' },
    tenantAdmin,
  );

  assert.equal(result.idempotent, false);
  assert.equal(result.revokedSessions, 2);
  assert.deepEqual(updateData?.authVersion, { increment: 1 });
  assert.equal(updateData?.failedLoginAttempts, 0);
  assert.equal(updateData?.lockedUntil, null);
  assert.deepEqual(revokeWhere, { userId: 'user-a', revokedAt: null });
  assert.equal(auditEntries.length, 1);
  assert.equal(auditEntries[0].action, 'identity.user.delete');
});

test('soft deletion is idempotent and cannot target the current account', async () => {
  let transactionCalls = 0;
  const prisma = {
    tenantMembership: {
      findFirst: async () => ({ id: 'membership-a' }),
      findMany: async () => [
        { appId: 'app-a', tenantId: 'tenant-a', roleId: 'member-role' },
      ],
    },
    role: {
      findMany: async () => [
        { id: 'member-role', dataScope: 'tenant', roleKey: 'member' },
      ],
    },
    user: {
      findUnique: async () => ({
        id: 'user-a',
        email: 'user@example.com',
        displayName: 'User A',
        status: 'active',
        deletedAt: new Date('2026-12-01'),
        authVersion: 3,
      }),
    },
    $transaction: async () => {
      transactionCalls += 1;
      return undefined;
    },
  };
  const service = new UsersService(prisma as never);
  const repeated = await service.remove(
    'user-a',
    { reason: 'repeat request' },
    tenantAdmin,
  );
  assert.equal(repeated.idempotent, true);
  assert.equal(transactionCalls, 0);

  await assert.rejects(
    () =>
      service.remove(
        tenantAdmin.userId!,
        { reason: 'self delete' },
        tenantAdmin,
      ),
    ForbiddenException,
  );
});

test('restore clears deletion state without restoring memberships or sessions', async () => {
  const auditEntries: Array<Record<string, unknown>> = [];
  let updateData: Record<string, unknown> | undefined;
  const prisma = {
    tenantMembership: {
      findFirst: async () => ({ id: 'membership-a' }),
      findMany: async () => [
        { appId: 'app-a', tenantId: 'tenant-a', roleId: 'member-role' },
      ],
      updateMany: async () => {
        throw new Error('memberships must not be restored implicitly');
      },
    },
    role: {
      findMany: async () => [
        { id: 'member-role', dataScope: 'tenant', roleKey: 'member' },
      ],
    },
    user: {
      findUnique: async () => ({
        id: 'user-a',
        email: 'user@example.com',
        displayName: 'User A',
        status: 'active',
        deletedAt: new Date('2026-12-01'),
        authVersion: 3,
      }),
      update: async (args: { data: Record<string, unknown> }) => {
        updateData = args.data;
        return {
          id: 'user-a',
          email: 'user@example.com',
          displayName: 'User A',
          status: 'active',
          deletedAt: null,
          updatedAt: new Date('2026-12-14'),
        };
      },
    },
  };
  const service = new UsersService(
    prisma as never,
    undefined,
    {
      write: async (entry: Record<string, unknown>) => {
        auditEntries.push(entry);
      },
    } as never,
  );
  const result = await service.restore('user-a', tenantAdmin);

  assert.equal(result.idempotent, false);
  assert.equal(updateData?.deletedAt, null);
  assert.deepEqual(updateData?.authVersion, { increment: 1 });
  assert.equal(auditEntries[0].action, 'identity.user.restore');
  assert.equal(auditEntries[0].after && (auditEntries[0].after as Record<string, unknown>).membershipsRestored, 0);
});

test('cross-tenant users and platform-role users are protected from lifecycle changes', async () => {
  const crossTenantService = new UsersService({
    tenantMembership: {
      findFirst: async () => null,
    },
  } as never);
  await assert.rejects(
    () =>
      crossTenantService.remove(
        'user-b',
        { reason: 'invalid scope' },
        tenantAdmin,
      ),
    ForbiddenException,
  );

  const platformProtectedService = new UsersService({
    tenantMembership: {
      findFirst: async () => ({ id: 'membership-a' }),
      findMany: async () => [
        { appId: 'app-a', tenantId: 'tenant-a', roleId: 'platform-role' },
      ],
    },
    role: {
      findMany: async () => [
        {
          id: 'platform-role',
          dataScope: 'platform',
          roleKey: 'platform_operator',
        },
      ],
    },
  } as never);
  await assert.rejects(
    () =>
      platformProtectedService.remove(
        'platform-user',
        { reason: 'platform user' },
        tenantAdmin,
      ),
    ForbiddenException,
  );
});
