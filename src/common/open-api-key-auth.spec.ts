import assert from 'node:assert/strict';
import { ForbiddenException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { test } from 'node:test';
import { ModuleRegistryService } from './modules/module-registry.service';
import {
  authenticateOpenApiKey,
  OpenApiKeyAuthOptions,
} from './open-api-key-auth';
import { AuthenticatedRequest } from './types/authenticated-request';

const rawApiKey = 'sk_open_api_test_key_123456';
const keyHash = bcrypt.hashSync(rawApiKey, 4);
const request = {
  headers: { 'x-api-key': rawApiKey },
  method: 'POST',
} as AuthenticatedRequest;
const apiKey = {
  id: 'key-1',
  appId: 'app-1',
  tenantId: 'tenant-1',
  name: 'Open API key',
  keyHash,
  keyPrefix: rawApiKey.slice(0, 10),
  scopes: ['ai:chat', 'rag:query'],
  expiresAt: null,
  lastUsedAt: null,
  status: 'active',
  createdBy: null,
  createdAt: new Date('2026-12-01T00:00:00Z'),
  updatedAt: new Date('2026-12-01T00:00:00Z'),
};

interface WorkspaceState {
  status: string;
  deletedAt: Date | null;
  config?: unknown;
}

function prismaWithWorkspace(
  app: WorkspaceState | null,
  tenant: WorkspaceState | null,
) {
  const updates: unknown[] = [];
  const prisma = {
    apiKey: {
      findMany: async (args: {
        where: { keyPrefix: string; status: string };
      }) => {
        assert.deepEqual(args.where, {
          keyPrefix: apiKey.keyPrefix,
          status: 'active',
        });
        return [apiKey];
      },
      update: async (args: unknown) => {
        updates.push(args);
        return apiKey;
      },
    },
    app: {
      findFirst: async (args: {
        where: Record<string, unknown>;
      }) =>
        matchesWorkspace(app, args.where)
          ? { id: apiKey.appId }
          : null,
      findUnique: async () =>
        app ? { id: apiKey.appId, config: app.config ?? null } : null,
    },
    tenant: {
      findFirst: async (args: {
        where: Record<string, unknown>;
        select: Record<string, boolean>;
      }) =>
        matchesWorkspace(tenant, args.where)
          ? {
              id: apiKey.tenantId,
              ...(args.select.config
                ? { config: tenant?.config ?? null }
                : {}),
            }
          : null,
    },
  };
  return { prisma, updates };
}

function matchesWorkspace(
  workspace: WorkspaceState | null,
  where: Record<string, unknown>,
) {
  if (!workspace) return false;
  if ('id' in where && where.id !== apiKey.appId && where.id !== apiKey.tenantId) {
    return false;
  }
  if ('appId' in where && where.appId !== apiKey.appId) {
    return false;
  }
  if ('status' in where && where.status !== workspace.status) {
    return false;
  }
  if ('deletedAt' in where && where.deletedAt !== workspace.deletedAt) {
    return false;
  }
  return true;
}

function moduleRegistryWith(
  prisma: Record<string, unknown>,
) {
  return new ModuleRegistryService(
    prisma as never,
    {
      get: (key: string) =>
        key === 'OPENMOLE_PROFILE' ? 'full' : undefined,
    } as never,
  );
}

async function assertForbiddenCode(
  operation: () => Promise<unknown>,
  code: string,
) {
  await assert.rejects(operation, (error: unknown) => {
    assert.ok(error instanceof ForbiddenException);
    const response = error.getResponse() as { code?: string };
    assert.equal(response.code, code);
    return true;
  });
}

test('open API key auth allows active App and Tenant for AI and knowledge', async () => {
  const { prisma, updates } = prismaWithWorkspace(
    { status: 'active', deletedAt: null },
    { status: 'active', deletedAt: null },
  );
  const moduleRegistry = moduleRegistryWith(prisma);
  const options: OpenApiKeyAuthOptions[] = [
    {
      moduleId: 'ai-center',
      requiredScope: 'ai:chat',
      acceptedScopes: ['ai:*', '*'],
    },
    {
      moduleId: 'knowledge',
      requiredScope: 'rag:query',
      acceptedScopes: ['rag:query', 'rag:*', 'knowledge:query'],
    },
  ];

  for (const option of options) {
    const authenticated = await authenticateOpenApiKey(
      prisma as never,
      moduleRegistry,
      request,
      option,
    );
    assert.equal(authenticated.id, apiKey.id);
  }
  assert.equal(updates.length, 2);
});

test('open API key auth rejects inactive or archived App and Tenant', async () => {
  const archivedAt = new Date('2026-12-14T00:00:00Z');
  const cases: Array<{
    name: string;
    app: WorkspaceState | null;
    tenant: WorkspaceState | null;
  }> = [
    {
      name: 'disabled App',
      app: { status: 'disabled', deletedAt: null },
      tenant: { status: 'active', deletedAt: null },
    },
    {
      name: 'deleted App',
      app: { status: 'active', deletedAt: archivedAt },
      tenant: { status: 'active', deletedAt: null },
    },
    {
      name: 'suspended Tenant',
      app: { status: 'active', deletedAt: null },
      tenant: { status: 'disabled', deletedAt: null },
    },
    {
      name: 'archived Tenant',
      app: { status: 'active', deletedAt: null },
      tenant: { status: 'disabled', deletedAt: archivedAt },
    },
  ];

  for (const item of cases) {
    const { prisma, updates } = prismaWithWorkspace(item.app, item.tenant);
    const moduleRegistry = moduleRegistryWith(prisma);
    await assertForbiddenCode(
      () =>
        authenticateOpenApiKey(
          prisma as never,
          moduleRegistry,
          request,
          {
            moduleId: 'ai-center',
            requiredScope: 'ai:chat',
          },
        ),
      'API_KEY_WORKSPACE_INACTIVE',
    );
    assert.equal(updates.length, 0, `${item.name} must not update lastUsedAt`);
  }
});

test('open API key auth rejects disabled AI and knowledge modules', async () => {
  const cases: Array<{
    name: string;
    appConfig: unknown;
    tenantConfig: unknown;
    options: OpenApiKeyAuthOptions;
  }> = [
    {
      name: 'AI Center disabled at App',
      appConfig: { modules: { 'ai-center': false } },
      tenantConfig: null,
      options: {
        moduleId: 'ai-center',
        requiredScope: 'ai:chat',
      },
    },
    {
      name: 'Knowledge disabled at Tenant',
      appConfig: null,
      tenantConfig: { modules: { knowledge: false } },
      options: {
        moduleId: 'knowledge',
        requiredScope: 'rag:query',
      },
    },
  ];

  for (const item of cases) {
    const { prisma, updates } = prismaWithWorkspace(
      {
        status: 'active',
        deletedAt: null,
        config: item.appConfig,
      },
      {
        status: 'active',
        deletedAt: null,
        config: item.tenantConfig,
      },
    );
    const moduleRegistry = moduleRegistryWith(prisma);
    await assertForbiddenCode(
      () =>
        authenticateOpenApiKey(
          prisma as never,
          moduleRegistry,
          request,
          item.options,
        ),
      'MODULE_DISABLED',
    );
    assert.equal(updates.length, 0, `${item.name} must not update lastUsedAt`);
  }
});
