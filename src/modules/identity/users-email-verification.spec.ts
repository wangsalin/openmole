import assert from 'node:assert/strict';
import {
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { test } from 'node:test';
import { TenantContext } from '../../common/types/authenticated-request';
import { UsersService } from './users.service';

const superAdmin: TenantContext = {
  appId: 'app-1',
  tenantId: null,
  userId: 'super-admin',
  isPlatform: true,
  isSuperAdmin: true,
  isAppScope: false,
  roleIds: [],
};

const tenantAdmin: TenantContext = {
  appId: 'app-1',
  tenantId: 'tenant-a',
  userId: 'tenant-admin',
  isPlatform: false,
  isSuperAdmin: false,
  isAppScope: false,
  roleIds: ['tenant-role'],
};

test('user creation requires an identifier and an explicit password', async () => {
  let createCalled = false;
  const prisma = {
    user: {
      create: async () => {
        createCalled = true;
        return {};
      },
    },
  };
  const service = new UsersService(prisma as never);

  await assert.rejects(
    () =>
      service.create(
        { password: 'StrongPassword123!' },
        superAdmin,
      ),
    /email address or phone number is required/,
  );
  await assert.rejects(
    () =>
      service.create(
        { email: 'user@example.com' } as never,
        superAdmin,
      ),
    /password is required/,
  );
  assert.equal(createCalled, false);
});

test('user list filters by email verification status', async () => {
  const whereCalls: Array<Record<string, unknown>> = [];
  const prisma = {
    user: {
      findMany: async ({ where }: { where: Record<string, unknown> }) => {
        whereCalls.push(where);
        return [];
      },
      count: async () => 0,
    },
  };
  const service = new UsersService(prisma as never);

  await service.list({ emailVerified: 'true' }, superAdmin);
  await service.list({ emailVerified: 'false' }, superAdmin);
  await service.list({}, superAdmin);

  assert.deepEqual(whereCalls[0].emailVerified, { not: null });
  assert.deepEqual(whereCalls[1].emailVerified, null);
  assert.equal('emailVerified' in whereCalls[2], false);
});

test('changing a user email clears verification and invalidates pending account tokens', async () => {
  const tokenInvalidations: Array<{
    delegate: 'passwordResetToken' | 'emailVerificationToken';
    where: Record<string, unknown>;
    data: Record<string, unknown>;
  }> = [];
  let updateData: Record<string, unknown> | undefined;
  const prisma = {
    user: {
      findUnique: async () => ({
        status: 'active',
        email: 'old@example.com',
      }),
      update: async ({ data }: { data: Record<string, unknown> }) => {
        updateData = data;
        return {
          id: 'user-1',
          email: 'new@example.com',
          emailVerifiedAt: null,
          status: 'active',
          updatedAt: new Date(),
        };
      },
    },
    passwordResetToken: {
      updateMany: async (args: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        tokenInvalidations.push({
          delegate: 'passwordResetToken',
          ...args,
        });
        return { count: 1 };
      },
    },
    emailVerificationToken: {
      updateMany: async (args: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        tokenInvalidations.push({
          delegate: 'emailVerificationToken',
          ...args,
        });
        return { count: 1 };
      },
    },
    $transaction: async <T>(
      callback: (transaction: unknown) => Promise<T>,
    ) => callback(prisma),
  };
  const service = new UsersService(prisma as never);

  const updated = await service.update(
    'user-1',
    { email: 'New@Example.com' },
    superAdmin,
  );

  assert.equal(updated.emailVerifiedAt, null);
  assert.equal(updateData?.email, 'New@Example.com');
  assert.equal(updateData?.emailVerifiedAt, null);
  assert.equal(tokenInvalidations.length, 2);
  assert.deepEqual(
    tokenInvalidations.map((item) => item.delegate).sort(),
    ['emailVerificationToken', 'passwordResetToken'],
  );
  for (const invalidation of tokenInvalidations) {
    assert.deepEqual(invalidation.where, {
      userId: 'user-1',
      consumedAt: null,
    });
    assert.equal(invalidation.data.consumedAt instanceof Date, true);
  }
});

test('admin resend verification delegates with actor context and enforces target state', async () => {
  const calls: Array<{
    userId: string;
    request: unknown;
    actor: unknown;
  }> = [];
  const prisma = {
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        if (where.id === 'active-user') {
          return {
            email: 'active@example.com',
            status: 'active',
            deletedAt: null,
          };
        }
        if (where.id === 'inactive-user') {
          return {
            email: 'inactive@example.com',
            status: 'disabled',
            deletedAt: null,
          };
        }
        if (where.id === 'no-email') {
          return { email: null, status: 'active', deletedAt: null };
        }
        return null;
      },
    },
  };
  const accountLifecycle = {
    resendEmailVerification: async (
      userId: string,
      request: unknown,
      actor: unknown,
    ) => {
      calls.push({ userId, request, actor });
      return { ok: true, alreadyVerified: false };
    },
  };
  const service = new UsersService(
    prisma as never,
    undefined,
    undefined,
    accountLifecycle as never,
  );
  const request = {
    headers: {},
    method: 'POST',
    ip: '127.0.0.1',
  };

  await service.resendEmailVerification(
    'active-user',
    superAdmin,
    request as never,
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].userId, 'active-user');
  assert.equal(calls[0].request, request);
  assert.deepEqual(calls[0].actor, {
    userId: 'super-admin',
    appId: 'app-1',
    tenantId: null,
  });

  await assert.rejects(
    () => service.resendEmailVerification('inactive-user', superAdmin),
    BadRequestException,
  );
  await assert.rejects(
    () => service.resendEmailVerification('no-email', superAdmin),
    BadRequestException,
  );
  await assert.rejects(
    () => service.resendEmailVerification('missing', superAdmin),
    /User not found/,
  );
});

test('admin resend verification rejects users outside the current tenant scope', async () => {
  let lifecycleCalled = false;
  const prisma = {
    tenantMembership: {
      findFirst: async () => null,
    },
  };
  const service = new UsersService(
    prisma as never,
    undefined,
    undefined,
    {
      resendEmailVerification: async () => {
        lifecycleCalled = true;
        return { ok: true };
      },
    } as never,
  );
  await assert.rejects(
    () => service.resendEmailVerification('user-b', tenantAdmin),
    ForbiddenException,
  );
  assert.equal(lifecycleCalled, false);
});

test('soft deleting a user invalidates pending password reset and verification tokens', async () => {
  const invalidated: string[] = [];
  const prisma = {
    user: {
      findUnique: async () => ({
        id: 'user-1',
        email: 'user@example.com',
        emailVerifiedAt: null,
        displayName: 'User',
        status: 'active',
        deletedAt: null,
        authVersion: 1,
      }),
      update: async () => ({
        id: 'user-1',
        email: 'user@example.com',
        emailVerifiedAt: null,
        displayName: 'User',
        status: 'active',
        deletedAt: new Date(),
        updatedAt: new Date(),
      }),
    },
    userSession: {
      updateMany: async () => ({ count: 1 }),
    },
    passwordResetToken: {
      updateMany: async () => {
        invalidated.push('passwordResetToken');
        return { count: 1 };
      },
    },
    emailVerificationToken: {
      updateMany: async () => {
        invalidated.push('emailVerificationToken');
        return { count: 1 };
      },
    },
    $transaction: async <T>(
      callback: (transaction: unknown) => Promise<T>,
    ) => callback(prisma),
  };
  const service = new UsersService(prisma as never);

  const result = await service.remove(
    'user-1',
    { reason: 'customer requested deletion' },
    superAdmin,
  );
  assert.equal(result.idempotent, false);
  assert.deepEqual(invalidated.sort(), [
    'emailVerificationToken',
    'passwordResetToken',
  ]);
});
