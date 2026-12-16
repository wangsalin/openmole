import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TenantContext } from '../../common/types/authenticated-request';
import { AuthService } from './auth.service';

const context: TenantContext = {
  appId: 'app',
  tenantId: 'tenant',
  roleIds: ['workspace-role'],
  isPlatform: false,
};

function service(overrides?: {
  grants?: Array<{ permissionId: string }>;
  permissions?: Array<{ permissionKey: string }>;
}) {
  const prisma = {
    rolePermission: {
      findMany: async () =>
        overrides?.grants ?? [
          { permissionId: 'prompt-read' },
          { permissionId: 'prompt-publish' },
          { permissionId: 'prompt-read' },
          { permissionId: 'inactive-permission' },
        ],
    },
    permission: {
      findMany: async () =>
        overrides?.permissions ?? [
          { permissionKey: 'ai.prompt.read' },
          { permissionKey: 'ai.prompt.publish' },
        ],
    },
  };

  return new AuthService(
    prisma as never,
    {} as never,
    {} as never,
    { get: () => undefined } as never,
    {} as never,
  );
}

test('returns the active permission keys granted to the current roles', async () => {
  const result = await service().permissions({ sub: 'user' }, context);

  assert.deepEqual(result, {
    isSuperAdmin: false,
    permissions: ['ai.prompt.publish', 'ai.prompt.read'],
  });
});

test('returns an empty permission set when a role has no active grants', async () => {
  const result = await service({
    grants: [],
    permissions: [],
  }).permissions({ sub: 'user' }, context);

  assert.deepEqual(result, {
    isSuperAdmin: false,
    permissions: [],
  });
});

test('marks platform super administrators as unrestricted across app contexts', async () => {
  const role = {
    id: 'platform-admin',
    roleKey: 'platform_super_admin',
    dataScope: 'platform',
    appId: 'app',
    tenantId: null,
    status: 'active',
  };
  const user = {
    sub: 'admin',
    roles: [role],
    memberships: [
      {
        roleId: role.id,
        appId: 'app',
        tenantId: null,
        userId: 'admin',
        status: 'active',
      },
    ],
  };
  const prisma = {
    rolePermission: {
      findMany: async () => {
        throw new Error('super administrators should not query role grants');
      },
    },
  };
  const auth = new AuthService(
    prisma as never,
    {} as never,
    {} as never,
    { get: () => undefined } as never,
    {} as never,
  );

  const result = await auth.permissions(user, {
    ...context,
    appId: 'another-app',
    isPlatform: true,
    isSuperAdmin: true,
  });

  assert.deepEqual(result, {
    isSuperAdmin: true,
    permissions: [],
  });
});
