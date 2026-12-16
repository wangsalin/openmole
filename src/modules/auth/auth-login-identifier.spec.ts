import assert from 'node:assert/strict';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { test } from 'node:test';
import { AuthService, normalizeLoginPhone } from './auth.service';
import { LoginDto } from './dto/login.dto';

function policy() {
  return {
    getStoredPolicy: async () => ({
      emailPasswordEnabled: true,
      registrationEnabled: false,
      passwordMinLength: 8,
      loginLockoutThreshold: 5,
      loginLockoutMinutes: 15,
      sessionHours: 168,
      mfaPolicy: 'disabled' as const,
      oauthProviders: [],
    }),
  };
}

function makeAuth(
  prisma: Record<string, unknown>,
  auditEntries: Array<Record<string, unknown>> = [],
) {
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
    policy() as never,
  );
  return { auth, auditEntries };
}

function stubAuthentication(auth: AuthService) {
  (
    auth as unknown as {
      continueAuthentication: () => Promise<Record<string, unknown>>;
    }
  ).continueAuthentication = async () => ({
    accessToken: 'test-access-token',
    activeContext: { appId: 'app-1', tenantId: null },
  });
}

test('login DTO accepts legacy email and new email-or-phone identifier', async () => {
  const legacy = plainToInstance(LoginDto, {
    email: 'user@example.com',
    password: 'CorrectPassword!',
  });
  assert.deepEqual(await validate(legacy), []);

  const phone = plainToInstance(LoginDto, {
    identifier: '+86 138-0013-8000',
    password: 'CorrectPassword!',
  });
  assert.deepEqual(await validate(phone), []);

  const invalid = plainToInstance(LoginDto, {
    identifier: 'not-an-email-or-phone',
    password: 'CorrectPassword!',
  });
  assert.ok((await validate(invalid)).some((error) => error.property === 'identifier'));

  const empty = plainToInstance(LoginDto, {
    password: 'CorrectPassword!',
  });
  assert.ok((await validate(empty)).length >= 1);
});

test('phone normalization is stable and includes China lookup variants', () => {
  assert.equal(
    normalizeLoginPhone('+86 138-0013-8000'),
    '+8613800138000',
  );
  assert.equal(normalizeLoginPhone('008613800138000'), '+8613800138000');
  assert.equal(normalizeLoginPhone('13800138000'), '13800138000');
  assert.equal(normalizeLoginPhone('user@example.com'), null);
  assert.equal(normalizeLoginPhone('123'), null);
});

test('legacy email login still uses the email lookup contract', async () => {
  const passwordHash = await bcrypt.hash('CorrectPassword!', 4);
  const user = {
    id: 'user-email',
    email: 'user@example.com',
    phone: null,
    passwordHash,
    authVersion: 1,
    failedLoginAttempts: 0,
    lockedUntil: null,
    mfaEnabled: false,
    mfaLockedUntil: null,
    status: 'active',
    deletedAt: null,
  };
  let lookupWhere: Record<string, unknown> | undefined;
  const prisma = {
    user: {
      findUnique: async ({ where }: { where: Record<string, unknown> }) => {
        lookupWhere = where;
        return user;
      },
      findMany: async () => {
        throw new Error('Exact email match should not fall back');
      },
    },
  };
  const { auth, auditEntries } = makeAuth(prisma);
  stubAuthentication(auth);

  const result = await auth.login({
    email: 'user@example.com',
    password: 'CorrectPassword!',
  });

  assert.equal('accessToken' in result, true);
  assert.deepEqual(lookupWhere, { email: 'user@example.com' });
  assert.equal(auditEntries.at(-1)?.action, 'auth.login.succeeded');
});

test('phone identifier login finds normalized variants and issues a session', async () => {
  const passwordHash = await bcrypt.hash('CorrectPassword!', 4);
  const user = {
    id: 'user-phone',
    email: null,
    phone: '+8613800138000',
    passwordHash,
    authVersion: 1,
    failedLoginAttempts: 0,
    lockedUntil: null,
    mfaEnabled: false,
    mfaLockedUntil: null,
    status: 'active',
    deletedAt: null,
  };
  let lookupWhere: Record<string, unknown> | undefined;
  const prisma = {
    user: {
      findUnique: async () => null,
      findMany: async ({ where }: { where: Record<string, unknown> }) => {
        lookupWhere = where;
        return [user];
      },
    },
  };
  const { auth, auditEntries } = makeAuth(prisma);
  stubAuthentication(auth);

  const result = await auth.login({
    identifier: '138 0013 8000',
    password: 'CorrectPassword!',
  });

  assert.equal('accessToken' in result, true);
  const phoneFilter = (lookupWhere?.phone as { in?: string[] } | undefined)?.in;
  assert.ok(phoneFilter?.includes('13800138000'));
  assert.ok(phoneFilter?.includes('+8613800138000'));
  assert.ok(phoneFilter?.includes('8613800138000'));
  assert.equal(auditEntries.at(-1)?.action, 'auth.login.succeeded');
  assert.equal(
    (auditEntries.at(-1)?.after as Record<string, unknown>)?.identifierType,
    'phone',
  );
});

test('ambiguous phone matches are rejected without revealing the account', async () => {
  const passwordHash = await bcrypt.hash('CorrectPassword!', 4);
  const base = {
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
      findUnique: async () => null,
      findMany: async () => [
        { ...base, id: 'user-a', email: null, phone: '13800138000' },
        { ...base, id: 'user-b', email: null, phone: '+8613800138000' },
      ],
    },
  };
  const { auth, auditEntries } = makeAuth(prisma);

  await assert.rejects(
    () =>
      auth.login({
        identifier: '13800138000',
        password: 'CorrectPassword!',
      }),
    (error: unknown) =>
      error instanceof UnauthorizedException &&
      error.message === 'Invalid credentials',
  );
  assert.equal(
    (auditEntries.at(-1)?.after as Record<string, unknown>)?.reason,
    'ambiguous_identifier',
  );
});

test('inactive phone users and wrong phone credentials fail generically', async () => {
  const passwordHash = await bcrypt.hash('CorrectPassword!', 4);
  const inactive = {
    id: 'user-inactive',
    email: null,
    phone: '13800138000',
    passwordHash,
    authVersion: 1,
    failedLoginAttempts: 0,
    lockedUntil: null,
    mfaEnabled: false,
    mfaLockedUntil: null,
    status: 'inactive',
    deletedAt: null,
  };
  let updates = 0;
  const inactivePrisma = {
    user: {
      findUnique: async () => null,
      findMany: async () => [inactive],
      update: async () => {
        updates += 1;
        return inactive;
      },
    },
  };
  const inactiveHarness = makeAuth(inactivePrisma);
  await assert.rejects(
    () =>
      inactiveHarness.auth.login({
        identifier: '13800138000',
        password: 'CorrectPassword!',
      }),
    (error: unknown) =>
      error instanceof UnauthorizedException &&
      error.message === 'Invalid credentials',
  );
  assert.equal(updates, 0);
  assert.equal(
    (inactiveHarness.auditEntries.at(-1)?.after as Record<string, unknown>)
      ?.reason,
    'user_not_found_or_inactive',
  );

  const active = { ...inactive, status: 'active' };
  const activePrisma = {
    user: {
      findUnique: async () => null,
      findMany: async () => [active],
      update: async () => active,
    },
  };
  const activeHarness = makeAuth(activePrisma);
  await assert.rejects(
    () =>
      activeHarness.auth.login({
        identifier: '13800138000',
        password: 'WrongPassword!',
      }),
    (error: unknown) =>
      error instanceof UnauthorizedException &&
      error.message === 'Invalid credentials',
  );
  assert.equal(
    (activeHarness.auditEntries.at(-1)?.after as Record<string, unknown>)
      ?.reason,
    'invalid_password',
  );
});

test('login rejects requests without an identifier', async () => {
  const { auth } = makeAuth({
    user: { findUnique: async () => null, findMany: async () => [] },
  });
  await assert.rejects(
    () =>
      auth.login({
        password: 'CorrectPassword!',
      } as LoginDto),
    BadRequestException,
  );
});
