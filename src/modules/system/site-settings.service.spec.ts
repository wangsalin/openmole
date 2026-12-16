import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { SiteSettingsService } from './site-settings.service';

function createService(
  overrides: Record<string, unknown> = {},
  options?: {
    authPolicy?: Record<string, unknown>;
    app?: Record<string, unknown>;
  },
) {
  let stored: Record<string, unknown> | null = null;
  const audits: Record<string, unknown>[] = [];
  const setting = {
    findFirst: async () => {
      if (!stored) return null;
      return {
        id: 'setting-1',
        value: stored,
        updatedAt: new Date('2026-12-14T00:00:00.000Z'),
      };
    },
    update: async ({ data }: { data: Record<string, unknown> }) => {
      stored = data.value as Record<string, unknown>;
      return {
        id: 'setting-1',
        value: stored,
        updatedAt: new Date('2026-12-14T01:00:00.000Z'),
      };
    },
    create: async ({ data }: { data: Record<string, unknown> }) => {
      stored = data.value as Record<string, unknown>;
      return {
        id: 'setting-1',
        value: stored,
        updatedAt: new Date('2026-12-14T01:00:00.000Z'),
      };
    },
    ...overrides,
  };
  const prisma = {
    setting,
    app: {
      findFirst: async () => ({ id: 'app-1' }),
      ...(options?.app ?? {}),
    },
    $transaction: async (
      callback: (transaction: { setting: typeof setting }) => unknown,
    ) => callback({ setting }),
  };
  const audit = {
    write: async (entry: Record<string, unknown>) => audits.push(entry),
  };
  return {
    service: new SiteSettingsService(
      prisma as never,
      audit as never,
      options?.authPolicy as never,
    ),
    audits,
    getStored: () => stored,
  };
}

const superAdminContext = {
  isPlatform: true,
  isSuperAdmin: true,
  roleIds: ['super'],
  userId: 'user-1',
};

const request = {
  headers: {},
  method: 'PATCH',
  ip: '127.0.0.1',
  get: () => 'test-agent',
};

test('public site settings expose safe defaults without a stored record', async () => {
  const { service } = createService();
  const settings = await service.publicSettings();
  assert.equal(settings.brandName, 'OpenMole');
  assert.equal(settings.defaultLocale, 'zh-CN');
  assert.equal(settings.registrationEnabled, false);
});

test('site branding updates are normalized and audited for a super administrator', async () => {
  const { service, audits } = createService();
  const saved = await service.update(
    {
      brandName: '  Acme Control  ',
      primaryColor: '#AABBCC',
      siteDomain: 'Admin.Example.com',
      defaultLocale: 'en-US',
      timezone: 'Asia/Shanghai',
      registrationGiftCredits: 100,
    },
    superAdminContext,
    request,
  );

  assert.equal(saved.brandName, 'Acme Control');
  assert.equal(saved.primaryColor, '#aabbcc');
  assert.equal(saved.siteDomain, 'admin.example.com');
  assert.equal(audits.length, 1);
  assert.equal(audits[0].action, 'system.branding.update');
});

test('partial site branding updates preserve omitted values', async () => {
  const { service } = createService();
  await service.update(
    {
      brandName: 'Acme Control',
      primaryColor: '#1f6f6b',
      footerText: 'Original footer',
    },
    superAdminContext,
    request,
  );

  const saved = await service.update(
    {
      brandName: undefined,
      footerText: 'Updated footer',
    },
    superAdminContext,
    request,
  );

  assert.equal(saved.brandName, 'Acme Control');
  assert.equal(saved.primaryColor, '#1f6f6b');
  assert.equal(saved.footerText, 'Updated footer');
});

test('site branding writes reject non-super-admin contexts', async () => {
  const { service } = createService();
  await assert.rejects(
    () =>
      service.update(
        { brandName: 'Acme' },
        {
          isPlatform: true,
          isSuperAdmin: false,
          roleIds: ['operator'],
          userId: 'operator',
        },
        request,
      ),
    ForbiddenException,
  );
});

test('site branding rejects invalid domains and timezones', async () => {
  const { service } = createService();
  await assert.rejects(
    () =>
      service.update(
        { siteDomain: 'https://example.com/path' },
        superAdminContext,
        request,
      ),
    BadRequestException,
  );
  await assert.rejects(
    () =>
      service.update(
        { timezone: 'Mars/Olympus' },
        superAdminContext,
        request,
      ),
    BadRequestException,
  );
});

test('registration enablement is delegated to the authentication policy', async () => {
  let registrationEnabled = false;
  const authPolicy = {
    getStoredPolicy: async () => ({ registrationEnabled }),
    updatePolicy: async (input: { registrationEnabled?: boolean }) => {
      registrationEnabled = Boolean(input.registrationEnabled);
      return { registrationEnabled };
    },
  };
  const fixture = createService({}, { authPolicy });
  const saved = await fixture.service.update(
    {
      registrationEnabled: true,
      registrationAppId: 'app-1',
    },
    superAdminContext,
    request,
  );

  assert.equal(saved.registrationEnabled, true);
  assert.equal(saved.registrationAppId, 'app-1');
  assert.equal(
    Object.hasOwn(
      fixture.getStored() as Record<string, unknown>,
      'registrationEnabled',
    ),
    false,
  );
});

test('registration cannot be enabled without an active target app', async () => {
  const fixture = createService();
  await assert.rejects(
    () =>
      fixture.service.update(
        {
          registrationEnabled: true,
          registrationAppId: null,
        },
        superAdminContext,
        request,
      ),
    BadRequestException,
  );
});
