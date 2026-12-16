import assert from 'node:assert/strict';
import {
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { test } from 'node:test';
import { SelfRegistrationService } from './self-registration.service';

const request = {
  headers: { 'user-agent': 'registration-test' },
  method: 'POST',
  ip: '203.0.113.20',
  requestId: 'registration-request-1',
  get(name: string) {
    return this.headers[name] as string | undefined;
  },
};

function exceptionCode(error: unknown) {
  const response = (
    error as { getResponse?: () => unknown }
  ).getResponse?.();
  assert.ok(response && typeof response === 'object' && 'code' in response);
  return (response as { code: string }).code;
}

function createHarness(options?: {
  registrationEnabled?: boolean;
  maintenanceEnabled?: boolean;
  existingUserId?: string;
  created?: boolean;
}) {
  const audits: Array<Record<string, unknown>> = [];
  let provisionInput: Record<string, unknown> | undefined;
  let verificationUserId: string | undefined;
  const prisma = {
    user: {
      findFirst: async () =>
        options?.existingUserId ? { id: options.existingUserId } : null,
    },
  };
  const authPolicy = {
    getStoredPolicy: async () => ({
      emailPasswordEnabled: true,
      registrationEnabled: options?.registrationEnabled ?? true,
      passwordMinLength: 12,
      loginLockoutThreshold: 5,
      loginLockoutMinutes: 15,
      sessionHours: 168,
      mfaPolicy: 'optional',
      oauthProviders: [],
    }),
    assertPassword: async (password: string) => {
      assert.ok(password.length >= 8);
    },
  };
  const siteSettings = {
    publicSettings: async () => ({
      registrationEnabled: true,
      registrationAppId: 'app-1',
      registrationGiftCredits: 25,
      maintenanceEnabled: options?.maintenanceEnabled ?? false,
      maintenanceMessage: 'Scheduled maintenance',
    }),
  };
  const tenants = {
    createSelfServiceTenant: async (input: Record<string, unknown>) => {
      provisionInput = input;
      if (options?.created === false) {
        return {
          created: false,
          user: { id: 'existing' },
          tenant: null,
        };
      }
      return {
        created: true,
        user: { id: 'user-1', email: input.email },
        tenant: { id: 'tenant-1', appId: input.appId },
      };
    },
  };
  const accountLifecycle = {
    resendEmailVerification: async (userId: string) => {
      verificationUserId = userId;
      return { ok: true };
    },
  };
  const audit = {
    writeSecurityEvent: async (entry: Record<string, unknown>) => {
      audits.push(entry);
      return entry;
    },
  };
  const service = new SelfRegistrationService(
    prisma as never,
    authPolicy as never,
    { assertReady: () => undefined } as never,
    accountLifecycle as never,
    siteSettings as never,
    tenants as never,
    audit as never,
  );
  return {
    service,
    audits,
    getProvisionInput: () => provisionInput,
    getVerificationUserId: () => verificationUserId,
  };
}

const input = {
  email: 'owner@example.com',
  password: 'correct-horse-battery',
  workspaceName: 'Acme AI',
  displayName: 'Acme Owner',
};

test('self-registration fails closed when registration policy is disabled', async () => {
  const { service } = createHarness({ registrationEnabled: false });
  await assert.rejects(
    () => service.register(input, request),
    (error: unknown) => {
      assert.ok(error instanceof ForbiddenException);
      assert.equal(exceptionCode(error), 'REGISTRATION_DISABLED');
      return true;
    },
  );
});

test('self-registration is unavailable during maintenance', async () => {
  const { service } = createHarness({ maintenanceEnabled: true });
  await assert.rejects(
    () => service.register(input, request),
    (error: unknown) => {
      assert.ok(error instanceof ServiceUnavailableException);
      assert.equal(exceptionCode(error), 'MAINTENANCE_MODE');
      return true;
    },
  );
});

test('self-registration uses a generic response for an existing account', async () => {
  const harness = createHarness({ existingUserId: 'existing-user' });
  const result = await harness.service.register(input, request);
  assert.deepEqual(result, { ok: true, verificationRequired: true });
  assert.equal(harness.getProvisionInput(), undefined);
  assert.equal(harness.audits[0].action, 'auth.registration.accepted');
});

test('self-registration provisions a tenant, welcome credits, and verification', async () => {
  const harness = createHarness();
  const result = await harness.service.register(input, request);
  assert.deepEqual(result, { ok: true, verificationRequired: true });
  const provision = harness.getProvisionInput();
  assert.ok(provision);
  assert.equal(provision.appId, 'app-1');
  assert.equal(provision.email, 'owner@example.com');
  assert.equal(provision.workspaceName, 'Acme AI');
  assert.equal(provision.giftCredits, 25);
  assert.match(String(provision.passwordHash), /^\$2[aby]\$/);
  assert.notEqual(provision.passwordHash, input.password);
  assert.equal(harness.getVerificationUserId(), 'user-1');
  assert.deepEqual(
    harness.audits.map((entry) => entry.action),
    ['auth.registration.completed'],
  );
});
