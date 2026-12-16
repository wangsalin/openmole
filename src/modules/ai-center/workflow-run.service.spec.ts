import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { UsageService } from '../usage/usage.service';
import {
  normalizeWorkflowGraph,
  validateWorkflowGraph,
  WorkflowGraph,
  WorkflowValidationResult,
} from './workflow-graph';
import { WorkflowRunService } from './workflow-run.service';
import { WorkflowRuntimeService } from './workflow-runtime.service';
import { WorkflowService } from './workflow.service';

const context = {
  appId: 'app-1',
  tenantId: 'tenant-1',
  userId: 'user-1',
  isPlatform: false,
  isAppScope: false,
  roleIds: ['role-1'],
};

const appScopeContext = {
  ...context,
  tenantId: null,
  isAppScope: true,
};

const workflow = {
  id: 'workflow-1',
  appId: 'app-1',
  tenantId: null,
  workflowKey: 'support-flow',
  name: 'Support Flow',
  description: null,
  status: 'active',
  draftVersion: 1,
  publishedVersion: 1,
  createdBy: 'user-1',
  updatedBy: 'user-1',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

const graph: WorkflowGraph = {
  nodes: [
    {
      id: 'input',
      type: 'input',
      title: 'Input',
      position: { x: 0, y: 0 },
      config: {},
    },
    {
      id: 'output',
      type: 'output',
      title: 'Output',
      position: { x: 260, y: 0 },
      config: { outputKey: 'answer' },
    },
  ],
  edges: [{ id: 'edge-1', source: 'input', target: 'output' }],
};

const version = {
  id: 'version-1',
  workflowId: workflow.id,
  version: 1,
  status: 'published',
  graph: graph as never,
  validation: null,
  changeSummary: null,
  createdBy: 'user-1',
  publishedBy: 'user-1',
  publishedAt: new Date(),
  createdAt: new Date(),
  updatedAt: new Date(),
};

function validValidation(): WorkflowValidationResult {
  return validateWorkflowGraph(graph);
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function matchesValue(actual: unknown, expected: unknown): boolean {
  if (
    expected &&
    typeof expected === 'object' &&
    !Array.isArray(expected) &&
    !(expected instanceof Date)
  ) {
    const condition = expected as Record<string, unknown>;
    if (Array.isArray(condition.in)) {
      if (!condition.in.includes(actual)) return false;
    }
    if (condition.lte instanceof Date) {
      if (!(actual instanceof Date) || actual > condition.lte) return false;
    }
    if (condition.lt instanceof Date) {
      if (!(actual instanceof Date) || actual >= condition.lt) return false;
    }
    if (condition.gt instanceof Date) {
      if (!(actual instanceof Date) || actual <= condition.gt) return false;
    }
    return true;
  }
  if (expected instanceof Date) {
    return actual instanceof Date && actual.getTime() === expected.getTime();
  }
  return actual === expected;
}

function matchesWhere(
  recordValue: Record<string, any>,
  where: Record<string, any>,
): boolean {
  if (Array.isArray(where.OR)) {
    const matched = where.OR.some((branch: Record<string, any>) =>
      matchesWhere(recordValue, branch),
    );
    if (!matched) return false;
  }
  return Object.entries(where).every(([key, expected]) => {
    if (key === 'OR') return true;
    return matchesValue(recordValue[key], expected);
  });
}

function applyData(
  target: Record<string, any>,
  data: Record<string, any>,
) {
  for (const [key, value] of Object.entries(data)) {
    if (value !== undefined) target[key] = value;
  }
  target.updatedAt = new Date();
}

function createHarness(options?: {
  validation?: WorkflowValidationResult;
  workflowOverride?: Record<string, unknown>;
}) {
  const runs = new Map<string, Record<string, any>>();
  const usageOperations = new Map<string, Record<string, any>>();
  const addedJobs: Array<Record<string, any>> = [];
  const removedJobs: string[] = [];
  const jobs = new Map<string, Record<string, any>>();
  const failOperationCalls: Array<Record<string, unknown>> = [];
  const runtimeCalls: Array<Record<string, unknown>> = [];
  let runSequence = 0;
  let jobSequence = 0;
  let preparedValidation =
    options?.validation ?? validValidation();
  const currentWorkflow = {
    ...workflow,
    ...(options?.workflowOverride ?? {}),
  };
  let runtimeHandler = async (input: Record<string, unknown>) => ({
    runId: input.runId,
    ok: true,
    mode: 'live',
    status: 'succeeded',
    nodeResults: [],
    finalOutput: null,
  });

  const prisma = {
    workflow: {
      findUnique: async () => currentWorkflow,
      findFirst: async () => currentWorkflow,
    },
    workflowVersion: {
      findFirst: async () => version,
      findUnique: async () => version,
    },
    workflowTestRun: {
      create: async (args: { data: Record<string, any> }) => {
        const now = new Date();
        const run = {
          id: `run-${++runSequence}`,
          progress: 0,
          request: null,
          output: null,
          latencyMs: null,
          errorCode: null,
          errorMessage: null,
          cancelRequestedAt: null,
          queuedAt: null,
          startedAt: null,
          completedAt: null,
          deadlineAt: null,
          heartbeatAt: null,
          jobId: null,
          operationId: null,
          createdBy: null,
          createdAt: now,
          updatedAt: now,
          ...args.data,
        };
        runs.set(run.id, run);
        return clone(run);
      },
      findUnique: async (args: { where: Record<string, any> }) => {
        if (args.where.id) {
          const run = runs.get(args.where.id);
          return run ? clone(run) : null;
        }
        const compound = args.where.appId_tenantId_idempotencyKey;
        if (!compound) return null;
        for (const run of runs.values()) {
          if (
            run.appId === compound.appId &&
            run.tenantId === compound.tenantId &&
            run.idempotencyKey === compound.idempotencyKey
          ) {
            return clone(run);
          }
        }
        return null;
      },
      findFirst: async (args: { where: Record<string, any> }) => {
        for (const run of runs.values()) {
          if (matchesWhere(run, args.where)) return clone(run);
        }
        return null;
      },
      findMany: async (args: {
        where?: Record<string, any>;
        skip?: number;
        take?: number;
      }) => {
        const filtered = [...runs.values()]
          .filter((run) => matchesWhere(run, args.where ?? {}))
          .sort(
            (left, right) =>
              right.createdAt.getTime() - left.createdAt.getTime(),
          );
        const skip = args.skip ?? 0;
        return filtered
          .slice(skip, args.take ? skip + args.take : undefined)
          .map(clone);
      },
      count: async (args: { where?: Record<string, any> }) =>
        [...runs.values()].filter((run) =>
          matchesWhere(run, args.where ?? {}),
        ).length,
      update: async (args: {
        where: { id: string };
        data: Record<string, any>;
      }) => {
        const run = runs.get(args.where.id);
        if (!run) throw new Error('Run not found');
        applyData(run, args.data);
        return clone(run);
      },
      updateMany: async (args: {
        where: Record<string, any>;
        data: Record<string, any>;
      }) => {
        let count = 0;
        for (const run of runs.values()) {
          if (matchesWhere(run, args.where)) {
            applyData(run, args.data);
            count += 1;
          }
        }
        return { count };
      },
    },
    usageOperation: {
      findUnique: async (args: { where: Record<string, any> }) => {
        if (args.where.id) {
          const operation = usageOperations.get(args.where.id);
          return operation ? clone(operation) : null;
        }
        const compound = args.where.appId_tenantId_idempotencyKey;
        for (const operation of usageOperations.values()) {
          if (
            operation.appId === compound.appId &&
            operation.tenantId === compound.tenantId &&
            operation.idempotencyKey === compound.idempotencyKey
          ) {
            return clone(operation);
          }
        }
        return null;
      },
    },
    auditLog: {
      create: async () => ({ id: 'audit-1' }),
    },
  };

  const queue = {
    add: async (
      name: string,
      data: Record<string, unknown>,
      jobOptions?: Record<string, any>,
    ) => {
      const id =
        jobOptions?.jobId ?? `job-${++jobSequence}`;
      const job = {
        id,
        name,
        data,
        options: jobOptions,
        removed: false,
        remove: async () => {
          job.removed = true;
          removedJobs.push(id);
          jobs.delete(id);
        },
      };
      jobs.set(id, job);
      addedJobs.push(job);
      return job;
    },
    getJob: async (id: string) => jobs.get(id) ?? null,
  };

  const usage = {
    failOperation: async (
      operationId: string,
      errorCode: string,
      response?: unknown,
    ) => {
      failOperationCalls.push({
        operationId,
        errorCode,
        response,
      });
      const operation = usageOperations.get(operationId);
      if (operation && operation.status === 'pending') {
        operation.status = 'failed';
        operation.errorCode = errorCode;
      }
      return { operation, idempotent: false };
    },
  };

  const workflows = {
    prepareLiveRun: async (
      _workflowId: string,
      body: { input?: Record<string, unknown>; tenantId?: string },
    ) => ({
      workflow: currentWorkflow,
      version,
      graph: normalizeWorkflowGraph(graph),
      validation: preparedValidation,
      tenantId: body.tenantId ?? 'tenant-1',
    }),
  };
  const runtime = {
    execute: async (input: Record<string, unknown>) => {
      runtimeCalls.push(input);
      return runtimeHandler(input);
    },
  };

  const service = new WorkflowRunService(
    prisma as unknown as PrismaService,
    workflows as unknown as WorkflowService,
    runtime as unknown as WorkflowRuntimeService,
    usage as unknown as UsageService,
    queue as never,
  );

  return {
    service,
    runs,
    usageOperations,
    addedJobs,
    removedJobs,
    failOperationCalls,
    runtimeCalls,
    setValidation(value: WorkflowValidationResult) {
      preparedValidation = value;
    },
    setRuntimeHandler(
      handler: (input: Record<string, unknown>) => Promise<unknown>,
    ) {
      runtimeHandler = handler as typeof runtimeHandler;
    },
  };
}

test('submitting a live workflow run persists a queued job idempotently', async () => {
  const harness = createHarness();
  const first = await harness.service.submit(
    workflow.id,
    { input: { query: 'hello' }, tenantId: 'tenant-1' },
    appScopeContext,
    'workflow-run-key-1',
  );

  assert.equal(first.status, 'queued');
  assert.equal(first.appId, workflow.appId);
  assert.equal(first.tenantId, 'tenant-1');
  assert.equal(first.progress, 0);
  assert.equal(harness.addedJobs.length, 1);
  assert.equal(
    harness.addedJobs[0].options.jobId,
    `workflow-run-${first.id}`,
  );
  assert.equal(harness.addedJobs[0].options.attempts, 1);

  const second = await harness.service.submit(
    workflow.id,
    { input: { query: 'hello' }, tenantId: 'tenant-1' },
    appScopeContext,
    'workflow-run-key-1',
  );
  assert.equal(second.id, first.id);
  assert.equal(harness.addedJobs.length, 1);
  assert.equal(harness.runs.size, 1);
});

test('reusing an idempotency key with a different payload returns 409', async () => {
  const harness = createHarness();
  await harness.service.submit(
    workflow.id,
    { input: { query: 'first' }, tenantId: 'tenant-1' },
    appScopeContext,
    'workflow-run-key-2',
  );
  await assert.rejects(
    () =>
      harness.service.submit(
        workflow.id,
        { input: { query: 'second' }, tenantId: 'tenant-1' },
        appScopeContext,
        'workflow-run-key-2',
      ),
    ConflictException,
  );
  assert.equal(harness.addedJobs.length, 1);
});

test('blocking validation persists a blocked run without enqueueing', async () => {
  const harness = createHarness();
  harness.setValidation({
    ...validValidation(),
    valid: false,
    errors: [
      {
        code: 'OUTPUT_MISSING',
        severity: 'error',
        message: 'Output is required',
      },
    ],
  });
  const run = await harness.service.submit(
    workflow.id,
    { input: {}, tenantId: 'tenant-1' },
    appScopeContext,
    'workflow-run-key-3',
  );
  assert.equal(run.status, 'blocked');
  assert.equal(run.errorCode, 'WORKFLOW_VALIDATION_FAILED');
  assert.equal(harness.addedJobs.length, 0);
});

test('worker claims a queued run and delegates to runtime with a stable usage key', async () => {
  const harness = createHarness();
  const submitted = await harness.service.submit(
    workflow.id,
    { input: { query: 'worker' }, tenantId: 'tenant-1' },
    appScopeContext,
    'workflow-run-key-4',
  );
  let statusInsideRuntime = '';
  harness.setRuntimeHandler(async (input) => {
    statusInsideRuntime = harness.runs.get(String(input.runId))!.status;
    return {
      runId: input.runId,
      ok: true,
      status: 'succeeded',
    };
  });

  await harness.service.processQueuedRun(submitted.id);
  assert.equal(statusInsideRuntime, 'running');
  assert.equal(harness.runtimeCalls.length, 1);
  assert.equal(
    harness.runtimeCalls[0].idempotencyKey,
    `workflow-run:${submitted.id}`,
  );
  assert.equal(harness.runtimeCalls[0].runId, submitted.id);
  assert.equal(harness.runtimeCalls[0].tenantId, 'tenant-1');
  assert.equal(harness.runs.size, 1);
});

test('cancelling a queued run removes its job and prevents execution', async () => {
  const harness = createHarness();
  const submitted = await harness.service.submit(
    workflow.id,
    { input: { query: 'cancel' }, tenantId: 'tenant-1' },
    appScopeContext,
    'workflow-run-key-5',
  );
  const cancelled = await harness.service.cancel(
    workflow.id,
    submitted.id,
    appScopeContext,
  );
  assert.equal(cancelled.status, 'cancelled');
  assert.ok(cancelled.completedAt);
  assert.deepEqual(harness.removedJobs, [
    `workflow-run-${submitted.id}`,
  ]);
  await harness.service.processQueuedRun(submitted.id);
  assert.equal(harness.runtimeCalls.length, 0);
});

test('cancelling a running run records a cooperative cancel request', async () => {
  const harness = createHarness();
  const submitted = await harness.service.submit(
    workflow.id,
    { input: { query: 'running' }, tenantId: 'tenant-1' },
    appScopeContext,
    'workflow-run-key-6',
  );
  const stored = harness.runs.get(submitted.id)!;
  stored.status = 'running';
  const cancelled = await harness.service.cancel(
    workflow.id,
    submitted.id,
    appScopeContext,
  );
  assert.equal(cancelled.status, 'running');
  assert.ok(cancelled.cancelRequestedAt);
});

test('workflow run list, detail and cancel reject cross-tenant access', async () => {
  const harness = createHarness();
  const submitted = await harness.service.submit(
    workflow.id,
    { input: { query: 'private' }, tenantId: 'tenant-1' },
    appScopeContext,
    'workflow-run-key-7',
  );
  const otherTenant = {
    ...context,
    tenantId: 'tenant-2',
  };
  await assert.rejects(
    () =>
      harness.service.detail(
        workflow.id,
        submitted.id,
        otherTenant,
      ),
    ForbiddenException,
  );
  await assert.rejects(
    () =>
      harness.service.cancel(
        workflow.id,
        submitted.id,
        otherTenant,
      ),
    ForbiddenException,
  );
  await assert.rejects(
    () =>
      harness.service.list(
        workflow.id,
        { page: 1, pageSize: 20 },
        {
          ...appScopeContext,
          appId: 'app-2',
        },
      ),
    ForbiddenException,
  );
});

test('stale run recovery times out the run and releases its usage reservation', async () => {
  const harness = createHarness();
  const submitted = await harness.service.submit(
    workflow.id,
    { input: { query: 'stale' }, tenantId: 'tenant-1' },
    appScopeContext,
    'workflow-run-key-8',
  );
  const stored = harness.runs.get(submitted.id)!;
  stored.status = 'running';
  stored.operationId = 'operation-stale';
  stored.heartbeatAt = new Date(Date.now() - 10 * 60 * 1000);
  stored.startedAt = new Date(Date.now() - 10 * 60 * 1000);
  harness.usageOperations.set('operation-stale', {
    id: 'operation-stale',
    appId: 'app-1',
    tenantId: 'tenant-1',
    idempotencyKey: `workflow-run:${submitted.id}`,
    status: 'pending',
  });

  const result = await harness.service.recoverStaleRuns();
  assert.equal(result.recovered, 1);
  assert.equal(harness.runs.get(submitted.id)!.status, 'timed_out');
  assert.equal(harness.failOperationCalls.length, 1);
  assert.equal(
    harness.failOperationCalls[0].operationId,
    'operation-stale',
  );
  assert.equal(
    harness.failOperationCalls[0].errorCode,
    'WORKFLOW_RUN_TIMED_OUT',
  );
});

test('pre-runtime failures mark the run failed and release a pending operation', async () => {
  const harness = createHarness();
  const submitted = await harness.service.submit(
    workflow.id,
    { input: { query: 'broken' }, tenantId: 'tenant-1' },
    appScopeContext,
    'workflow-run-key-9',
  );
  const stored = harness.runs.get(submitted.id)!;
  stored.operationId = 'operation-broken';
  harness.usageOperations.set('operation-broken', {
    id: 'operation-broken',
    appId: 'app-1',
    tenantId: 'tenant-1',
    idempotencyKey: `workflow-run:${submitted.id}`,
    status: 'pending',
  });
  harness.setRuntimeHandler(async () => {
    throw new Error('provider configuration unavailable');
  });

  const result = await harness.service.processQueuedRun(submitted.id);
  assert.equal(result.status, 'failed');
  assert.equal(harness.failOperationCalls.length, 1);
  assert.equal(harness.failOperationCalls[0].operationId, 'operation-broken');
});
