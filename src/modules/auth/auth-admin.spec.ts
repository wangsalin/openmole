import assert from 'node:assert/strict';
import {
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { test } from 'node:test';
import { AuthPolicyService } from './auth-policy.service';
import { AuthService } from './auth.service';
import { SessionService } from './session.service';

function makePolicyService() {
  let setting: {
    id: string;
    value: Record<string, unknown>;
    updatedAt: Date;
  } | null = null;
  const auditEntries: Array<Record<string, unknown>> = [];
  const prisma = {
    setting: {
      findFirst: async () => setting,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        setting = {
          id: 'setting-1',
          value: data.value as Record<string, unknown>,
          updatedAt: new Date(),
        };
        return setting;
      },
      update: async ({ data }: { data: Record<string, unknown> }) => {
        setting = {
          ...setting!,
          value: data.value as Record<string, unknown>,
          updatedAt: new Date(),
        };
        return setting;
      },
    },
    $transaction: async <T>(callback: (transaction: unknown) => Promise<T>) =>
      callback(prisma),
  };
  const config = {
    get: (key: string) =>
      key === 'JWT_SECRET'
        ? 'unit-test-secret-with-at-least-32-bytes'
        : undefined,
  };
  const audit = {
    write: async (entry: Record<string, unknown>) => {
      auditEntries.push(entry);
      return entry;
    },
  };
  const service = new AuthPolicyService(
    prisma as never,
    config as never,
    audit as never,
  );
  return {
    service,
    auditEntries,
    getSetting: () => setting,
  };
}

test('AuthPolicyService encrypts OAuth secrets and never returns secret material', async () => {
  const fixture = makePolicyService();
  const context = {
    appId: 'app-1',
    tenantId: null,
    userId: 'super-admin',
    isPlatform: true,
    isSuperAdmin: true,
    roleIds: ['role-1'],
  };

  const policy = await fixture.service.updatePolicy(
    {
      passwordMinLength: 12,
      sessionHours: 24,
      mfaPolicy: 'required',
      oauthProviders: [
        {
          provider: 'github',
          enabled: true,
          clientId: 'github-client',
          clientSecret: 'plain-text-secret',
          scopes: ['read:user'],
        },
      ],
    },
    context,
  );

  assert.equal(policy.passwordMinLength, 12);
  assert.equal(policy.sessionHours, 24);
  assert.equal(policy.mfaPolicy, 'required');
  assert.equal(policy.oauthProviders[0].clientSecretConfigured, true);
  assert.equal('clientSecret' in policy.oauthProviders[0], false);
  assert.equal(
    'clientSecretCiphertext' in policy.oauthProviders[0],
    false,
  );
  const storedValue = JSON.stringify(fixture.getSetting()?.value);
  assert.equal(storedValue.includes('plain-text-secret'), false);
  assert.match(storedValue, /v1\./);
  assert.equal(
    await fixture.service.resolveOAuthClientSecret('github'),
    'plain-text-secret',
  );
  await assert.rejects(
    () => fixture.service.assertPassword('short'),
    BadRequestException,
  );
  assert.equal(fixture.auditEntries.at(-1)?.action, 'auth.policy.update');
});

test('AuthPolicyService defaults MFA to optional and normalizes invalid stored values', async () => {
  const fixture = makePolicyService();
  const initial = await fixture.service.getStoredPolicy();
  assert.equal(initial.mfaPolicy, 'optional');

  const context = {
    appId: 'app-1',
    tenantId: null,
    userId: 'super-admin',
    isPlatform: true,
    isSuperAdmin: true,
    roleIds: ['role-1'],
  };
  await fixture.service.updatePolicy({ mfaPolicy: 'required' }, context);
  fixture.getSetting()!.value.mfaPolicy = 'invalid';

  const normalized = await fixture.service.getStoredPolicy();
  assert.equal(normalized.mfaPolicy, 'optional');
});

test('AuthPolicyService preserves an existing OAuth secret when updating other fields', async () => {
  const fixture = makePolicyService();
  const context = {
    appId: 'app-1',
    tenantId: null,
    userId: 'super-admin',
    isPlatform: true,
    isSuperAdmin: true,
    roleIds: ['role-1'],
  };
  await fixture.service.updatePolicy(
    {
      oauthProviders: [
        {
          provider: 'google',
          enabled: true,
          clientId: 'google-client',
          clientSecret: 'google-secret',
        },
      ],
    },
    context,
  );
  const updated = await fixture.service.updatePolicy(
    {
      oauthProviders: [
        {
          provider: 'google',
          enabled: false,
          clientId: 'google-client-2',
        },
      ],
    },
    context,
  );
  assert.equal(updated.oauthProviders[0].clientSecretConfigured, true);
  assert.equal(
    await fixture.service.resolveOAuthClientSecret('google'),
    'google-secret',
  );
});

test('AuthPolicyService rejects enabled OAuth providers without a runtime adapter', async () => {
  const fixture = makePolicyService();
  const context = {
    appId: 'app-1',
    tenantId: null,
    userId: 'super-admin',
    isPlatform: true,
    isSuperAdmin: true,
    roleIds: ['role-1'],
  };

  await assert.rejects(
    () =>
      fixture.service.updatePolicy(
        {
          oauthProviders: [
            {
              provider: 'wechat',
              enabled: true,
              clientId: 'wechat-client',
              clientSecret: 'wechat-secret',
            },
          ],
        },
        context,
      ),
    BadRequestException,
  );
});

test('SessionService enforces tenant scope for listing and revocation', async () => {
  const now = Date.now();
  const sessions = [
    {
      id: 'session-a',
      userId: 'user-a',
      appId: 'app-1',
      tenantId: 'tenant-a',
      authVersion: 1,
      ip: '127.0.0.1',
      userAgent: 'test',
      expiresAt: new Date(now + 60_000),
      lastSeenAt: new Date(now),
      revokedAt: null,
      revokedReason: null,
      createdAt: new Date(now),
    },
    {
      id: 'session-b',
      userId: 'user-b',
      appId: 'app-1',
      tenantId: 'tenant-b',
      authVersion: 2,
      ip: '127.0.0.2',
      userAgent: 'test',
      expiresAt: new Date(now + 60_000),
      lastSeenAt: new Date(now),
      revokedAt: null,
      revokedReason: null,
      createdAt: new Date(now),
    },
  ];
  const audits: Array<Record<string, unknown>> = [];
  let rawQueryCount = 0;
  const prisma = {
    userSession: {
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        sessions.filter((session) => matchesSessionWhere(session, where)),
      count: async ({ where }: { where: Record<string, unknown> }) =>
        sessions.filter((session) => matchesSessionWhere(session, where))
          .length,
      findUnique: async ({ where }: { where: { id: string } }) =>
        sessions.find((session) => session.id === where.id) ?? null,
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Record<string, unknown>;
      }) => {
        const session = sessions.find((candidate) => candidate.id === where.id)!;
        Object.assign(session, data);
        return session;
      },
      updateMany: async () => ({ count: 1 }),
    },
    $queryRaw: async () => {
      rawQueryCount += 1;
      return rawQueryCount % 2 === 1
        ? [
            {
              active: 1,
              stale: 0,
              revoked: 0,
              expired: 0,
              total: 1,
            },
          ]
        : [{ id: 'session-a' }];
    },
    user: {
      findMany: async () => [
        {
          id: 'user-a',
          email: 'a@example.com',
          displayName: 'A',
          authVersion: 1,
          status: 'active',
        },
        {
          id: 'user-b',
          email: 'b@example.com',
          displayName: 'B',
          authVersion: 2,
          status: 'active',
        },
      ],
      findUnique: async () => ({ id: 'user-a' }),
      update: async () => ({ id: 'user-a' }),
    },
    $transaction: async <T>(callback: (transaction: unknown) => Promise<T>) =>
      callback(prisma),
  };
  const audit = {
    write: async (entry: Record<string, unknown>) => {
      audits.push(entry);
      return entry;
    },
  };
  const service = new SessionService(prisma as never, audit as never);
  const context = {
    appId: 'app-1',
    tenantId: 'tenant-a',
    userId: 'admin-a',
    isPlatform: false,
    isAppScope: false,
    roleIds: ['role-a'],
  };
  const currentUser = {
    sub: 'admin-a',
    sessionId: 'session-a',
  };

  const listed = await service.list({}, context, currentUser);
  assert.deepEqual(listed.items.map(({ id }) => id), ['session-a']);
  assert.deepEqual(listed.counts, {
    active: 1,
    stale: 0,
    revoked: 0,
    expired: 0,
  });
  assert.equal(listed.currentSessionId, 'session-a');
  await assert.rejects(
    () => service.revoke('session-b', context, currentUser),
    ForbiddenException,
  );

  await service.revoke('session-a', context, currentUser);
  assert.equal(sessions[0].revokedAt instanceof Date, true);
  assert.equal(audits.at(-1)?.action, 'auth.session.revoke');
});

test('SessionService keeps active and stale lists, totals, and counts consistent', async () => {
  const now = Date.now();
  const sessions = [
    {
      id: 'session-active',
      userId: 'user-active',
      appId: 'app-1',
      tenantId: 'tenant-a',
      authVersion: 2,
      ip: '127.0.0.1',
      userAgent: 'active',
      expiresAt: new Date(now + 60_000),
      lastSeenAt: new Date(now),
      revokedAt: null,
      revokedReason: null,
      createdAt: new Date(now),
    },
    {
      id: 'session-stale',
      userId: 'user-stale',
      appId: 'app-1',
      tenantId: 'tenant-a',
      authVersion: 1,
      ip: '127.0.0.2',
      userAgent: 'stale',
      expiresAt: new Date(now + 60_000),
      lastSeenAt: new Date(now),
      revokedAt: null,
      revokedReason: null,
      createdAt: new Date(now - 1),
    },
    {
      id: 'session-revoked',
      userId: 'user-revoked',
      appId: 'app-1',
      tenantId: 'tenant-a',
      authVersion: 1,
      ip: '127.0.0.3',
      userAgent: 'revoked',
      expiresAt: new Date(now + 60_000),
      lastSeenAt: new Date(now),
      revokedAt: new Date(now),
      revokedReason: 'admin_revoked',
      createdAt: new Date(now - 2),
    },
    {
      id: 'session-expired',
      userId: 'user-expired',
      appId: 'app-1',
      tenantId: 'tenant-a',
      authVersion: 1,
      ip: '127.0.0.4',
      userAgent: 'expired',
      expiresAt: new Date(now - 1),
      lastSeenAt: new Date(now - 2),
      revokedAt: null,
      revokedReason: null,
      createdAt: new Date(now - 3),
    },
  ];
  const users = [
    { id: 'user-active', authVersion: 2 },
    { id: 'user-stale', authVersion: 2 },
    { id: 'user-revoked', authVersion: 1 },
    { id: 'user-expired', authVersion: 1 },
  ];
  const rawQueries: Array<{ sql: string; values: unknown[] }> = [];
  const prisma = {
    userSession: {
      findMany: async ({
        where,
      }: {
        where: { id?: { in?: string[] } };
      }) => {
        const ids = where.id?.in ?? [];
        return sessions.filter((session) => ids.includes(session.id));
      },
    },
    user: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        users
          .filter((user) => where.id.in.includes(user.id))
          .map((user) => ({
            ...user,
            email: `${user.id}@example.com`,
            displayName: user.id,
            status: 'active',
          })),
    },
    $queryRaw: async (query: { sql: string; values: unknown[] }) => {
      rawQueries.push({ sql: query.sql, values: [...query.values] });
      if (query.sql.includes('COUNT(*)')) {
        return [
          {
            active: 1,
            stale: 1,
            revoked: 1,
            expired: 1,
            total: 1,
          },
        ];
      }
      return [
        {
          id: query.values.includes('stale')
            ? 'session-stale'
            : 'session-active',
        },
      ];
    },
  };
  const service = new SessionService(
    prisma as never,
    { write: async () => ({}) } as never,
  );
  const context = {
    appId: 'app-1',
    tenantId: 'tenant-a',
    userId: 'admin-a',
    isPlatform: false,
    isAppScope: false,
    roleIds: ['role-a'],
  };

  const active = await service.list({}, context, { sub: 'admin-a' });
  const stale = await service.list({ status: 'stale' }, context, {
    sub: 'admin-a',
  });

  assert.deepEqual(active.items.map(({ id, status }) => ({ id, status })), [
    { id: 'session-active', status: 'active' },
  ]);
  assert.deepEqual(stale.items.map(({ id, status }) => ({ id, status })), [
    { id: 'session-stale', status: 'stale' },
  ]);
  assert.equal(active.total, 1);
  assert.equal(stale.total, 1);
  assert.deepEqual(active.counts, stale.counts);
  assert.deepEqual(active.counts, {
    active: 1,
    stale: 1,
    revoked: 1,
    expired: 1,
  });

  const pageQueries = rawQueries.filter(({ sql }) => sql.includes('LIMIT'));
  assert.equal(pageQueries.some(({ values }) => values.includes('active')), true);
  assert.equal(pageQueries.some(({ values }) => values.includes('stale')), true);
  assert.equal(
    rawQueries.every(({ sql }) => sql.includes('IS DISTINCT FROM')),
    true,
  );
  assert.equal(
    rawQueries.every(
      ({ values }) =>
        values.includes('app-1') && values.includes('tenant-a'),
    ),
    true,
  );
});

test('SessionService revokeAll stays inside tenant scope without globally revoking the user', async () => {
  const audits: Array<Record<string, unknown>> = [];
  const prisma = {
    user: {
      findUnique: async () => ({ id: 'target-user' }),
      update: async () => {
        throw new Error('Tenant-scoped revoke must not change global authVersion');
      },
    },
    userSession: {
      updateMany: async () => ({ count: 3 }),
    },
    $transaction: async <T>(callback: (transaction: unknown) => Promise<T>) =>
      callback(prisma),
  };
  const audit = {
    write: async (entry: Record<string, unknown>) => {
      audits.push(entry);
      return entry;
    },
  };
  const service = new SessionService(prisma as never, audit as never);
  const context = {
    appId: 'app-1',
    tenantId: 'tenant-a',
    userId: 'admin-a',
    isPlatform: false,
    isAppScope: false,
    roleIds: ['role-a'],
  };

  const result = await service.revokeAll(
    { userId: 'target-user' },
    context,
    { sub: 'admin-a' },
  );
  assert.deepEqual(result, { ok: true, revokedCount: 3 });
  assert.equal(audits.at(-1)?.action, 'auth.session.revoke_all');
  assert.deepEqual(audits.at(-1)?.after, {
    targetUserId: 'target-user',
    revokedCount: 3,
    scope: 'workspace',
  });
});

test('SessionService global revokeAll increments authVersion for a super administrator', async () => {
  let incremented = false;
  let sessionWhere: Record<string, unknown> | undefined;
  const prisma = {
    user: {
      findUnique: async () => ({ id: 'target-user' }),
      update: async () => {
        incremented = true;
        return { id: 'target-user' };
      },
    },
    userSession: {
      updateMany: async ({ where }: { where: Record<string, unknown> }) => {
        sessionWhere = where;
        return { count: 2 };
      },
    },
    $transaction: async <T>(callback: (transaction: unknown) => Promise<T>) =>
      callback(prisma),
  };
  const service = new SessionService(
    prisma as never,
    { write: async () => ({}) } as never,
  );
  const result = await service.revokeAll(
    { userId: 'target-user' },
    {
      appId: 'app-1',
      tenantId: null,
      userId: 'super-admin',
      isPlatform: true,
      isSuperAdmin: true,
      roleIds: ['super-role'],
    },
    { sub: 'super-admin' },
  );
  assert.deepEqual(result, { ok: true, revokedCount: 2 });
  assert.equal(incremented, true);
  assert.deepEqual(sessionWhere, {
    userId: 'target-user',
    revokedAt: null,
  });
});

test('AuthService enforces password-login policy and account lockout', async () => {
  const passwordHash = await (await import('bcryptjs')).hash('CorrectPassword!', 4);
  let userUpdate: Record<string, unknown> | null = null;
  const user = {
    id: 'user-1',
    email: 'user@example.com',
    displayName: 'User',
    passwordHash,
    authVersion: 1,
    failedLoginAttempts: 1,
    lockedUntil: null,
    status: 'active',
    deletedAt: null,
  };
  const prisma = {
    user: {
      findUnique: async () => user,
      update: async ({ data }: { data: Record<string, unknown> }) => {
        userUpdate = data;
        return user;
      },
    },
  };
  const auditEntries: Array<Record<string, unknown>> = [];
  const audit = {
    writeSecurityEvent: async (entry: Record<string, unknown>) => {
      auditEntries.push(entry);
      return entry;
    },
  };
  const policy = {
    getStoredPolicy: async () => ({
      emailPasswordEnabled: true,
      registrationEnabled: false,
      passwordMinLength: 8,
      loginLockoutThreshold: 2,
      loginLockoutMinutes: 15,
      sessionHours: 168,
      oauthProviders: [],
    }),
  };
  const auth = new AuthService(
    prisma as never,
    {} as never,
    audit as never,
    { get: () => undefined } as never,
    policy as never,
  );

  await assert.rejects(
    () =>
      auth.login({
        email: 'user@example.com',
        password: 'WrongPassword!',
      }),
    UnauthorizedException,
  );
  assert.deepEqual(userUpdate?.failedLoginAttempts, { increment: 1 });
  assert.equal(userUpdate?.lockedUntil instanceof Date, true);
  assert.equal(
    (userUpdate?.lockedUntil as Date).getTime() > Date.now() + 14 * 60_000,
    true,
  );
  assert.equal(auditEntries.at(-1)?.action, 'auth.login.failed');

  user.lockedUntil = new Date(Date.now() + 60_000) as never;
  await assert.rejects(
    () =>
      auth.login({
        email: 'user@example.com',
        password: 'CorrectPassword!',
      }),
    UnauthorizedException,
  );
  assert.equal(auditEntries.at(-1)?.action, 'auth.login.failed');
});

function matchesSessionWhere(
  session: Record<string, unknown>,
  where: Record<string, unknown>,
) {
  if (where.appId && session.appId !== where.appId) return false;
  if (where.tenantId && session.tenantId !== where.tenantId) return false;
  if (where.userId && session.userId !== where.userId) return false;
  if (where.revokedAt === null && session.revokedAt !== null) return false;
  const expiresAt = where.expiresAt as
    | { gt?: Date; lte?: Date }
    | undefined;
  if (expiresAt?.gt && (session.expiresAt as Date) <= expiresAt.gt) return false;
  if (expiresAt?.lte && (session.expiresAt as Date) > expiresAt.lte) return false;
  return true;
}
