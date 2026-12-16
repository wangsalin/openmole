import assert from 'node:assert/strict';
import {
  BadRequestException,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { test } from 'node:test';
import { generateTotpCode, generateTotpSecret } from './mfa-totp';
import { MfaService } from './mfa.service';

interface ChallengeFixture {
  id: string;
  challengeHash: string;
  userId: string;
  purpose: 'login' | 'enrollment';
  attempts: number;
  maxAttempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
  ip?: string | null;
  userAgent?: string | null;
  createdAt: Date;
}

function makeFixture() {
  const secret = generateTotpSecret();
  const passwordHash = bcrypt.hashSync('CorrectPassword!', 4);
  const user = {
    id: 'user-1',
    email: 'admin@example.com',
    phone: null,
    passwordHash,
    displayName: 'Admin',
    avatarUrl: null,
    authVersion: 1,
    failedLoginAttempts: 0,
    lockedUntil: null,
    mfaEnabled: true,
    mfaSecretCiphertext: `sealed:${secret}`,
    mfaEnrolledAt: new Date(),
    mfaFailedAttempts: 0,
    mfaLockedUntil: null,
    mfaLastUsedStep: null,
    status: 'active' as const,
    lastLoginAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
  };
  const challenges: ChallengeFixture[] = [];
  const recoveryCodes: Array<{
    id: string;
    userId: string;
    codeHash: string;
    usedAt: Date | null;
    createdAt: Date;
  }> = [];
  let challengeSequence = 0;
  let recoverySequence = 0;
  const audits: Array<Record<string, unknown>> = [];
  const prisma = {
    user: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === user.id ? user : null,
      update: async ({
        data,
      }: {
        data: Record<string, unknown>;
      }) => {
        for (const [key, value] of Object.entries(data)) {
          if (
            value &&
            typeof value === 'object' &&
            'increment' in (value as Record<string, unknown>)
          ) {
            const increment = Number(
              (value as { increment: number }).increment,
            );
            (user as Record<string, unknown>)[key] =
              Number((user as Record<string, unknown>)[key] ?? 0) + increment;
          } else if (value !== undefined) {
            (user as Record<string, unknown>)[key] = value;
          }
        }
        return user;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: {
          id: string;
          OR?: Array<
            | { mfaLastUsedStep: null }
            | { mfaLastUsedStep: { lt: number } }
          >;
        };
        data: Record<string, unknown>;
      }) => {
        if (where.id !== user.id) return { count: 0 };
        if (where.OR) {
          const matches = where.OR.some((condition) => {
            if ('mfaLastUsedStep' in condition) {
              const expected = condition.mfaLastUsedStep;
              if (expected === null) return user.mfaLastUsedStep === null;
              return (
                user.mfaLastUsedStep !== null &&
                user.mfaLastUsedStep < expected.lt
              );
            }
            return false;
          });
          if (!matches) return { count: 0 };
        }
        Object.assign(user, data);
        return { count: 1 };
      },
    },
    mfaChallenge: {
      create: async ({
        data,
      }: {
        data: Omit<ChallengeFixture, 'id' | 'createdAt' | 'attempts' | 'consumedAt'>;
      }) => {
        const challenge = {
          ...data,
          id: `challenge-${++challengeSequence}`,
          attempts: 0,
          consumedAt: null,
          createdAt: new Date(),
        };
        challenges.push(challenge);
        return challenge;
      },
      findUnique: async ({
        where,
      }: {
        where: { challengeHash: string };
      }) =>
        challenges.find(
          (challenge) => challenge.challengeHash === where.challengeHash,
        ) ?? null,
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Record<string, unknown>;
      }) => {
        const challenge = challenges.find((item) => item.id === where.id)!;
        Object.assign(challenge, data);
        return challenge;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: {
          id: string;
          consumedAt: null;
          expiresAt?: { gt: Date };
        };
        data: Record<string, unknown>;
      }) => {
        const challenge = challenges.find((item) => item.id === where.id);
        if (
          !challenge ||
          challenge.consumedAt !== null ||
          (where.expiresAt?.gt && challenge.expiresAt <= where.expiresAt.gt)
        ) {
          return { count: 0 };
        }
        Object.assign(challenge, data);
        return { count: 1 };
      },
    },
    userMfaRecoveryCode: {
      count: async ({ where }: { where: { userId: string; usedAt: null } }) =>
        recoveryCodes.filter(
          (code) => code.userId === where.userId && code.usedAt === null,
        ).length,
      findMany: async ({
        where,
      }: {
        where: { userId: string; usedAt: null };
      }) =>
        recoveryCodes.filter(
          (code) => code.userId === where.userId && code.usedAt === null,
        ),
      createMany: async ({
        data,
      }: {
        data: Array<{ userId: string; codeHash: string }>;
      }) => {
        for (const entry of data) {
          recoveryCodes.push({
            ...entry,
            id: `recovery-${++recoverySequence}`,
            usedAt: null,
            createdAt: new Date(),
          });
        }
        return { count: data.length };
      },
      deleteMany: async ({ where }: { where: { userId: string } }) => {
        let count = 0;
        for (let index = recoveryCodes.length - 1; index >= 0; index -= 1) {
          if (recoveryCodes[index].userId === where.userId) {
            recoveryCodes.splice(index, 1);
            count += 1;
          }
        }
        return { count };
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: string; usedAt: null };
        data: { usedAt: Date };
      }) => {
        const code = recoveryCodes.find((item) => item.id === where.id);
        if (!code || code.usedAt !== null) return { count: 0 };
        Object.assign(code, data);
        return { count: 1 };
      },
    },
    userSession: {
      updateMany: async () => ({ count: 1 }),
    },
    $transaction: async <T>(
      callback: (transaction: unknown) => Promise<T>,
    ) => callback(prisma),
  };
  const policy = {
    getStoredPolicy: async () => ({
      emailPasswordEnabled: true,
      registrationEnabled: false,
      passwordMinLength: 8,
      loginLockoutThreshold: 5,
      loginLockoutMinutes: 15,
      sessionHours: 168,
      mfaPolicy: 'optional' as const,
      oauthProviders: [],
    }),
    sealMfaSecret: (value: string) => `sealed:${value}`,
    openMfaSecret: (value: string) => value.replace(/^sealed:/, ''),
  };
  const audit = {
    writeSecurityEvent: async (entry: Record<string, unknown>) => {
      audits.push(entry);
      return entry;
    },
  };
  const service = new MfaService(
    prisma as never,
    policy as never,
    audit as never,
    { get: () => undefined } as never,
  );
  return {
    service,
    user,
    secret,
    challenges,
    recoveryCodes,
    audits,
  };
}

test('MFA challenges persist only a hash and TOTP verification consumes them once', async () => {
  const fixture = makeFixture();
  const challenge = await fixture.service.createChallenge(
    fixture.user.id,
    'login',
  );
  assert.equal(fixture.challenges[0].challengeHash === challenge.challengeToken, false);
  assert.match(fixture.challenges[0].challengeHash, /^[a-f0-9]{64}$/);

  const code = generateTotpCode(fixture.secret).code;
  const result = await fixture.service.verifyLoginChallenge(
    challenge.challengeToken,
    code,
  );
  assert.deepEqual(result, { userId: fixture.user.id, method: 'totp' });
  assert.equal(fixture.challenges[0].consumedAt instanceof Date, true);
  assert.equal(fixture.user.mfaFailedAttempts, 0);
  assert.equal(fixture.audits.at(-1)?.action, 'auth.mfa.verify.succeeded');

  await assert.rejects(
    () =>
      fixture.service.verifyLoginChallenge(
        challenge.challengeToken,
        code,
      ),
    UnauthorizedException,
  );
});

test('MFA recovery codes are one-use credentials', async () => {
  const fixture = makeFixture();
  const recoveryCode = 'AAAA-BBBB-CCCC-DDDD-EEEE';
  fixture.recoveryCodes.push({
    id: 'recovery-1',
    userId: fixture.user.id,
    codeHash: await bcrypt.hash(recoveryCode, 4),
    usedAt: null,
    createdAt: new Date(),
  });
  const challenge = await fixture.service.createChallenge(
    fixture.user.id,
    'login',
  );

  const result = await fixture.service.verifyLoginChallenge(
    challenge.challengeToken,
    recoveryCode,
    'recovery_code',
  );
  assert.equal(result.method, 'recovery_code');
  assert.equal(fixture.recoveryCodes[0].usedAt instanceof Date, true);
});

test('MFA enrollment returns recovery codes once and stores only hashes', async () => {
  const fixture = makeFixture();
  fixture.user.mfaEnabled = false;
  fixture.user.mfaEnrolledAt = null;
  const result = await fixture.service.confirmAuthenticatedEnrollment(
    fixture.user.id,
    generateTotpCode(fixture.secret).code,
  );

  assert.equal(result.recoveryCodes.length, 10);
  assert.equal(fixture.user.mfaEnabled, true);
  assert.equal(fixture.recoveryCodes.length, 10);
  assert.equal(
    fixture.recoveryCodes.some(({ codeHash }) =>
      result.recoveryCodes.includes(codeHash),
    ),
    false,
  );
  assert.equal(fixture.audits.at(-1)?.action, 'auth.mfa.enrolled');
});

test('authenticated enrollment cannot be confirmed without a pending setup secret', async () => {
  const fixture = makeFixture();
  fixture.user.mfaEnabled = false;
  fixture.user.mfaEnrolledAt = null;
  fixture.user.mfaSecretCiphertext = null;

  await assert.rejects(
    () =>
      fixture.service.confirmAuthenticatedEnrollment(
        fixture.user.id,
        '123456',
      ),
    BadRequestException,
  );
});

test('a TOTP time step can only be consumed once under concurrent verification', async () => {
  const fixture = makeFixture();
  const consume = (
    fixture.service as unknown as {
      consumeVerifiedFactor: (
        transaction: unknown,
        userId: string,
        verification: { valid: boolean; step: number },
      ) => Promise<void>;
    }
  ).consumeVerifiedFactor.bind(fixture.service);

  await assert.rejects(
    () =>
      consume(
        {
          user: {
            updateMany: async () => ({ count: 0 }),
          },
        },
        fixture.user.id,
        { valid: true, step: 123 },
      ),
    UnauthorizedException,
  );
});

test('repeated invalid MFA codes consume the challenge and lock the user', async () => {
  const fixture = makeFixture();
  const challenge = await fixture.service.createChallenge(
    fixture.user.id,
    'login',
  );
  fixture.challenges[0].maxAttempts = 1;

  await assert.rejects(
    () =>
      fixture.service.verifyLoginChallenge(
        challenge.challengeToken,
        '000000',
      ),
    UnauthorizedException,
  );
  assert.equal(fixture.challenges[0].consumedAt instanceof Date, true);
  assert.equal(fixture.user.mfaLockedUntil instanceof Date, true);
  assert.equal(fixture.audits.at(-1)?.action, 'auth.mfa.verify.failed');
});

test('sensitive MFA actions count invalid factors and write a security event', async () => {
  const fixture = makeFixture();

  await assert.rejects(
    () =>
      fixture.service.disable(
        fixture.user.id,
        'CorrectPassword!',
        '000000',
        'totp',
      ),
    UnauthorizedException,
  );

  assert.equal(fixture.user.mfaFailedAttempts, 1);
  assert.equal(fixture.audits.at(-1)?.action, 'auth.mfa.disable.failed');
});
