import assert from 'node:assert/strict';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import test from 'node:test';
import { AiOperationsService } from './ai-operations.service';
import { WORKFLOW_RUN_QUEUE } from './workflow-run.constants';

const tenantContext = {
  appId: 'app-a',
  tenantId: 'tenant-a',
  userId: 'operator-a',
  isPlatform: false,
  isSuperAdmin: false,
  roleIds: ['role-a'],
};

const call = {
  id: 'call-a',
  appId: 'app-a',
  tenantId: 'tenant-a',
  userId: 'user-a',
  sourceType: 'workflow_test_run',
  sourceId: 'run-a',
  providerKey: 'mock',
  modelKey: 'chat',
  routeKey: 'chat',
  promptKey: 'support',
  requestTokens: 10,
  responseTokens: 0,
  totalTokens: 10,
  costAmount: 0.01,
  latencyMs: 20,
  status: 'failed',
  errorMessage: 'provider failed',
  createdAt: new Date('2026-12-14T00:00:00.000Z'),
};

function operationHarness() {
  const operations = new Map<string, Record<string, any>>();
  const audits: Record<string, any>[] = [];
  const ledgerRows: Record<string, any>[] = [];
  let sequence = 0;
  const tx = {
    aiCallOperation: {
      findUnique: async (args: { where: { id: string } }) =>
        structuredClone(
          [...operations.values()].find(
            (operation) => operation.id === args.where.id,
          ) ?? null,
        ),
      updateMany: async (args: {
        where: { id: string; status?: { in?: string[] } };
        data: Record<string, any>;
      }) => {
        const current = [...operations.values()].find(
          (operation) => operation.id === args.where.id,
        );
        const statuses = args.where.status?.in;
        if (!current || (statuses && !statuses.includes(current.status))) {
          return { count: 0 };
        }
        Object.assign(current, args.data);
        return { count: 1 };
      },
      update: async (args: { where: { id: string }; data: Record<string, any> }) => {
        const current = [...operations.values()].find(
          (operation) => operation.id === args.where.id,
        );
        assert.ok(current);
        Object.assign(current, args.data);
        current.updatedAt = new Date();
        return structuredClone(current);
      },
    },
    auditLog: {
      create: async (args: { data: Record<string, any> }) => {
        audits.push(args.data);
        return { id: `audit-${audits.length}`, ...args.data };
      },
    },
    usageLedger: {
      create: async (args: { data: Record<string, any> }) => {
        const row = { id: `ledger-${++sequence}`, ...args.data };
        ledgerRows.push(row);
        return row;
      },
    },
  };
  const prisma = {
    aiCallLog: {
      findUnique: async () => structuredClone(call),
    },
    aiCallOperation: {
      findUnique: async (args: { where: { aiCallLogId_idempotencyKey: { idempotencyKey: string } } }) =>
        structuredClone(
          operations.get(args.where.aiCallLogId_idempotencyKey.idempotencyKey) ??
            null,
        ),
      create: async (args: { data: Record<string, any> }) => {
        const duplicate = [...operations.values()].some(
          (operation) =>
            operation.aiCallLogId === args.data.aiCallLogId &&
            operation.idempotencyKey === args.data.idempotencyKey,
        );
        if (duplicate) {
          const error = new Error('Unique constraint failed') as Error & {
            code: string;
          };
          error.code = 'P2002';
          throw error;
        }
        const row = {
          id: `operation-${++sequence}`,
          status: 'pending',
          createdAt: new Date(),
          updatedAt: new Date(),
          completedAt: null,
          errorMessage: null,
          workflowRunId: null,
          walletTransactionId: null,
          usageLedgerId: null,
          ...args.data,
        };
        operations.set(row.idempotencyKey, row);
        return structuredClone(row);
      },
      update: tx.aiCallOperation.update,
    },
    $transaction: async (
      callback: (client: typeof tx) => Promise<unknown>,
    ) => callback(tx),
  };
  return { prisma, tx, operations, audits, ledgerRows };
}

test('AI call retry replays a retained workflow request and records an audited operation', async () => {
  const harness = operationHarness();
  const retryCalls: unknown[] = [];
  const service = new AiOperationsService(
    harness.prisma as never,
    {
      retryFailedRun: async (...args: unknown[]) => {
        retryCalls.push(args);
        return { id: 'run-retry', runId: 'run-retry', status: 'queued' };
      },
    } as never,
    {} as never,
    {} as never,
  );

  const result = await service.retry(
    call.id,
    { idempotencyKey: 'retry-call-a-001', note: 'retry after provider recovery' },
    tenantContext,
  );

  assert.equal(result.status, 'succeeded');
  assert.equal(result.workflowRunId, 'run-retry');
  assert.equal(result.reviewStatus, 'investigating');
  assert.equal(retryCalls.length, 1);
  assert.deepEqual(retryCalls[0], [
    'run-a',
    tenantContext,
    `ai-call-retry:${result.id}`,
  ]);
  assert.equal(harness.audits[0]?.action, 'AI_CALL_RETRY');

  const replay = await service.retry(
    call.id,
    { idempotencyKey: 'retry-call-a-001', note: 'retry after provider recovery' },
    tenantContext,
  );
  assert.equal(replay.id, result.id);
  assert.equal(retryCalls.length, 1);
});

test('AI call refund credits points once and writes a usage reversal ledger', async () => {
  const harness = operationHarness();
  const credits: Record<string, any>[] = [];
  const service = new AiOperationsService(
    harness.prisma as never,
    {} as never,
    {
      creditPoints: async (input: Record<string, any>) => {
        credits.push(input);
        return {
          transaction: { id: 'wallet-transaction-a' },
          wallet: { balance: 105 },
          idempotent: credits.length > 1,
        };
      },
    } as never,
    {} as never,
  );

  const result = await service.refund(
    call.id,
    {
      idempotencyKey: 'refund-call-a-001',
      points: 5,
      note: 'provider returned an incomplete result',
    },
    tenantContext,
  );

  assert.equal(result.status, 'succeeded');
  assert.equal(result.reviewStatus, 'resolved');
  assert.equal(result.walletTransactionId, 'wallet-transaction-a');
  assert.match(String(result.usageLedgerId), /^ledger-\d+$/);
  assert.equal(credits.length, 1);
  assert.equal(credits[0]?.points, 5);
  assert.equal(credits[0]?.type, 'refund');
  assert.equal(harness.ledgerRows[0]?.chargeAmount, -5);
  assert.equal(harness.ledgerRows[0]?.sourceType, 'ai_call_refund');
  assert.equal(harness.audits[0]?.action, 'AI_CALL_REFUND');

  await service.refund(
    call.id,
    {
      idempotencyKey: 'refund-call-a-001',
      points: 5,
      note: 'provider returned an incomplete result',
    },
    tenantContext,
  );
  assert.equal(credits.length, 1);
});

test('idempotency keys cannot be reused for a different AI call operation', async () => {
  const harness = operationHarness();
  const service = new AiOperationsService(
    harness.prisma as never,
    {} as never,
    {} as never,
    {} as never,
  );

  await service.writeOff(
    call.id,
    {
      idempotencyKey: 'reconcile-call-a-001',
      note: 'known provider outage',
    },
    tenantContext,
  );

  await assert.rejects(
    () =>
      service.note(
        call.id,
        {
          idempotencyKey: 'reconcile-call-a-001',
          note: 'different operation',
        },
        tenantContext,
      ),
    ConflictException,
  );
});

test('concurrent operations with the same idempotency key complete once', async () => {
  const harness = operationHarness();
  const service = new AiOperationsService(
    harness.prisma as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const request = {
    idempotencyKey: 'reconcile-call-a-concurrent',
    note: 'known provider outage',
  };

  const [first, second] = await Promise.all([
    service.writeOff(call.id, request, tenantContext),
    service.writeOff(call.id, request, tenantContext),
  ]);

  assert.equal(first.id, second.id);
  assert.equal(harness.audits.length, 1);
});

test('workflow queue health combines BullMQ counts, stale runs, and worker heartbeats', async () => {
  const now = Date.now();
  const prisma = {
    aiWorkerHeartbeat: {
      findMany: async () => [
        {
          workerId: 'worker-a',
          hostname: 'api-a',
          pid: 42,
          version: 'test',
          startedAt: new Date(now - 60_000),
          heartbeatAt: new Date(now - 10_000),
        },
      ],
    },
    workflowTestRun: {
      count: async () => 1,
      findFirst: async () => ({
        queuedAt: new Date(now - 90_000),
        createdAt: new Date(now - 100_000),
      }),
    },
  };
  const queue = {
    getJobCounts: async () => ({
      waiting: 120,
      active: 1,
      delayed: 2,
      failed: 5,
      paused: 0,
    }),
    getJobs: async () => [{ timestamp: now - 120_000 }],
    getWorkers: async () => [{ name: WORKFLOW_RUN_QUEUE, addr: 'api-a:123' }],
  };
  const service = new AiOperationsService(
    prisma as never,
    {} as never,
    {} as never,
    queue as never,
  );

  await assert.rejects(
    () =>
      service.queueHealth({
        ...tenantContext,
        isPlatform: true,
        isSuperAdmin: false,
      }),
    ForbiddenException,
  );

  const health = await service.queueHealth({
    ...tenantContext,
    isPlatform: true,
    isSuperAdmin: true,
  });
  assert.equal(health.status, 'critical');
  assert.equal(health.queue.waiting, 120);
  assert.equal(health.runs.stale, 1);
  assert.equal(health.workers.liveCount, 1);
  assert.ok((health.queue.oldestWaitingAgeMs ?? 0) >= 120_000);
});
