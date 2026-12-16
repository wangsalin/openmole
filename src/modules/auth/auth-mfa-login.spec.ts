import assert from 'node:assert/strict';
import { ServiceUnavailableException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { test } from 'node:test';
import { AuthService } from './auth.service';

test('password login with enrolled MFA returns a challenge without creating a session', async () => {
  const passwordHash = await bcrypt.hash('CorrectPassword!', 4);
  const user = {
    id: 'user-1',
    email: 'admin@example.com',
    passwordHash,
    authVersion: 1,
    failedLoginAttempts: 0,
    lockedUntil: null,
    mfaEnabled: true,
    mfaLockedUntil: null,
    status: 'active',
    deletedAt: null,
  };
  let sessionCreated = false;
  const prisma = {
    user: {
      findUnique: async () => user,
      update: async () => user,
    },
    userSession: {
      create: async () => {
        sessionCreated = true;
        throw new Error('A session must not be created before MFA');
      },
    },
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
  };
  const mfa = {
    createChallenge: async () => ({
      challengeToken: 'challenge-token-with-at-least-thirty-two-characters',
      expiresAt: new Date(Date.now() + 60_000),
      purpose: 'login' as const,
    }),
  };
  const auditEntries: Array<Record<string, unknown>> = [];
  const auth = new AuthService(
    prisma as never,
    {} as never,
    {
      writeSecurityEvent: async (entry: Record<string, unknown>) => {
        auditEntries.push(entry);
        return entry;
      },
    } as never,
    { get: () => undefined } as never,
    policy as never,
    undefined,
    mfa as never,
  );

  const result = await auth.login({
    email: 'admin@example.com',
    password: 'CorrectPassword!',
  });

  assert.equal('accessToken' in result, false);
  assert.equal(result.mfaRequired, true);
  assert.equal(result.enrollmentRequired, false);
  assert.deepEqual(result.methods, ['totp', 'recovery_code']);
  assert.equal(sessionCreated, false);
  assert.equal(auditEntries.at(-1)?.action, 'auth.login.mfa_required');
});

test('required MFA sends an unenrolled user to secure enrollment', async () => {
  const passwordHash = await bcrypt.hash('CorrectPassword!', 4);
  const user = {
    id: 'user-2',
    email: 'operator@example.com',
    passwordHash,
    authVersion: 1,
    failedLoginAttempts: 0,
    lockedUntil: null,
    mfaEnabled: false,
    mfaLockedUntil: null,
    status: 'active',
    deletedAt: null,
  };
  const prisma = {
    user: {
      findUnique: async () => user,
      update: async () => user,
    },
    userSession: {
      create: async () => {
        throw new Error('A session must not be created before required MFA enrollment');
      },
    },
  };
  const policy = {
    getStoredPolicy: async () => ({
      emailPasswordEnabled: true,
      registrationEnabled: false,
      passwordMinLength: 8,
      loginLockoutThreshold: 5,
      loginLockoutMinutes: 15,
      sessionHours: 168,
      mfaPolicy: 'required' as const,
      oauthProviders: [],
    }),
  };
  let purpose: string | undefined;
  const mfa = {
    createChallenge: async (_userId: string, requestedPurpose: string) => {
      purpose = requestedPurpose;
      return {
        challengeToken: 'enrollment-token-with-at-least-thirty-two-characters',
        expiresAt: new Date(Date.now() + 60_000),
        purpose: requestedPurpose,
      };
    },
  };
  const auth = new AuthService(
    prisma as never,
    {} as never,
    {
      writeSecurityEvent: async () => ({}),
    } as never,
    { get: () => undefined } as never,
    policy as never,
    undefined,
    mfa as never,
  );

  const result = await auth.login({
    email: 'operator@example.com',
    password: 'CorrectPassword!',
  });

  assert.equal(purpose, 'enrollment');
  assert.equal(result.mfaRequired, true);
  assert.equal(result.enrollmentRequired, true);
  assert.deepEqual(result.methods, ['totp']);
});

test('MFA-required login fails closed when the MFA service is unavailable', async () => {
  const passwordHash = await bcrypt.hash('CorrectPassword!', 4);
  const user = {
    id: 'user-3',
    email: 'finance@example.com',
    passwordHash,
    authVersion: 1,
    failedLoginAttempts: 0,
    lockedUntil: null,
    mfaEnabled: true,
    mfaLockedUntil: null,
    status: 'active',
    deletedAt: null,
  };
  let sessionCreated = false;
  const prisma = {
    user: {
      findUnique: async () => user,
      update: async () => user,
    },
    userSession: {
      create: async () => {
        sessionCreated = true;
        throw new Error('A session must not be created when MFA is unavailable');
      },
    },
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
  };
  const auth = new AuthService(
    prisma as never,
    {} as never,
    {
      writeSecurityEvent: async () => ({}),
    } as never,
    { get: () => undefined } as never,
    policy as never,
  );

  await assert.rejects(
    () =>
      auth.login({
        email: 'finance@example.com',
        password: 'CorrectPassword!',
      }),
    ServiceUnavailableException,
  );
  assert.equal(sessionCreated, false);
});
