import assert from 'node:assert/strict';
import { ForbiddenException } from '@nestjs/common';
import { test } from 'node:test';
import { TenantContext } from '../../common/types/authenticated-request';
import { assertActiveTenantContextScope } from './jwt-auth.guard';

function makePrisma(options: {
  appActive?: boolean;
  tenant?: { appId: string; active: boolean } | null;
}) {
  return {
    app: {
      findFirst: async () =>
        options.appActive ? { id: 'app-2' } : null,
    },
    tenant: {
      findFirst: async ({ where }: { where: { appId: string } }) =>
        options.tenant?.active && options.tenant.appId === where.appId
          ? { id: 'tenant-2' }
          : null,
    },
  } as never;
}

const platformContext: TenantContext = {
  appId: 'app-2',
  tenantId: null,
  userId: 'operator-1',
  isPlatform: true,
  isSuperAdmin: false,
  isAppScope: false,
  roleIds: ['role-operator'],
};

test('platform context guard accepts active app-wide and tenant contexts', async () => {
  await assert.doesNotReject(() =>
    assertActiveTenantContextScope(
      makePrisma({ appActive: true }),
      platformContext,
    ),
  );
  await assert.doesNotReject(() =>
    assertActiveTenantContextScope(
      makePrisma({
        appActive: true,
        tenant: { appId: 'app-2', active: true },
      }),
      { ...platformContext, tenantId: 'tenant-2' },
    ),
  );
});

test('platform context guard rejects inactive apps and cross-app tenants', async () => {
  await assert.rejects(
    () =>
      assertActiveTenantContextScope(
        makePrisma({ appActive: false }),
        platformContext,
      ),
    ForbiddenException,
  );
  await assert.rejects(
    () =>
      assertActiveTenantContextScope(
        makePrisma({
          appActive: true,
          tenant: { appId: 'app-1', active: true },
        }),
        { ...platformContext, tenantId: 'tenant-2' },
      ),
    ForbiddenException,
  );
  await assert.rejects(
    () =>
      assertActiveTenantContextScope(
        makePrisma({
          appActive: true,
          tenant: { appId: 'app-2', active: false },
        }),
        { ...platformContext, tenantId: 'tenant-2' },
      ),
    ForbiddenException,
  );
});
