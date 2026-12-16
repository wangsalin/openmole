import assert from 'node:assert/strict';
import {
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { test } from 'node:test';
import { TenantContext } from '../../common/types/authenticated-request';
import { KnowledgeService } from './knowledge.service';

const tenantContext: TenantContext = {
  appId: 'app-a',
  tenantId: 'tenant-a',
  userId: 'user-a',
  isPlatform: false,
  isAppScope: false,
  roleIds: ['role-a'],
};

const activeBase = {
  id: 'kb-a',
  appId: 'app-a',
  tenantId: 'tenant-a',
  name: 'Tenant knowledge',
  status: 'active',
  deletedAt: null,
};

function serviceWith(
  prisma: Record<string, unknown>,
  queue: Record<string, unknown> = {},
) {
  return new KnowledgeService(
    prisma as never,
    new ConfigService({}),
    queue as never,
    {} as never,
  );
}

test('index rebuild enqueue allocates a monotonic version and carries it into the queue', async () => {
  const queued: Array<{ name: string; data: Record<string, unknown> }> = [];
  let createdTask: Record<string, unknown> | undefined;
  let createdVersion: Record<string, unknown> | undefined;
  const taskModel = {
    create: async ({ data }: { data: Record<string, unknown> }) => {
      createdTask = data;
      return { id: 'task-3', ...data };
    },
    update: async () => ({ id: 'task-3' }),
  };
  const versionModel = {
    findFirst: async ({ where }: { where: Record<string, unknown> }) => {
      if (where.status) return null;
      return { version: 2 };
    },
    create: async ({ data }: { data: Record<string, unknown> }) => {
      createdVersion = data;
      return { id: 'index-version-3', ...data };
    },
  };
  const tx = {
    $queryRaw: async () => [],
    task: taskModel,
    knowledgeIndexVersion: versionModel,
  };
  const prisma = {
    knowledgeBase: {
      findUnique: async () => activeBase,
    },
    task: taskModel,
    $transaction: async (
      callback: (client: typeof tx) => Promise<unknown>,
    ) => callback(tx),
  };
  const queue = {
    add: async (name: string, data: Record<string, unknown>) => {
      queued.push({ name, data });
      return { id: 'job-3' };
    },
  };
  const service = serviceWith(prisma, queue);

  const result = await service.enqueueRebuild('kb-a', tenantContext);

  assert.equal(result.indexVersion.version, 3);
  assert.equal(result.indexVersion.status, 'pending');
  assert.equal(result.taskId, 'task-3');
  assert.equal(createdVersion?.knowledgeBaseId, 'kb-a');
  assert.equal(createdVersion?.createdBy, 'user-a');
  assert.deepEqual(createdTask?.payload, {
    knowledgeBaseId: 'kb-a',
    indexVersion: 3,
  });
  assert.equal(queued.length, 1);
  assert.equal(queued[0].name, 'rebuild-index');
  assert.equal(queued[0].data.indexVersionId, 'index-version-3');
  assert.equal(queued[0].data.taskId, 'task-3');
});

test('index rebuild enqueue rejects an already pending or running rebuild', async () => {
  const tx = {
    $queryRaw: async () => [],
    knowledgeIndexVersion: {
      findFirst: async () => ({
        id: 'index-version-2',
        version: 2,
        status: 'running',
      }),
    },
  };
  const prisma = {
    knowledgeBase: {
      findUnique: async () => activeBase,
    },
    $transaction: async (
      callback: (client: typeof tx) => Promise<unknown>,
    ) => callback(tx),
  };
  const service = serviceWith(prisma, {
    add: async () => {
      throw new Error('must not enqueue a concurrent rebuild');
    },
  });

  await assert.rejects(
    () => service.enqueueRebuild('kb-a', tenantContext),
    (error: unknown) =>
      error instanceof ConflictException &&
      error.getResponse() !== undefined,
  );
});

test('index rebuild enqueue marks the version failed when the queue is unavailable', async () => {
  const versionFailures: Array<Record<string, unknown>> = [];
  const taskFailures: Array<Record<string, unknown>> = [];
  const tx = {
    $queryRaw: async () => [],
    task: {
      create: async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'task-3',
        ...data,
      }),
      updateMany: async ({ data }: { data: Record<string, unknown> }) => {
        taskFailures.push(data);
        return { count: 1 };
      },
    },
    knowledgeIndexVersion: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        where.status ? null : { version: 2 },
      create: async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'index-version-3',
        ...data,
      }),
      updateMany: async ({ data }: { data: Record<string, unknown> }) => {
        versionFailures.push(data);
        return { count: 1 };
      },
    },
  };
  const prisma = {
    knowledgeBase: {
      findUnique: async () => activeBase,
    },
    $transaction: async (
      callback: (client: typeof tx) => Promise<unknown>,
    ) => callback(tx),
  };
  const service = serviceWith(prisma, {
    add: async () => {
      throw new Error('redis unavailable');
    },
  });

  await assert.rejects(
    () => service.enqueueRebuild('kb-a', tenantContext),
    ServiceUnavailableException,
  );
  assert.equal(versionFailures[0].status, 'failed');
  assert.equal(taskFailures[0].status, 'failed');
});

test('index rebuild worker records running and succeeded states', async () => {
  const versionUpdates: Array<Record<string, unknown>> = [];
  const taskUpdates: Array<Record<string, unknown>> = [];
  const prisma = {
    knowledgeBase: {
      findUnique: async () => activeBase,
    },
    knowledgeIndexVersion: {
      findUnique: async () => ({
        id: 'index-version-3',
        appId: 'app-a',
        tenantId: 'tenant-a',
        knowledgeBaseId: 'kb-a',
        version: 3,
        status: 'pending',
        chunkCount: 0,
      }),
      update: async ({ data }: { data: Record<string, unknown> }) => {
        versionUpdates.push(data);
        return data;
      },
    },
    knowledgeChunk: {
      findMany: async () => [],
    },
    task: {
      updateMany: async ({ data }: { data: Record<string, unknown> }) => {
        taskUpdates.push(data);
        return { count: 1 };
      },
      update: async ({ data }: { data: Record<string, unknown> }) => {
        taskUpdates.push(data);
        return data;
      },
    },
  };
  const service = serviceWith(prisma);

  const result = await service.rebuildQueuedIndex({
    knowledgeBaseId: 'kb-a',
    taskId: 'task-3',
    indexVersionId: 'index-version-3',
  });

  assert.equal(result.chunksRebuilt, 0);
  assert.equal(result.indexVersion, 3);
  assert.equal(versionUpdates[0].status, 'running');
  assert.equal(versionUpdates.at(-1)?.status, 'succeeded');
  assert.equal(versionUpdates.at(-1)?.chunkCount, 0);
  assert.ok(
    taskUpdates.some((update) => update.status === 'succeeded'),
  );
});

test('index rebuild worker marks the version failed and redacts error secrets', async () => {
  const versionUpdates: Array<Record<string, unknown>> = [];
  const taskUpdates: Array<Record<string, unknown>> = [];
  const prisma = {
    knowledgeBase: {
      findUnique: async () => activeBase,
    },
    knowledgeIndexVersion: {
      findUnique: async () => ({
        id: 'index-version-3',
        appId: 'app-a',
        tenantId: 'tenant-a',
        knowledgeBaseId: 'kb-a',
        version: 3,
        status: 'pending',
        chunkCount: 0,
      }),
      update: async ({ data }: { data: Record<string, unknown> }) => {
        versionUpdates.push(data);
        return data;
      },
    },
    knowledgeChunk: {
      findMany: async () => {
        throw new Error(
          'postgresql://user:secret@database/openmole token=top-secret',
        );
      },
    },
    task: {
      updateMany: async ({ data }: { data: Record<string, unknown> }) => {
        taskUpdates.push(data);
        return { count: 1 };
      },
      update: async ({ data }: { data: Record<string, unknown> }) => {
        taskUpdates.push(data);
        return data;
      },
    },
  };
  const service = serviceWith(prisma);

  await assert.rejects(() =>
    service.rebuildQueuedIndex({
      knowledgeBaseId: 'kb-a',
      taskId: 'task-3',
      indexVersionId: 'index-version-3',
    }),
  );

  const failed = versionUpdates.at(-1);
  assert.equal(failed?.status, 'failed');
  assert.match(String(failed?.errorMessage), /REDACTED/);
  assert.equal(String(failed?.errorMessage).includes('secret'), false);
  assert.equal(String(failed?.errorMessage).includes('top-secret'), false);
  assert.ok(taskUpdates.some((update) => update.status === 'failed'));
});

test('index version history rejects another tenant and returns latest and last succeeded', async () => {
  const foreignPrisma = {
    knowledgeBase: {
      findUnique: async () => ({
        ...activeBase,
        tenantId: 'tenant-b',
      }),
    },
  };
  await assert.rejects(
    () =>
      serviceWith(foreignPrisma).indexVersions(
        'kb-a',
        {},
        tenantContext,
      ),
    ForbiddenException,
  );

  const latest = {
    id: 'index-version-3',
    appId: 'app-a',
    tenantId: 'tenant-a',
    knowledgeBaseId: 'kb-a',
    version: 3,
    status: 'failed',
  };
  const succeeded = {
    ...latest,
    id: 'index-version-2',
    version: 2,
    status: 'succeeded',
  };
  const prisma = {
    knowledgeBase: {
      findUnique: async () => activeBase,
    },
    knowledgeIndexVersion: {
      findMany: async () => [latest, succeeded],
      count: async () => 2,
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        where.status === 'succeeded' ? succeeded : latest,
    },
  };
  const history = await serviceWith(prisma).indexVersions(
    'kb-a',
    { page: 1, pageSize: 10 },
    tenantContext,
  );

  assert.equal(history.items.length, 2);
  assert.equal(history.total, 2);
  assert.equal(history.latest?.version, 3);
  assert.equal(history.lastSucceeded?.version, 2);
});
