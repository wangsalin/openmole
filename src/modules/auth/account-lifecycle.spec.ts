import assert from 'node:assert/strict';
import {
  BadGatewayException,
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { RATE_LIMIT_METADATA } from '../../common/decorators/rate-limit.decorator';
import { REQUIRED_PERMISSIONS_KEY } from '../../common/decorators/require-permissions.decorator';
import { AuthenticatedRequest } from '../../common/types/authenticated-request';
import { UsersController } from '../identity/users.controller';
import { AuthController } from './auth.controller';
import {
  AccountLifecycleService,
  hashAccountToken,
} from './account-lifecycle.service';
import { AuthPolicyService } from './auth-policy.service';
import { OAuthService } from './oauth.service';

const request: AuthenticatedRequest = {
  headers: { 'user-agent': 'account-lifecycle-test' },
  method: 'POST',
  ip: '203.0.113.10',
  requestId: 'request-lifecycle-1',
  get(name: string) {
    return this.headers[name] as string | undefined;
  },
};

type UserRecord = {
  id: string;
  email: string | null;
  emailVerifiedAt: Date | null;
  passwordHash: string;
  authVersion: number;
  failedLoginAttempts: number;
  lockedUntil: Date | null;
  status: string;
  deletedAt: Date | null;
  createdAt: Date;
};

type TokenRecord = {
  id: string;
  userId: string;
  email: string;
  tokenHash: string;
  expiresAt: Date;
  consumedAt: Date | null;
  requestedIp?: string;
  requestedUserAgent?: string;
  createdAt: Date;
};

type ChallengeRecord = {
  id: string;
  userId: string;
  consumedAt: Date | null;
};

type SessionRecord = {
  id: string;
  userId: string;
  revokedAt: Date | null;
  revokedReason: string | null;
};

function exceptionCode(error: unknown) {
  const response = (
    error as { getResponse?: () => unknown }
  ).getResponse?.();
  assert.ok(response && typeof response === 'object' && 'code' in response);
  return (response as { code: string }).code;
}

function matchesWhere(
  record: Record<string, unknown>,
  where: Record<string, unknown>,
): boolean {
  for (const [key, expected] of Object.entries(where)) {
    const actual = record[key];
    if (expected === null) {
      if (actual !== null && actual !== undefined) return false;
      continue;
    }
    if (expected && typeof expected === 'object' && !(expected instanceof Date)) {
      const condition = expected as Record<string, unknown>;
      if ('gt' in condition && !(actual instanceof Date && actual > (condition.gt as Date))) {
        return false;
      }
      if ('equals' in condition) {
        const left = String(actual ?? '').toLowerCase();
        const right = String(condition.equals ?? '').toLowerCase();
        if (left !== right) return false;
      }
      if ('not' in condition) {
        if (condition.not === null && actual === null) return false;
      }
      continue;
    }
    if (actual !== expected) return false;
  }
  return true;
}

function createLifecycleHarness(options?: {
  emailPasswordEnabled?: boolean;
  ready?: boolean;
  failDelivery?: boolean;
}) {
  let sequence = 0;
  const users: UserRecord[] = [];
  const resetTokens: TokenRecord[] = [];
  const verifyTokens: TokenRecord[] = [];
  const sessions: SessionRecord[] = [];
  const mfaChallenges: ChallengeRecord[] = [];
  const oauthExchangeCodes: ChallengeRecord[] = [];
  const sent: Array<{
    kind: 'reset' | 'verify';
    to: string;
    token: string;
    expiresAt: Date;
  }> = [];
  const auditEntries: Array<Record<string, unknown>> = [];
  let userLookupCount = 0;

  const policyState = {
    emailPasswordEnabled: options?.emailPasswordEnabled ?? true,
    registrationEnabled: false,
    passwordMinLength: 8,
    loginLockoutThreshold: 5,
    loginLockoutMinutes: 15,
    sessionHours: 168,
    mfaPolicy: 'optional' as const,
    oauthProviders: [],
  };

  const prisma = {
    user: {
      findMany: async ({
        where,
        take,
      }: {
        where: Record<string, unknown>;
        take?: number;
      }) => {
        userLookupCount += 1;
        const matches = users
          .filter((user) => matchesWhere(user as never, where))
          .sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime());
        return take ? matches.slice(0, take) : matches;
      },
      findUnique: async ({ where }: { where: Record<string, unknown> }) =>
        users.find((user) => matchesWhere(user as never, where)) ?? null,
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        let count = 0;
        for (const user of users) {
          if (!matchesWhere(user as never, where)) continue;
          count += 1;
          for (const [key, value] of Object.entries(data)) {
            if (key === 'authVersion') {
              user.authVersion += (value as { increment: number }).increment;
            } else {
              (user as Record<string, unknown>)[key] = value;
            }
          }
        }
        return { count };
      },
      update: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        const user = users.find((candidate) =>
          matchesWhere(candidate as never, where),
        );
        assert.ok(user);
        for (const [key, value] of Object.entries(data)) {
          if (key === 'authVersion') {
            user.authVersion += (value as { increment: number }).increment;
          } else {
            (user as Record<string, unknown>)[key] = value;
          }
        }
        return user;
      },
    },
    passwordResetToken: {
      findUnique: async ({ where }: { where: { tokenHash: string } }) =>
        resetTokens.find((token) => token.tokenHash === where.tokenHash) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const record: TokenRecord = {
          id: `reset-${++sequence}`,
          userId: String(data.userId),
          email: String(data.email),
          tokenHash: String(data.tokenHash),
          expiresAt: data.expiresAt as Date,
          consumedAt: null,
          requestedIp: data.requestedIp as string | undefined,
          requestedUserAgent: data.requestedUserAgent as string | undefined,
          createdAt: new Date(),
        };
        resetTokens.push(record);
        return record;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        let count = 0;
        for (const token of resetTokens) {
          if (!matchesWhere(token as never, where)) continue;
          token.consumedAt = (data.consumedAt as Date | undefined) ?? token.consumedAt;
          count += 1;
        }
        return { count };
      },
    },
    emailVerificationToken: {
      findUnique: async ({ where }: { where: { tokenHash: string } }) =>
        verifyTokens.find((token) => token.tokenHash === where.tokenHash) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const record: TokenRecord = {
          id: `verify-${++sequence}`,
          userId: String(data.userId),
          email: String(data.email),
          tokenHash: String(data.tokenHash),
          expiresAt: data.expiresAt as Date,
          consumedAt: null,
          requestedIp: data.requestedIp as string | undefined,
          requestedUserAgent: data.requestedUserAgent as string | undefined,
          createdAt: new Date(),
        };
        verifyTokens.push(record);
        return record;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        let count = 0;
        for (const token of verifyTokens) {
          if (!matchesWhere(token as never, where)) continue;
          token.consumedAt = (data.consumedAt as Date | undefined) ?? token.consumedAt;
          count += 1;
        }
        return { count };
      },
    },
    userSession: {
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        let count = 0;
        for (const session of sessions) {
          if (!matchesWhere(session as never, where)) continue;
          session.revokedAt = data.revokedAt as Date;
          session.revokedReason = data.revokedReason as string;
          count += 1;
        }
        return { count };
      },
    },
    mfaChallenge: {
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        let count = 0;
        for (const challenge of mfaChallenges) {
          if (!matchesWhere(challenge as never, where)) continue;
          challenge.consumedAt = data.consumedAt as Date;
          count += 1;
        }
        return { count };
      },
    },
    oAuthExchangeCode: {
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        let count = 0;
        for (const exchange of oauthExchangeCodes) {
          if (!matchesWhere(exchange as never, where)) continue;
          exchange.consumedAt = data.consumedAt as Date;
          count += 1;
        }
        return { count };
      },
    },
    $transaction: async <T>(
      callback: (transaction: typeof prisma) => Promise<T>,
    ) => callback(prisma),
  };

  const authPolicy = {
    getStoredPolicy: async () => ({ ...policyState }),
    assertPassword: async (password: string, field = 'Password') => {
      if (password.length < policyState.passwordMinLength) {
        throw new BadRequestException(
          `${field} must contain at least ${policyState.passwordMinLength} characters`,
        );
      }
      if (Buffer.byteLength(password, 'utf8') > 72) {
        throw new BadRequestException(`${field} must be at most 72 UTF-8 bytes`);
      }
    },
  };

  const authMail = {
    assertReady: () => {
      if (options?.ready === false) {
        throw new ServiceUnavailableException({
          code: 'EMAIL_DELIVERY_NOT_CONFIGURED',
          message: 'Email delivery is not configured',
        });
      }
    },
    sendPasswordReset: async (input: {
      to: string;
      token: string;
      expiresAt: Date;
    }) => {
      if (options?.failDelivery) {
        throw new BadGatewayException({
          code: 'EMAIL_DELIVERY_FAILED',
          message: 'Email delivery failed',
        });
      }
      sent.push({ kind: 'reset', ...input });
      return { id: `mail-${sent.length}`, transport: 'outbox' };
    },
    sendEmailVerification: async (input: {
      to: string;
      token: string;
      expiresAt: Date;
    }) => {
      if (options?.failDelivery) {
        throw new BadGatewayException({
          code: 'EMAIL_DELIVERY_FAILED',
          message: 'Email delivery failed',
        });
      }
      sent.push({ kind: 'verify', ...input });
      return { id: `mail-${sent.length}`, transport: 'outbox' };
    },
  };

  const audit = {
    writeSecurityEvent: async (entry: Record<string, unknown>) => {
      auditEntries.push(entry);
      return entry;
    },
  };

  const service = new AccountLifecycleService(
    prisma as never,
    {
      get: (key: string) => {
        if (key === 'PASSWORD_RESET_TTL_MINUTES') return '30';
        if (key === 'EMAIL_VERIFICATION_TTL_HOURS') return '24';
        return undefined;
      },
    } as never,
    authPolicy as never,
    authMail as never,
    audit as never,
  );

  return {
    service,
    prisma,
    users,
    resetTokens,
    verifyTokens,
    sessions,
    mfaChallenges,
    oauthExchangeCodes,
    sent,
    auditEntries,
    policyState,
    userLookupCount: () => userLookupCount,
  };
}

function addUser(
  harness: ReturnType<typeof createLifecycleHarness>,
  overrides: Partial<UserRecord> = {},
): UserRecord {
  const user: UserRecord = {
    id: overrides.id ?? `user-${harness.users.length + 1}`,
    email:
      'email' in overrides
        ? (overrides.email ?? null)
        : `user-${harness.users.length + 1}@example.com`,
    emailVerifiedAt: overrides.emailVerifiedAt ?? null,
    passwordHash: overrides.passwordHash ?? 'old-password-hash',
    authVersion: overrides.authVersion ?? 1,
    failedLoginAttempts: overrides.failedLoginAttempts ?? 0,
    lockedUntil: overrides.lockedUntil ?? null,
    status: overrides.status ?? 'active',
    deletedAt: overrides.deletedAt ?? null,
    createdAt: overrides.createdAt ?? new Date(Date.now() - 60_000),
  };
  harness.users.push(user);
  return user;
}

test('forgot password never reveals whether an active account exists', async () => {
  const harness = createLifecycleHarness();
  addUser(harness, {
    email: 'inactive@example.com',
    status: 'disabled',
  });

  assert.deepEqual(
    await harness.service.requestPasswordReset(
      'missing@example.com',
      request,
    ),
    { ok: true },
  );
  assert.deepEqual(
    await harness.service.requestPasswordReset(
      'inactive@example.com',
      request,
    ),
    { ok: true },
  );
  assert.equal(harness.sent.length, 0);
  assert.equal(harness.resetTokens.length, 0);
  assert.equal(harness.auditEntries.length, 0);
});

test('password reset stores only a SHA-256 token hash, invalidates old links, and audits safely', async () => {
  const harness = createLifecycleHarness();
  const user = addUser(harness, { email: 'owner@example.com' });
  harness.resetTokens.push({
    id: 'old-reset',
    userId: user.id,
    email: user.email!,
    tokenHash: hashAccountToken('old-token'),
    expiresAt: new Date(Date.now() + 60_000),
    consumedAt: null,
    createdAt: new Date(Date.now() - 60_000),
  });

  const result = await harness.service.requestPasswordReset(
    '  OWNER@example.com ',
    request,
  );
  assert.deepEqual(result, { ok: true });
  assert.equal(harness.sent.length, 1);
  assert.equal(harness.sent[0].kind, 'reset');
  assert.equal(harness.sent[0].to, 'owner@example.com');
  assert.match(harness.sent[0].token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(harness.resetTokens[0].consumedAt instanceof Date, true);
  assert.equal(harness.resetTokens.length, 2);
  assert.equal(
    harness.resetTokens[1].tokenHash,
    createHash('sha256').update(harness.sent[0].token).digest('hex'),
  );
  assert.equal(harness.resetTokens[1].tokenHash.includes(harness.sent[0].token), false);
  assert.equal(
    harness.resetTokens[1].expiresAt.getTime() -
      Date.now() >=
      29 * 60_000,
    true,
  );
  assert.equal(harness.resetTokens[1].requestedIp, '203.0.113.10');
  assert.equal(harness.resetTokens[1].requestedUserAgent, 'account-lifecycle-test');
  assert.equal(harness.auditEntries[0].action, 'auth.password_reset.requested');
  const serializedAudit = JSON.stringify(harness.auditEntries);
  assert.equal(serializedAudit.includes(harness.sent[0].token), false);
  assert.equal(serializedAudit.includes(harness.resetTokens[1].tokenHash), false);
});

test('password reset delivery failures stay generic and consume the unsent token', async () => {
  const harness = createLifecycleHarness({ failDelivery: true });
  addUser(harness, { email: 'owner@example.com' });

  const result = await harness.service.requestPasswordReset(
    'owner@example.com',
    request,
  );
  assert.deepEqual(result, { ok: true });
  assert.equal(harness.resetTokens.length, 1);
  assert.equal(harness.resetTokens[0].consumedAt instanceof Date, true);
  assert.equal(
    harness.auditEntries.at(-1)?.action,
    'auth.password_reset.delivery_failed',
  );
});

test('password reset enforces policy, expiry, single use, and revokes sessions and challenges', async () => {
  const harness = createLifecycleHarness();
  const user = addUser(harness, {
    email: 'owner@example.com',
    authVersion: 4,
    failedLoginAttempts: 3,
    lockedUntil: new Date(Date.now() + 60_000),
  });
  await harness.service.requestPasswordReset('owner@example.com', request);
  const token = harness.sent[0].token;

  await assert.rejects(
    () => harness.service.resetPassword(token, 'short', request),
    BadRequestException,
  );
  assert.equal(harness.resetTokens[0].consumedAt, null);

  harness.resetTokens[0].expiresAt = new Date(Date.now() - 1_000);
  await assert.rejects(
    () =>
      harness.service.resetPassword(token, 'NewPassword123!', request),
    (error: unknown) =>
      error instanceof BadRequestException &&
      exceptionCode(error) === 'PASSWORD_RESET_INVALID',
  );

  harness.sent.length = 0;
  harness.resetTokens.length = 0;
  await harness.service.requestPasswordReset('owner@example.com', request);
  const freshToken = harness.sent[0].token;
  harness.sessions.push(
    { id: 'session-1', userId: user.id, revokedAt: null, revokedReason: null },
    { id: 'session-2', userId: user.id, revokedAt: null, revokedReason: null },
  );
  harness.mfaChallenges.push({
    id: 'mfa-1',
    userId: user.id,
    consumedAt: null,
  });
  harness.oauthExchangeCodes.push({
    id: 'exchange-1',
    userId: user.id,
    consumedAt: null,
  });
  harness.verifyTokens.push({
    id: 'verify-old',
    userId: user.id,
    email: user.email!,
    tokenHash: hashAccountToken('verify-old-token'),
    expiresAt: new Date(Date.now() + 60_000),
    consumedAt: null,
    createdAt: new Date(),
  });

  const result = await harness.service.resetPassword(
    freshToken,
    'NewPassword123!',
    request,
  );
  assert.deepEqual(result, { ok: true });
  assert.equal(await bcrypt.compare('NewPassword123!', user.passwordHash), true);
  assert.equal(user.authVersion, 5);
  assert.equal(user.failedLoginAttempts, 0);
  assert.equal(user.lockedUntil, null);
  assert.equal(user.emailVerifiedAt instanceof Date, true);
  assert.equal(
    harness.sessions.every((session) => session.revokedReason === 'password_reset'),
    true,
  );
  assert.equal(harness.mfaChallenges[0].consumedAt instanceof Date, true);
  assert.equal(harness.oauthExchangeCodes[0].consumedAt instanceof Date, true);
  assert.equal(harness.verifyTokens[0].consumedAt instanceof Date, true);
  assert.equal(
    harness.resetTokens.every((record) => record.consumedAt instanceof Date),
    true,
  );
  assert.equal(harness.auditEntries.at(-1)?.action, 'auth.password_reset.succeeded');
  assert.equal(
    (harness.auditEntries.at(-1)?.after as Record<string, unknown>)
      .revokedSessions,
    2,
  );
  const serializedAudit = JSON.stringify(harness.auditEntries);
  assert.equal(serializedAudit.includes(freshToken), false);
  assert.equal(serializedAudit.includes('NewPassword123!'), false);

  await assert.rejects(
    () =>
      harness.service.resetPassword(freshToken, 'AnotherPassword123!', request),
    (error: unknown) =>
      error instanceof BadRequestException &&
      exceptionCode(error) === 'PASSWORD_RESET_INVALID',
  );
});

test('password recovery is disabled cleanly when email/password login is off', async () => {
  const harness = createLifecycleHarness({ emailPasswordEnabled: false });
  const user = addUser(harness, { email: 'owner@example.com' });
  harness.resetTokens.push({
    id: 'reset-existing',
    userId: user.id,
    email: user.email!,
    tokenHash: hashAccountToken('existing-token'),
    expiresAt: new Date(Date.now() + 60_000),
    consumedAt: null,
    createdAt: new Date(),
  });

  assert.deepEqual(
    await harness.service.requestPasswordReset('owner@example.com', request),
    { ok: true },
  );
  assert.equal(harness.sent.length, 0);
  await assert.rejects(
    () =>
      harness.service.resetPassword(
        'existing-token',
        'NewPassword123!',
        request,
      ),
    (error: unknown) =>
      error instanceof BadRequestException &&
      exceptionCode(error) === 'PASSWORD_RESET_DISABLED',
  );
});

test('email verification verifies once, consumes sibling tokens, and audits', async () => {
  const harness = createLifecycleHarness();
  const user = addUser(harness, { email: 'verify@example.com' });
  const first = await harness.service.resendEmailVerification(
    user.id,
    request,
    { userId: 'admin-1', appId: 'app-1', tenantId: 'tenant-1' },
  );
  assert.equal(first.alreadyVerified, false);
  assert.equal(harness.sent[0].kind, 'verify');
  const token = harness.sent[0].token;
  assert.equal(
    harness.verifyTokens[0].tokenHash,
    hashAccountToken(token),
  );
  assert.equal(harness.verifyTokens[0].tokenHash.includes(token), false);
  harness.verifyTokens.push({
    id: 'verify-sibling',
    userId: user.id,
    email: user.email!,
    tokenHash: hashAccountToken('sibling-token'),
    expiresAt: new Date(Date.now() + 60_000),
    consumedAt: null,
    createdAt: new Date(),
  });

  const verified = await harness.service.verifyEmail(token, request);
  assert.equal(verified.ok, true);
  assert.equal(user.emailVerifiedAt instanceof Date, true);
  assert.equal(
    harness.verifyTokens.every((record) => record.consumedAt instanceof Date),
    true,
  );
  assert.equal(harness.auditEntries.at(-1)?.action, 'auth.email.verified');

  await assert.rejects(
    () => harness.service.verifyEmail(token, request),
    (error: unknown) =>
      error instanceof BadRequestException &&
      exceptionCode(error) === 'EMAIL_VERIFICATION_INVALID',
  );

  const already = await harness.service.resendEmailVerification(user.id, request);
  assert.deepEqual(already, { ok: true, alreadyVerified: true });
  assert.equal(harness.sent.length, 1);
});

test('email verification rejects expired tokens and email changes', async () => {
  const harness = createLifecycleHarness();
  const user = addUser(harness, { email: 'verify@example.com' });
  await harness.service.resendEmailVerification(user.id, request);
  const token = harness.sent[0].token;
  harness.verifyTokens[0].expiresAt = new Date(Date.now() - 1_000);
  await assert.rejects(
    () => harness.service.verifyEmail(token, request),
    (error: unknown) =>
      error instanceof BadRequestException &&
      exceptionCode(error) === 'EMAIL_VERIFICATION_INVALID',
  );

  harness.sent.length = 0;
  harness.verifyTokens.length = 0;
  await harness.service.resendEmailVerification(user.id, request);
  const freshToken = harness.sent[0].token;
  user.email = 'changed@example.com';
  await assert.rejects(
    () => harness.service.verifyEmail(freshToken, request),
    (error: unknown) =>
      error instanceof BadRequestException &&
      exceptionCode(error) === 'EMAIL_VERIFICATION_INVALID',
  );
  assert.equal(user.emailVerifiedAt, null);
});

test('email verification resend validates target state and audits delivery failures', async () => {
  const harness = createLifecycleHarness({ failDelivery: true });
  const user = addUser(harness, { email: 'verify@example.com' });
  await assert.rejects(
    () => harness.service.resendEmailVerification(user.id, request),
    BadGatewayException,
  );
  assert.equal(harness.verifyTokens.length, 1);
  assert.equal(harness.verifyTokens[0].consumedAt instanceof Date, true);
  assert.equal(
    harness.auditEntries.at(-1)?.action,
    'auth.email.verification.failed',
  );
  const serialized = JSON.stringify(harness.auditEntries);
  assert.equal(serialized.includes('verify@example.com'), false);

  await assert.rejects(
    () => harness.service.resendEmailVerification('missing-user', request),
    NotFoundException,
  );
  const noEmail = addUser(harness, { email: null });
  await assert.rejects(
    () => harness.service.resendEmailVerification(noEmail.id, request),
    (error: unknown) =>
      error instanceof BadRequestException &&
      exceptionCode(error) === 'EMAIL_NOT_CONFIGURED',
  );
  const inactive = addUser(harness, {
    email: 'inactive@example.com',
    status: 'disabled',
  });
  await assert.rejects(
    () => harness.service.resendEmailVerification(inactive.id, request),
    (error: unknown) =>
      error instanceof BadRequestException &&
      exceptionCode(error) === 'USER_INACTIVE',
  );
});

test('production email lifecycle endpoints fail closed before account lookup', async () => {
  const harness = createLifecycleHarness({ ready: false });
  addUser(harness, { email: 'owner@example.com' });

  await assert.rejects(
    () =>
      harness.service.requestPasswordReset('owner@example.com', request),
    (error: unknown) =>
      error instanceof ServiceUnavailableException &&
      exceptionCode(error) === 'EMAIL_DELIVERY_NOT_CONFIGURED',
  );
  assert.equal(harness.userLookupCount(), 0);
  assert.equal(harness.sent.length, 0);

  await assert.rejects(
    () => harness.service.resendEmailVerification(harness.users[0].id, request),
    (error: unknown) =>
      error instanceof ServiceUnavailableException &&
      exceptionCode(error) === 'EMAIL_DELIVERY_NOT_CONFIGURED',
  );
  assert.equal(harness.sent.length, 0);
});

test('lifecycle endpoints declare rate limits, permissions, and no-store headers', () => {
  const forgot = Reflect.getMetadata(
    RATE_LIMIT_METADATA,
    AuthController.prototype.forgotPassword,
  );
  const reset = Reflect.getMetadata(
    RATE_LIMIT_METADATA,
    AuthController.prototype.resetPassword,
  );
  const verify = Reflect.getMetadata(
    RATE_LIMIT_METADATA,
    AuthController.prototype.verifyEmail,
  );
  const resend = Reflect.getMetadata(
    RATE_LIMIT_METADATA,
    AuthController.prototype.resendEmailVerification,
  );
  const adminResend = Reflect.getMetadata(
    RATE_LIMIT_METADATA,
    UsersController.prototype.resendEmailVerification,
  );
  assert.deepEqual(forgot, {
    name: 'auth.password.forgot',
    limit: 5,
    windowSec: 60,
    keyBy: 'ip',
  });
  assert.deepEqual(reset, {
    name: 'auth.password.reset',
    limit: 10,
    windowSec: 60,
    keyBy: 'ip',
  });
  assert.deepEqual(verify, {
    name: 'auth.email.verify',
    limit: 10,
    windowSec: 60,
    keyBy: 'ip',
  });
  assert.deepEqual(resend, {
    name: 'auth.email.resend',
    limit: 3,
    windowSec: 300,
    keyBy: 'authorization-or-ip',
  });
  assert.deepEqual(adminResend, {
    name: 'admin.users.email_verification',
    limit: 10,
    windowSec: 60,
    keyBy: 'authorization-or-ip',
  });
  assert.deepEqual(
    Reflect.getMetadata(
      REQUIRED_PERMISSIONS_KEY,
      UsersController.prototype.resendEmailVerification,
    ),
    ['identity.user.update'],
  );
});

test('OAuth login through a verified provider marks a matching local email verified', async () => {
  let verifiedUpdate: Record<string, unknown> | undefined;
  const user = {
    id: 'user-oauth',
    email: 'person@example.com',
    emailVerifiedAt: null,
    status: 'active',
    deletedAt: null,
  };
  const prisma = {
    oAuthIdentity: {
      findUnique: async () => ({
        id: 'binding-1',
        userId: user.id,
      }),
      update: async () => ({ id: 'binding-1' }),
    },
    user: {
      findUnique: async () => user,
      update: async ({ data }: { data: Record<string, unknown> }) => {
        verifiedUpdate = data;
        return user;
      },
    },
  };
  const service = new OAuthService(
    prisma as never,
    { get: () => undefined } as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const result = await (
    service as unknown as {
      resolveOAuthUser: (
        provider: string,
        identity: { providerAccountId: string; email: string },
        registrationEnabled: boolean,
      ) => Promise<{ userId: string }>;
    }
  ).resolveOAuthUser(
    'google',
    { providerAccountId: 'google-sub', email: 'Person@Example.com' },
    false,
  );
  assert.equal(result.userId, 'user-oauth');
  assert.equal(verifiedUpdate?.emailVerifiedAt instanceof Date, true);
});

test('AuthPolicyService password policy remains compatible with password reset', async () => {
  const policy = new AuthPolicyService(
    {
      setting: {
        findFirst: async () => ({
          id: 'policy-1',
          value: {
            emailPasswordEnabled: true,
            passwordMinLength: 12,
          },
        }),
      },
    } as never,
    { get: () => 'unit-test-secret-with-at-least-32-bytes' } as never,
    { write: async () => undefined } as never,
  );
  await assert.rejects(
    () => policy.assertPassword('short-pass'),
    BadRequestException,
  );
  await policy.assertPassword('LongEnoughPassword1!');
});
