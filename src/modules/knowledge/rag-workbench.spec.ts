import assert from 'node:assert/strict';
import {
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import { test } from 'node:test';
import {
  AuthenticatedRequest,
  TenantContext,
} from '../../common/types/authenticated-request';
import { KnowledgeController } from './knowledge.controller';
import { KnowledgeService } from './knowledge.service';

const tenantContext: TenantContext = {
  appId: 'app-a',
  tenantId: 'tenant-a',
  userId: 'user-a',
  isPlatform: false,
  isAppScope: false,
  roleIds: ['role-a'],
};

function serviceWith(
  prisma: Record<string, unknown>,
  moduleRegistry: Record<string, unknown> = {},
) {
  return new KnowledgeService(
    prisma as never,
    new ConfigService({}),
    {} as never,
    moduleRegistry as never,
  );
}

test('RAG config resolves knowledge-base, tenant, and platform overrides in order', async () => {
  const prisma = {
    app: {
      findUnique: async () => ({ id: 'app-a', status: 'active' }),
    },
    knowledgeBase: {
      findUnique: async () => ({
        id: 'kb-a',
        appId: 'app-a',
        tenantId: 'tenant-a',
        visibility: 'tenant',
        status: 'active',
        deletedAt: null,
      }),
    },
    tenant: {
      findUnique: async () => ({
        id: 'tenant-a',
        appId: 'app-a',
        status: 'active',
        deletedAt: null,
      }),
    },
    ragConfig: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        if (where.knowledgeBaseId === 'kb-a') {
          return {
            id: 'config-base',
            appId: 'app-a',
            tenantId: 'tenant-a',
            knowledgeBaseId: 'kb-a',
            name: 'base',
            topK: 12,
            scoreThreshold: 0.5,
            status: 'active',
            config: {
              chunkSize: 1200,
              overlap: 200,
              rerank: false,
              searchDepth: 5,
            },
            createdAt: new Date(),
            updatedAt: new Date(),
          };
        }
        if (where.tenantId === 'tenant-a') {
          return {
            id: 'config-tenant',
            appId: 'app-a',
            tenantId: 'tenant-a',
            knowledgeBaseId: null,
            name: 'tenant',
            topK: 8,
            scoreThreshold: 0.2,
            status: 'active',
            config: { searchDepth: 3, rerank: true },
            createdAt: new Date(),
            updatedAt: new Date(),
          };
        }
        return {
          id: 'config-platform',
          appId: 'app-a',
          tenantId: null,
          knowledgeBaseId: null,
          name: 'platform',
          topK: 5,
          scoreThreshold: 0.1,
          status: 'active',
          config: { chunkSize: 1000, overlap: 100, searchDepth: 2 },
          createdAt: new Date(),
          updatedAt: new Date(),
        };
      },
    },
  };
  const service = serviceWith(prisma);
  const result = await service.ragConfig(
    { knowledgeBaseId: 'kb-a' },
    tenantContext,
  );

  assert.deepEqual(result.layers, [
    'platform',
    'tenant',
    'knowledge_base',
  ]);
  assert.deepEqual(result.effective, {
    chunkSize: 1200,
    overlap: 200,
    topK: 12,
    minScore: 0.5,
    rerank: false,
    searchDepth: 5,
  });
});

test('RAG config rejects overlapping chunks before writing', async () => {
  const prisma = {
    app: {
      findUnique: async () => ({ id: 'app-a', status: 'active' }),
    },
    tenant: {
      findUnique: async () => ({
        id: 'tenant-a',
        appId: 'app-a',
        status: 'active',
        deletedAt: null,
      }),
    },
    ragConfig: {
      findFirst: async () => null,
    },
    $transaction: async () => {
      throw new Error('invalid config must not be written');
    },
  };
  const service = serviceWith(prisma);

  await assert.rejects(
    () =>
      service.saveRagConfig(
        {
          scope: 'tenant',
          chunkSize: 500,
          overlap: 500,
        },
        tenantContext,
      ),
    BadRequestException,
  );
});

test('RAG debug query rejects a knowledge base from another tenant', async () => {
  const prisma = {
    app: {
      findUnique: async () => ({ id: 'app-a', status: 'active' }),
    },
    knowledgeBase: {
      findUnique: async () => ({
        id: 'kb-b',
        appId: 'app-a',
        tenantId: 'tenant-b',
        visibility: 'tenant',
        status: 'active',
        deletedAt: null,
      }),
    },
  };
  const service = serviceWith(prisma);

  await assert.rejects(
    () =>
      service.debugRagQuery(
        { knowledgeBaseId: 'kb-b', query: 'secret query' },
        tenantContext,
      ),
    ForbiddenException,
  );
});

test('RAG debug overrides are temporary and query logs stay tenant scoped', async () => {
  let logPayload: Record<string, unknown> | undefined;
  const prisma = {
    app: {
      findUnique: async () => ({ id: 'app-a', status: 'active' }),
    },
    knowledgeBase: {
      findUnique: async () => ({
        id: 'kb-a',
        appId: 'app-a',
        tenantId: 'tenant-a',
        visibility: 'tenant',
        status: 'active',
        deletedAt: null,
      }),
      findMany: async () => [{ id: 'kb-a' }],
    },
    tenant: {
      findUnique: async () => ({
        id: 'tenant-a',
        appId: 'app-a',
        status: 'active',
        deletedAt: null,
      }),
    },
    ragConfig: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        where.tenantId === 'tenant-a'
          ? {
              id: 'config-tenant',
              appId: 'app-a',
              tenantId: 'tenant-a',
              knowledgeBaseId: null,
              name: 'tenant',
              topK: 5,
              scoreThreshold: 0,
              status: 'active',
              config: { rerank: true, searchDepth: 3 },
              createdAt: new Date(),
              updatedAt: new Date(),
            }
          : null,
      create: async () => {
        throw new Error('debug query must not persist temporary config');
      },
      update: async () => {
        throw new Error('debug query must not persist temporary config');
      },
    },
    aiModelRoute: { findMany: async () => [] },
    $queryRaw: async () => {
      throw new Error('vector unavailable');
    },
    knowledgeChunk: {
      findMany: async () => [
        {
          id: 'chunk-a',
          appId: 'app-a',
          tenantId: 'tenant-a',
          knowledgeBaseId: 'kb-a',
          knowledgeFileId: 'knowledge-file-a',
          chunkIndex: 0,
          content: 'hello tenant knowledge',
          embedding: null,
          metadata: {
            page: 1,
            objectKey: 'private/secret/path.pdf',
            nested: { apiKey: 'do-not-leak', keep: true },
          },
          createdAt: new Date(),
        },
      ],
    },
    knowledgeFile: {
      findMany: async () => [
        { id: 'knowledge-file-a', fileId: 'file-a' },
      ],
    },
    fileAsset: {
      findMany: async () => [
        { id: 'file-a', fileName: 'guide.md', mimeType: 'text/markdown' },
      ],
    },
    ragQueryLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        logPayload = data;
        return { id: 'rag-log-a' };
      },
    },
    publicKnowledgeDocument: {
      findMany: async () => [],
    },
  };
  const service = serviceWith(prisma);
  const result = await service.debugRagQuery(
    {
      knowledgeBaseId: 'kb-a',
      query: 'hello',
      topK: 3,
      minScore: 0.1,
      rerank: false,
    },
    tenantContext,
  );

  assert.equal(result.effectiveConfig.topK, 3);
  assert.equal(result.effectiveConfig.rerank, false);
  assert.equal(result.hitCount, 1);
  assert.equal(result.sources[0].fileName, 'guide.md');
  assert.equal(result.sources[0].citationId, 'c1');
  assert.equal(result.sources[0].sourceType, 'knowledge_file');
  assert.equal(result.sources[0].sourceId, 'knowledge-file-a');
  assert.equal(result.sources[0].title, 'guide.md');
  assert.deepEqual(result.sources[0].locator, {
    kind: 'chunk',
    chunkIndex: 0,
  });
  assert.equal(result.citations.length, 1);
  assert.equal(result.citations[0].citationId, 'c1');
  assert.equal(result.citations[0].sourceType, 'knowledge_file');
  assert.equal(result.citations[0].sourceId, 'knowledge-file-a');
  assert.equal(result.citations[0].chunkIndex, 0);
  assert.equal(result.citations[0].score, result.sources[0].score);
  const metadata = result.sources[0].metadata as Record<string, unknown>;
  assert.equal(metadata.page, 1);
  assert.equal('objectKey' in metadata, false);
  assert.equal(
    'apiKey' in (metadata.nested as Record<string, unknown>),
    false,
  );
  assert.equal(logPayload?.appId, 'app-a');
  assert.equal(logPayload?.tenantId, 'tenant-a');
  assert.equal(logPayload?.userId, 'user-a');
  const loggedSources = logPayload?.matchedChunks as Array<
    Record<string, unknown>
  >;
  assert.equal(loggedSources[0].citationId, 'c1');
  assert.equal(
    'objectKey' in
      (loggedSources[0].metadata as Record<string, unknown>),
    false,
  );
});

test('knowledge file detail rejects records outside the active tenant', async () => {
  const service = serviceWith({
    knowledgeFile: {
      findUnique: async () => ({
        id: 'knowledge-file-b',
        appId: 'app-a',
        tenantId: 'tenant-b',
      }),
    },
  });
  await assert.rejects(
    () => service.knowledgeFileDetail('knowledge-file-b', tenantContext),
    ForbiddenException,
  );
});

test('knowledge usage summary calculates hit rate and cold files', async () => {
  const prisma = {
    ragQueryLog: {
      count: async () => 2,
      findMany: async () => [
        {
          id: 'log-hit',
          appId: 'app-a',
          tenantId: 'tenant-a',
          knowledgeBaseId: 'kb-a',
          query: 'hello',
          matchedChunks: [
            {
              knowledgeBaseId: 'kb-a',
              knowledgeFileId: 'knowledge-file-a',
            },
          ],
          latencyMs: 20,
          createdAt: new Date(),
        },
        {
          id: 'log-miss',
          appId: 'app-a',
          tenantId: 'tenant-a',
          knowledgeBaseId: 'kb-a',
          query: 'missing',
          matchedChunks: [],
          latencyMs: 40,
          createdAt: new Date(),
        },
      ],
    },
    knowledgeBase: {
      findMany: async () => [{ id: 'kb-a', name: 'Tenant knowledge' }],
    },
    knowledgeFile: {
      findMany: async (args: { where: Record<string, unknown> }) =>
        args.where.id
          ? [{ id: 'knowledge-file-a', fileId: 'file-a' }]
          : [
              { id: 'knowledge-file-a', fileId: 'file-a' },
              { id: 'knowledge-file-cold', fileId: 'file-cold' },
            ],
    },
    fileAsset: {
      findMany: async () => [
        { id: 'file-a', fileName: 'guide.md' },
        { id: 'file-cold', fileName: 'cold.md' },
      ],
    },
  };
  const service = serviceWith(prisma);
  const summary = await service.usageSummary({}, tenantContext);

  assert.equal(summary.total, 2);
  assert.equal(summary.hits, 1);
  assert.equal(summary.misses, 1);
  assert.equal(summary.hitRate, 50);
  assert.equal(summary.p95LatencyMs, 40);
  assert.equal(summary.topKnowledgeBases[0].name, 'Tenant knowledge');
  assert.equal(summary.topFiles[0].fileName, 'guide.md');
  assert.deepEqual(summary.coldFiles, [
    {
      knowledgeFileId: 'knowledge-file-cold',
      fileId: 'file-cold',
      fileName: 'cold.md',
    },
  ]);
});

test('open RAG and knowledge-base queries enforce the Knowledge module', async () => {
  const rawApiKey = 'sk_rag_endpoint_test_key_123456';
  const request = {
    headers: { 'x-api-key': rawApiKey },
    method: 'POST',
  } as AuthenticatedRequest;
  const moduleCalls: unknown[] = [];
  const prisma = {
    apiKey: {
      findMany: async () => [
        {
          id: 'key-rag',
          appId: 'app-a',
          tenantId: 'tenant-a',
          name: 'RAG key',
          keyHash: bcrypt.hashSync(rawApiKey, 4),
          keyPrefix: rawApiKey.slice(0, 10),
          scopes: ['rag:query', 'knowledge:query'],
          expiresAt: null,
          lastUsedAt: null,
          status: 'active',
          createdBy: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
      update: async () => undefined,
    },
    app: {
      findFirst: async () => ({ id: 'app-a' }),
    },
    tenant: {
      findFirst: async () => ({ id: 'tenant-a' }),
    },
  };
  const moduleRegistry = {
    assertModuleEnabled: async (
      moduleId: string,
      scope: Record<string, unknown>,
    ) => {
      moduleCalls.push({ moduleId, scope });
    },
  };
  const service = serviceWith(prisma, moduleRegistry);
  const controller = new KnowledgeController(service);

  await assert.rejects(
    () => controller.ragQuery({ query: ' ' }, request),
    BadRequestException,
  );
  await assert.rejects(
    () => controller.queryBase('kb-a', { query: ' ' }, request),
    BadRequestException,
  );
  assert.deepEqual(moduleCalls, [
    {
      moduleId: 'knowledge',
      scope: { appId: 'app-a', tenantId: 'tenant-a' },
    },
    {
      moduleId: 'knowledge',
      scope: { appId: 'app-a', tenantId: 'tenant-a' },
    },
  ]);
});
