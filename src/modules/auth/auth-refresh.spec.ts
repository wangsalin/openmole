import assert from 'node:assert/strict';
import { UnauthorizedException } from '@nestjs/common';
import { test } from 'node:test';
import {
  AuthService,
  createRefreshToken,
  hashRefreshToken,
} from './auth.service';

interface SessionRecord {
  id: string;
  userId: string;
  appId: string | null;
  tenantId: string | null;
  authVersion: number;
  ip: string | null;
  userAgent: string | null;
  expiresAt: Date;
  refreshTokenHash: string | null;
  previousRefreshTokenHash: string | null;
  refreshExpiresAt: Date | null;
  refreshRotatedAt: Date | null;
  lastSeenAt: Date;
  revokedAt: Date | null;
  revokedReason: string | null;
  createdAt: Date;
}

function createPrismaHarness() {
  const now = Date.now();
  const refreshToken = createRefreshToken();
  const user = {
    id: 'user-1',
    email: 'user@example.com',
    displayName: 'User',
    emailVerifiedAt: new Date(),
    passwordHash: 'unused',
    authVersion: 2,
    status: 'active',
    deletedAt: null,
    failedLoginAttempts: 0,
    lockedUntil: null,
    mfaEnabled: false,
    mfaLockedUntil: null,
  };
  const membership = {
    id: 'membership-1',
    appId: 'app-1',
    tenantId: 'tenant-1',
    userId: user.id,
    roleId: 'role-1',
    status: 'active',
    createdAt: new Date(),
  };
  const role = {
    id: 'role-1',
    roleKey: 'tenant_owner',
    dataScope: 'tenant',
    appId: 'app-1',
    tenantId: 'tenant-1',
    status: 'active',
    isBuiltin: true,
  };
  const sessions: SessionRecord[] = [
    {
      id: 'session-1',
      userId: user.id,
      appId: 'app-1',
      tenantId: 'tenant-1',
      authVersion: user.authVersion,
      ip: '127.0.0.1',
      userAgent: 'test',
      expiresAt: new Date(now + 60 * 60 * 1000),
      refreshTokenHash: hashRefreshToken(refreshToken),
      previousRefreshTokenHash: null,
      refreshExpiresAt: new Date(now + 60 * 60 * 1000),
      refreshRotatedAt: null,
      lastSeenAt: new Date(now),
      revokedAt: null,
      revokedReason: null,
      createdAt: new Date(now),
    },
  ];
  const prisma = {
    user: {
      findUnique: async () => user,
      updateMany: async ({
        data,
      }: {
        data: { authVersion?: { increment: number } };
      }) => {
        if (data.authVersion?.increment) {
          user.authVersion += data.authVersion.increment;
        }
        return { count: 1 };
      },
    },
    tenantMembership: { findMany: async () => [membership] },
    role: { findMany: async () => [role] },
    app: {
      findMany: async () => [{ id: 'app-1', status: 'active' }],
      findFirst: async () => ({ id: 'app-1' }),
    },
    tenant: {
      findMany: async () => [
        {
          id: 'tenant-1',
          appId: 'app-1',
          status: 'active',
          deletedAt: null,
        },
      ],
      findFirst: async () => ({ id: 'tenant-1' }),
    },
    userSession: {
      findUnique: async ({
        where,
      }: {
        where: { refreshTokenHash: string };
      }) =>
        sessions.find(
          (session) =>
            session.refreshTokenHash === where.refreshTokenHash,
        ) ?? null,
      findFirst: async ({
        where,
      }: {
        where: { previousRefreshTokenHash: string };
      }) =>
        sessions.find(
          (session) =>
            session.previousRefreshTokenHash ===
            where.previousRefreshTokenHash,
        ) ?? null,
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Partial<SessionRecord>;
      }) => {
        let count = 0;
        for (const session of sessions) {
          if (where.id && session.id !== where.id) continue;
          if (where.userId && session.userId !== where.userId) continue;
          if (
            where.refreshTokenHash &&
            session.refreshTokenHash !== where.refreshTokenHash
          ) {
            continue;
          }
          if (where.revokedAt === null && session.revokedAt) continue;
          Object.assign(session, data);
          count += 1;
        }
        return { count };
      },
    },
    $transaction: async <T>(
      callback: (transaction: typeof prisma) => Promise<T>,
    ) => callback(prisma),
  };
  return { prisma, sessions, refreshToken, user };
}

test('refresh rotates a single-use refresh token and never stores plaintext', async () => {
  const harness = createPrismaHarness();
  const signedPayloads: Array<Record<string, unknown>> = [];
  const auditEvents: Array<{ action: string }> = [];
  const auth = new AuthService(
    harness.prisma as never,
    {
      signAsync: async (payload: Record<string, unknown>) => {
        signedPayloads.push(payload);
        return 'access-token';
      },
    } as never,
    {
      writeSecurityEvent: async (event: { action: string }) => {
        auditEvents.push(event);
      },
    } as never,
    {
      get: (key: string) =>
        key === 'AUTH_ACCESS_TOKEN_TTL_SECONDS' ? '900' : undefined,
    } as never,
    {
      getStoredPolicy: async () => ({ sessionHours: 168 }),
    } as never,
  );

  const refreshed = await auth.refresh(harness.refreshToken, {
    headers: {},
    method: 'POST',
    ip: '127.0.0.1',
  });

  assert.equal(refreshed.accessToken, 'access-token');
  assert.notEqual(refreshed.refreshToken, harness.refreshToken);
  assert.equal(signedPayloads[0]?.sessionId, 'session-1');
  assert.equal(
    harness.sessions[0]?.previousRefreshTokenHash,
    hashRefreshToken(harness.refreshToken),
  );
  assert.equal(
    harness.sessions[0]?.refreshTokenHash,
    hashRefreshToken(refreshed.refreshToken),
  );
  assert.notEqual(
    harness.sessions[0]?.refreshTokenHash,
    refreshed.refreshToken,
  );
  assert.ok(
    auditEvents.some((event) => event.action === 'auth.refresh.succeeded'),
  );

  await assert.rejects(
    () => auth.refresh(harness.refreshToken),
    UnauthorizedException,
  );
  assert.ok(harness.sessions[0]?.revokedAt);
  assert.equal(harness.user.authVersion, 3);
  assert.ok(
    auditEvents.some(
      (event) => event.action === 'auth.refresh.reuse_detected',
    ),
  );
});
