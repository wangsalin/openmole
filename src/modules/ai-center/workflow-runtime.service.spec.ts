import assert from 'node:assert/strict';
import test from 'node:test';
import { ForbiddenException } from '@nestjs/common';
import { WorkflowVersion } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AiProviderAdapter, AiProviderRequestError } from './ai-provider.adapter';
import { WorkflowGraph, WorkflowValidationResult } from './workflow-graph';
import { WorkflowRuntimeService } from './workflow-runtime.service';

const context = {
  appId: 'app-1',
  tenantId: 'tenant-1',
  userId: 'user-1',
  isPlatform: false,
  isAppScope: false,
  roleIds: ['role-1'],
};

const workflow = {
  id: 'workflow-1',
  appId: 'app-1',
  tenantId: 'tenant-1',
  workflowKey: 'live-flow',
  name: 'Live Flow',
  description: null,
  status: 'active',
  draftVersion: 1,
  publishedVersion: 1,
  createdBy: 'user-1',
  updatedBy: 'user-1',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

const tenant = {
  id: 'tenant-1',
  appId: 'app-1',
  name: 'Tenant',
  status: 'active',
  deletedAt: null,
};

const provider = {
  id: 'provider-1',
  providerKey: 'provider-one',
  name: 'Provider One',
  baseUrl: 'https://provider.example/v1',
  secretRef: 'AI_PROVIDER_ONE_API_KEY',
  status: 'active',
  config: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const model = {
  id: 'model-1',
  providerId: 'provider-1',
  modelKey: 'model-one',
  name: 'Model One',
  modality: 'text',
  inputTokenPrice: 2,
  outputTokenPrice: 4,
  status: 'active',
  config: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

function validation(order: string[]): WorkflowValidationResult {
  return {
    valid: true,
    errors: [],
    warnings: [],
    summary: {
      nodeCount: order.length,
      edgeCount: Math.max(0, order.length - 1),
      enabledNodeCount: order.length,
      inputCount: 1,
      outputCount: 1,
      reachableNodeCount: order.length,
      unreachableNodeIds: [],
      cycleNodeIds: [],
    },
    topologicalOrder: order,
  };
}

function version(graph: WorkflowGraph, versionNumber = 1): WorkflowVersion {
  return {
    id: 'version-1',
    workflowId: workflow.id,
    version: versionNumber,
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
}

function fullGraph(): WorkflowGraph {
  return {
    nodes: [
      {
        id: 'input',
        type: 'input',
        title: 'Input',
        position: { x: 0, y: 0 },
        config: {},
      },
      {
        id: 'rag',
        type: 'rag',
        title: 'Retrieve',
        position: { x: 200, y: 0 },
        config: {
          queryKey: 'query',
          knowledgeBaseId: 'kb-1',
          topK: 3,
        },
      },
      {
        id: 'prompt',
        type: 'prompt',
        title: 'Prompt',
        position: { x: 400, y: 0 },
        config: { promptKey: 'support-answer' },
      },
      {
        id: 'llm',
        type: 'llm',
        title: 'Generate',
        position: { x: 600, y: 0 },
        config: { routeKey: 'chat' },
      },
      {
        id: 'output',
        type: 'output',
        title: 'Output',
        position: { x: 800, y: 0 },
        config: { outputKey: 'answer' },
      },
    ],
    edges: [
      { id: 'e1', source: 'input', target: 'rag' },
      { id: 'e2', source: 'rag', target: 'prompt' },
      { id: 'e3', source: 'prompt', target: 'llm' },
      { id: 'e4', source: 'llm', target: 'output' },
    ],
  };
}

function createHarness(options?: {
  adapter?: {
    callOpenAiCompatible: (...args: unknown[]) => Promise<unknown>;
  };
  replay?: boolean;
  entitlementAllowed?: boolean;
  graph?: WorkflowGraph;
  fallbackModelId?: string;
  existingRun?: {
    id?: string;
    status?: string;
    cancelAfterStopChecks?: number;
    cancelled?: boolean;
  };
}) {
  const graph = options?.graph ?? fullGraph();
  const runUpdates: Array<Record<string, unknown>> = [];
  const providerCalls: Array<Record<string, unknown>> = [];
  let createRunCalls = 0;
  let stopChecks = 0;
  let runState: Record<string, any> | null = options?.existingRun
    ? {
        id: options.existingRun.id ?? 'run-async-1',
        workflowId: workflow.id,
        workflowVersionId: 'version-1',
        appId: workflow.appId,
        tenantId: tenant.id,
        status: options.existingRun.status ?? 'running',
        cancelRequestedAt: options.existingRun.cancelled
          ? new Date()
          : null,
        operationId: null,
        output: null,
      }
    : null;
  const statusMatches = (expected: unknown) => {
    if (!runState || !expected) return true;
    if (typeof expected === 'string') return runState.status === expected;
    if (
      expected &&
      typeof expected === 'object' &&
      Array.isArray((expected as { in?: unknown[] }).in)
    ) {
      return (expected as { in: unknown[] }).in.includes(runState.status);
    }
    return true;
  };
  const runFindUnique = async (args: {
    where: { id: string };
    select?: { cancelRequestedAt?: boolean };
  }) => {
    if (!runState || args.where.id !== runState.id) return null;
    if (args.select?.cancelRequestedAt) {
      stopChecks += 1;
      const cancelAfter =
        options?.existingRun?.cancelAfterStopChecks;
      if (
        cancelAfter !== undefined &&
        stopChecks > cancelAfter
      ) {
        runState.cancelRequestedAt = new Date();
      }
    }
    return { ...runState };
  };
  const runCreate = async (args: { data: Record<string, any> }) => {
    createRunCalls += 1;
    runState = {
      id: 'run-1',
      status: 'running',
      cancelRequestedAt: null,
      operationId: null,
      output: null,
      ...args.data,
    };
    return { ...runState };
  };
  const runUpdate = async (args: {
    where: { id: string };
    data: Record<string, any>;
  }) => {
    if (runState && args.where.id === runState.id) {
      Object.assign(runState, args.data);
    }
    runUpdates.push(args.data);
    return { ...(runState ?? { id: args.where.id }) };
  };
  const runUpdateMany = async (args: {
    where: Record<string, any>;
    data: Record<string, any>;
  }) => {
    if (runState && args.where.id === runState.id) {
      const statusOk = statusMatches(args.where.status);
      const cancelOk =
        !Object.prototype.hasOwnProperty.call(
          args.where,
          'cancelRequestedAt',
        ) || runState.cancelRequestedAt === args.where.cancelRequestedAt;
      if (!statusOk || !cancelOk) return { count: 0 };
      Object.assign(runState, args.data);
      runUpdates.push(args.data);
      return { count: 1 };
    }
    if (!runState) {
      runUpdates.push(args.data);
      return { count: 1 };
    }
    return { count: 0 };
  };
  let beginCalls = 0;
  let completeCalls = 0;
  let failCalls = 0;
  let auditCalls = 0;
  let aiCallLogs = 0;
  const beginInputs: Array<Record<string, unknown>> = [];
  const completedResponses: unknown[] = [];
  const failedResponses: unknown[] = [];
  const auditLogs: Array<Record<string, unknown>> = [];
  const usageOperationUpdates: Array<Record<string, unknown>> = [];
  const ragCalls: Array<Record<string, unknown>> = [];
  const adapter = options?.adapter ?? {
    callOpenAiCompatible: async () => ({
      output: { role: 'assistant', content: 'Refunds take five days.' },
      requestTokens: 100,
      responseTokens: 20,
      totalTokens: 120,
      raw: {},
    }),
  };
  const usage = {
    beginOperation: async (input: Record<string, unknown>) => {
      beginCalls += 1;
      beginInputs.push(input);
      if (options?.replay) {
        return {
          replay: true,
          operationId: 'operation-old',
          status: 'succeeded',
          httpStatus: 201,
          response: {
            runId: 'run-old',
            ok: true,
            mode: 'live',
            status: 'succeeded',
          },
        };
      }
      return {
        replay: false,
        operation: {
          operationId: 'operation-1',
          requestHash: 'hash',
          entitlement: {
            allowed: options?.entitlementAllowed !== false,
            reason:
              options?.entitlementAllowed === false
                ? 'quota_exceeded'
                : 'within_quota',
            unitPricePoints: 2,
            remaining: 9,
          },
        },
      };
    },
    completeOperationInTransaction: async (
      _tx: unknown,
      operationId: string,
      _body: unknown,
      completeOptions: {
        response?: unknown | ((ledger: { id: string }) => unknown);
      },
    ) => {
      completeCalls += 1;
      const response =
        typeof completeOptions.response === 'function'
          ? completeOptions.response({ id: 'ledger-1' })
          : completeOptions.response;
      completedResponses.push(response);
      return {
        ledger: { id: 'ledger-1' },
        operation: { id: operationId, response },
        idempotent: false,
      };
    },
    failOperationInTransaction: async (
      _tx: unknown,
      _operationId: string,
      _errorCode: string,
      failOptions?: { response?: unknown },
    ) => {
      failCalls += 1;
      failedResponses.push(failOptions?.response);
      return { operation: { id: 'operation-1' }, idempotent: false };
    },
    failOperation: async (
      _operationId: string,
      _errorCode: string,
      response?: unknown,
    ) => {
      failCalls += 1;
      failedResponses.push(response);
      return { operation: { id: 'operation-1' }, idempotent: false };
    },
  };
  const knowledge = {
    debugRagQuery: async (
      body: Record<string, unknown>,
      tenantContext: Record<string, unknown>,
    ) => {
      ragCalls.push({ body, tenantContext });
      return {
        id: 'rag-log-1',
        scope: {
          appId: 'app-1',
          tenantId: 'tenant-1',
          knowledgeBaseId: 'kb-1',
        },
        effectiveConfig: {
          chunkSize: 1000,
          overlap: 100,
          topK: 3,
          minScore: 0,
          rerank: true,
          searchDepth: 3,
        },
        candidateCount: 2,
        hitCount: 1,
        latencyMs: 3,
        answer: 'The refund policy allows returns within 30 days.',
        sources: [
          {
            id: 'chunk-1',
            knowledgeBaseId: 'kb-1',
            chunkIndex: 0,
            score: 0.9,
            content: 'Refund policy',
          },
        ],
      };
    },
  };
  const tx = {
    aiCallLog: {
      create: async (args: { data: Record<string, unknown> }) => {
        providerCalls.push(args.data);
        aiCallLogs += 1;
        return { id: `ai-log-${aiCallLogs}` };
      },
    },
    workflowTestRun: {
      create: runCreate,
      findUnique: runFindUnique,
      update: runUpdate,
      updateMany: runUpdateMany,
    },
    usageOperation: {
      update: async (args: Record<string, unknown>) => {
        usageOperationUpdates.push(args);
        return { id: 'operation-1' };
      },
    },
    auditLog: {
      create: async (args: { data: Record<string, unknown> }) => {
        auditCalls += 1;
        auditLogs.push(args.data);
        return { id: 'audit-1' };
      },
    },
  };
  const prisma = {
    app: {
      findFirst: async () => ({ id: 'app-1' }),
    },
    tenant: {
      findFirst: async () => tenant,
    },
    workflowTestRun: {
      create: runCreate,
      findUnique: runFindUnique,
      update: runUpdate,
      updateMany: runUpdateMany,
    },
    prompt: {
      findMany: async () => [
        {
          id: 'prompt-1',
          appId: 'app-1',
          tenantId: 'tenant-1',
          promptKey: 'support-answer',
          currentVersion: 2,
          status: 'active',
        },
      ],
    },
    promptVersion: {
      findFirst: async () => ({
        id: 'prompt-version-2',
        promptId: 'prompt-1',
        version: 2,
        content:
          'Answer only from the policy. User question: {{query}}. Context: {{upstream.0.output.text}}',
        status: 'published',
      }),
    },
    aiModelRoute: {
      findMany: async () => [
        {
          id: 'route-1',
          appId: 'app-1',
          tenantId: 'tenant-1',
          routeKey: 'chat',
          primaryModelId: 'model-1',
          fallbackModelId: options?.fallbackModelId ?? null,
          status: 'active',
          config: null,
        },
      ],
    },
    aiModel: {
      findUnique: async (args: { where: { id: string } }) =>
        args.where.id === 'model-2'
          ? {
              ...model,
              id: 'model-2',
              modelKey: 'model-two',
              name: 'Model Two',
            }
          : model,
    },
    aiProvider: {
      findUnique: async () => provider,
    },
    usageOperation: {
      update: async (args: Record<string, unknown>) => {
        usageOperationUpdates.push(args);
        return { id: 'operation-1' };
      },
    },
    auditLog: {
      create: async (args: { data: Record<string, unknown> }) => {
        auditCalls += 1;
        auditLogs.push(args.data);
        return { id: 'audit-1' };
      },
    },
    $transaction: async (
      callback: (transaction: typeof tx) => Promise<unknown>,
    ) => callback(tx),
  };
  const runtime = new WorkflowRuntimeService(
    prisma as unknown as PrismaService,
    adapter as unknown as AiProviderAdapter,
    knowledge as never,
    usage as never,
  );
  return {
    runtime,
    graph,
    get beginCalls() {
      return beginCalls;
    },
    get completeCalls() {
      return completeCalls;
    },
    get failCalls() {
      return failCalls;
    },
    get auditCalls() {
      return auditCalls;
    },
    get runUpdates() {
      return runUpdates;
    },
    get providerCalls() {
      return providerCalls;
    },
    get createRunCalls() {
      return createRunCalls;
    },
    get beginInputs() {
      return beginInputs;
    },
    get completedResponses() {
      return completedResponses;
    },
    get failedResponses() {
      return failedResponses;
    },
    get auditLogs() {
      return auditLogs;
    },
    get usageOperationUpdates() {
      return usageOperationUpdates;
    },
    get ragCalls() {
      return ragCalls;
    },
  };
}

test('live workflow executes RAG, prompt, provider, output and persists each node', async () => {
  const harness = createHarness();
  const result = (await harness.runtime.execute({
    workflow,
    version: version(harness.graph),
    graph: harness.graph,
    validation: validation(harness.graph.nodes.map((node) => node.id)),
    input: { query: 'How long do refunds take?' },
    tenantContext: context,
    idempotencyKey: 'workflow-live-1',
  })) as Record<string, unknown>;

  assert.equal(result.ok, true);
  assert.equal(result.status, 'succeeded');
  assert.equal(harness.beginCalls, 1);
  assert.equal(harness.completeCalls, 1);
  assert.equal(harness.failCalls, 0);
  assert.equal(harness.providerCalls.length, 1);
  assert.ok(harness.runUpdates.length >= 5);
  assert.equal(harness.auditCalls, 1);

  const serialized = JSON.stringify(harness.runUpdates);
  assert.doesNotMatch(serialized, /Answer only from the policy/);
  assert.doesNotMatch(serialized, /renderedPrompt/);
  assert.match(serialized, /contentHash/);
  assert.deepEqual(
    (result.finalOutput as { outputKey: string }).outputKey,
    'answer',
  );
});

test('live workflow replays an idempotent result without another provider call', async () => {
  let providerCallCount = 0;
  const harness = createHarness({
    replay: true,
    adapter: {
      callOpenAiCompatible: async () => {
        providerCallCount += 1;
        return {};
      },
    },
  });
  const result = (await harness.runtime.execute({
    workflow,
    version: version(harness.graph),
    graph: harness.graph,
    validation: validation(harness.graph.nodes.map((node) => node.id)),
    input: { query: 'How long do refunds take?' },
    tenantContext: context,
    idempotencyKey: 'workflow-replay-1',
  })) as Record<string, unknown>;

  assert.equal(result.runId, 'run-old');
  assert.equal(providerCallCount, 0);
  assert.equal(harness.completeCalls, 0);
  assert.equal(harness.runUpdates.length, 0);
});

test('live workflow releases quota after retryable provider failures', async () => {
  let providerCallCount = 0;
  const harness = createHarness({
    adapter: {
      callOpenAiCompatible: async () => {
        providerCallCount += 1;
        throw new AiProviderRequestError(
          'AI_PROVIDER_UNAVAILABLE',
          true,
          503,
        );
      },
    },
  });
  const result = (await harness.runtime.execute({
    workflow,
    version: version(harness.graph),
    graph: harness.graph,
    validation: validation(harness.graph.nodes.map((node) => node.id)),
    input: { query: 'How long do refunds take?' },
    tenantContext: context,
    idempotencyKey: 'workflow-failure-1',
    maxAttempts: 2,
  })) as Record<string, unknown>;

  assert.equal(result.ok, false);
  assert.equal(result.status, 'failed');
  assert.equal(result.errorCode, 'AI_PROVIDER_UNAVAILABLE');
  assert.equal(providerCallCount, 2);
  assert.equal(harness.failCalls, 1);
  assert.equal(harness.completeCalls, 0);
  assert.equal(harness.providerCalls.length, 2);
});

test('live workflow falls back to the route fallback model', async () => {
  const attemptedModels: string[] = [];
  const harness = createHarness({
    fallbackModelId: 'model-2',
    adapter: {
      callOpenAiCompatible: async (call: unknown) => {
        const input = call as { model: { id: string } };
        attemptedModels.push(input.model.id);
        if (input.model.id === 'model-1') {
          throw new AiProviderRequestError(
            'AI_PROVIDER_AUTH_FAILED',
            false,
            401,
          );
        }
        return {
          output: {
            role: 'assistant',
            content: 'Fallback provider succeeded.',
          },
          requestTokens: 10,
          responseTokens: 5,
          totalTokens: 15,
          raw: {},
        };
      },
    },
  });
  const result = (await harness.runtime.execute({
    workflow,
    version: version(harness.graph),
    graph: harness.graph,
    validation: validation(harness.graph.nodes.map((node) => node.id)),
    input: { query: 'Use fallback' },
    tenantContext: context,
    idempotencyKey: 'workflow-fallback-1',
    maxAttempts: 3,
  })) as Record<string, unknown>;

  assert.equal(result.ok, true);
  assert.deepEqual(attemptedModels, ['model-1', 'model-2']);
  assert.equal(harness.providerCalls.length, 2);
  assert.equal(harness.completeCalls, 1);
});

test('condition branches skip inactive nodes and use the active output', async () => {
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
        id: 'condition',
        type: 'condition',
        title: 'Condition',
        position: { x: 200, y: 0 },
        config: { expression: 'truthy:query' },
      },
      {
        id: 'true-output',
        type: 'output',
        title: 'True',
        position: { x: 400, y: -100 },
        config: { outputKey: 'trueResult' },
      },
      {
        id: 'false-output',
        type: 'output',
        title: 'False',
        position: { x: 400, y: 100 },
        config: { outputKey: 'falseResult' },
      },
    ],
    edges: [
      { id: 'e1', source: 'input', target: 'condition' },
      {
        id: 'e2',
        source: 'condition',
        target: 'true-output',
        condition: 'true',
      },
      {
        id: 'e3',
        source: 'condition',
        target: 'false-output',
        condition: 'false',
      },
    ],
  };
  const harness = createHarness({ graph });
  const result = (await harness.runtime.execute({
    workflow,
    version: version(graph),
    graph,
    validation: validation(graph.nodes.map((node) => node.id)),
    input: { query: 'present' },
    tenantContext: context,
    idempotencyKey: 'workflow-condition-1',
  })) as Record<string, unknown>;

  assert.equal(result.ok, true);
  assert.deepEqual(
    (result.nodeResults as Array<{ status: string }>).map(
      (node) => node.status,
    ),
    ['succeeded', 'succeeded', 'succeeded', 'skipped'],
  );
  assert.equal(
    (result.finalOutput as { outputKey: string }).outputKey,
    'trueResult',
  );
});

test('live workflow records rejected entitlement without invoking provider', async () => {
  let providerCallCount = 0;
  const harness = createHarness({
    entitlementAllowed: false,
    adapter: {
      callOpenAiCompatible: async () => {
        providerCallCount += 1;
        return {};
      },
    },
  });
  const result = (await harness.runtime.execute({
    workflow,
    version: version(harness.graph),
    graph: harness.graph,
    validation: validation(harness.graph.nodes.map((node) => node.id)),
    input: { query: 'blocked' },
    tenantContext: context,
    idempotencyKey: 'workflow-rejected-1',
  })) as Record<string, unknown>;

  assert.equal(result.ok, false);
  assert.equal(result.status, 'rejected');
  assert.equal(result.errorCode, 'quota_exceeded');
  assert.equal(providerCallCount, 0);
  assert.equal(harness.completeCalls, 0);
});

test('live workflow rejects a target tenant outside the active context', async () => {
  const harness = createHarness();
  await assert.rejects(
    () =>
      harness.runtime.execute({
        workflow,
        version: version(harness.graph),
        graph: harness.graph,
        validation: validation(
          harness.graph.nodes.map((node) => node.id),
        ),
        input: { query: 'blocked' },
        tenantContext: {
          ...context,
          tenantId: 'tenant-other',
        },
        idempotencyKey: 'workflow-tenant-mismatch',
      }),
    ForbiddenException,
  );
  assert.equal(harness.beginCalls, 0);
});

test('async live workflow reuses the queued run record without creating another', async () => {
  const harness = createHarness({
    existingRun: { id: 'run-async-1', status: 'running' },
  });
  const result = (await harness.runtime.execute({
    workflow,
    version: version(harness.graph),
    graph: harness.graph,
    validation: validation(harness.graph.nodes.map((node) => node.id)),
    input: { query: 'Async execution' },
    tenantContext: context,
    idempotencyKey: 'workflow-run:run-async-1',
    runId: 'run-async-1',
  })) as Record<string, unknown>;

  assert.equal(result.ok, true);
  assert.equal(result.status, 'succeeded');
  assert.equal(harness.createRunCalls, 0);
  assert.equal(harness.completeCalls, 1);
  assert.equal(harness.failCalls, 0);
  assert.ok(
    harness.runUpdates.some((update) => update.status === 'succeeded'),
  );
});

test('running workflow stops at a node boundary when cancellation is requested', async () => {
  const harness = createHarness({
    existingRun: {
      id: 'run-async-cancel',
      status: 'running',
      cancelAfterStopChecks: 1,
    },
  });
  const result = (await harness.runtime.execute({
    workflow,
    version: version(harness.graph),
    graph: harness.graph,
    validation: validation(harness.graph.nodes.map((node) => node.id)),
    input: { query: 'Cancel after input' },
    tenantContext: context,
    idempotencyKey: 'workflow-run:run-async-cancel',
    runId: 'run-async-cancel',
  })) as Record<string, unknown>;

  assert.equal(result.ok, false);
  assert.equal(result.status, 'cancelled');
  assert.equal(result.errorCode, 'WORKFLOW_CANCELLED');
  assert.equal(harness.completeCalls, 0);
  assert.equal(harness.failCalls, 1);
  assert.equal(harness.createRunCalls, 0);
  assert.equal(
    (result.nodeResults as Array<{ nodeId: string }>).length,
    1,
  );
  assert.ok(
    harness.runUpdates.some((update) => update.status === 'cancelled'),
  );
});

test('cancelled async run does not reserve quota or invoke the provider', async () => {
  let providerCallCount = 0;
  const harness = createHarness({
    existingRun: {
      id: 'run-async-cancelled-before-start',
      status: 'queued',
      cancelled: true,
    },
    adapter: {
      callOpenAiCompatible: async () => {
        providerCallCount += 1;
        return {};
      },
    },
  });
  const result = (await harness.runtime.execute({
    workflow,
    version: version(harness.graph),
    graph: harness.graph,
    validation: validation(harness.graph.nodes.map((node) => node.id)),
    input: { query: 'Never execute' },
    tenantContext: context,
    idempotencyKey: 'workflow-run:run-async-cancelled-before-start',
    runId: 'run-async-cancelled-before-start',
  })) as Record<string, unknown>;

  assert.equal(result.status, 'cancelled');
  assert.equal(providerCallCount, 0);
  assert.equal(harness.beginCalls, 0);
  assert.equal(harness.completeCalls, 0);
  assert.equal(harness.failCalls, 0);
});

test('live node test charges quota, logs provider call, and avoids persisting output', async () => {
  const harness = createHarness();
  const node = harness.graph.nodes.find((item) => item.id === 'llm')!;
  const result = await harness.runtime.testNode({
    workflow,
    version: version(harness.graph),
    graph: harness.graph,
    node,
    input: { query: 'How long do refunds take?' },
    upstream: [
      {
        source: 'prompt',
        branch: null,
        output: {
          text: 'Policy context',
          promptKey: 'support-answer',
        },
      },
    ],
    tenantContext: context,
    idempotencyKey: 'node-test-llm-1',
    timeoutMs: 5_000,
    maxAttempts: 1,
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, 'succeeded');
  assert.equal(result.usageLedgerId, 'ledger-1');
  assert.equal(
    (result.output as { text: string }).text,
    'Refunds take five days.',
  );
  assert.equal(harness.beginCalls, 1);
  assert.equal(harness.completeCalls, 1);
  assert.equal(harness.failCalls, 0);
  assert.equal(harness.createRunCalls, 0);
  assert.equal(harness.providerCalls.length, 1);
  assert.equal(
    harness.providerCalls[0].sourceType,
    'workflow_node_test',
  );
  assert.equal(harness.providerCalls[0].sourceId, 'operation-1');
  assert.equal(
    harness.auditLogs.at(-1)?.action,
    'ai.workflow.test-node.live',
  );
  const persisted = JSON.stringify({
    begin: harness.beginInputs,
    completed: harness.completedResponses,
    calls: harness.providerCalls,
    audits: harness.auditLogs,
  });
  assert.doesNotMatch(persisted, /How long do refunds take/);
  assert.doesNotMatch(persisted, /Refunds take five days/);
  assert.doesNotMatch(persisted, /Policy context/);
  const completed = harness.completedResponses.at(-1) as Record<
    string,
    unknown
  >;
  assert.equal(completed.outputOmitted, true);
  assert.equal('output' in completed, false);
});

test('live node test executes only the RAG target within tenant scope', async () => {
  const harness = createHarness();
  const node = harness.graph.nodes.find((item) => item.id === 'rag')!;
  const result = await harness.runtime.testNode({
    workflow,
    version: version(harness.graph),
    graph: harness.graph,
    node,
    input: { query: 'refund policy' },
    upstream: [
      {
        source: 'input',
        branch: null,
        output: { query: 'refund policy' },
      },
    ],
    tenantContext: context,
    idempotencyKey: 'node-test-rag-1',
  });

  assert.equal(result.ok, true);
  assert.equal(
    (result.output as { hitCount: number }).hitCount,
    1,
  );
  assert.equal(harness.ragCalls.length, 1);
  assert.equal(
    (harness.ragCalls[0].body as { query: string }).query,
    'refund policy',
  );
  assert.equal(
    (harness.ragCalls[0].tenantContext as { tenantId: string })
      .tenantId,
    'tenant-1',
  );
  assert.equal(harness.providerCalls.length, 0);
  assert.equal(harness.beginCalls, 1);
  assert.equal(harness.completeCalls, 1);
  assert.equal(harness.createRunCalls, 0);
  assert.equal(
    harness.auditLogs.at(-1)?.action,
    'ai.workflow.test-node.live',
  );
});

test('live node test rejects entitlement without invoking provider or creating a run', async () => {
  let providerCallCount = 0;
  const harness = createHarness({
    entitlementAllowed: false,
    adapter: {
      callOpenAiCompatible: async () => {
        providerCallCount += 1;
        return {};
      },
    },
  });
  const node = harness.graph.nodes.find((item) => item.id === 'llm')!;
  const result = await harness.runtime.testNode({
    workflow,
    version: version(harness.graph),
    graph: harness.graph,
    node,
    input: { query: 'blocked' },
    upstream: [],
    tenantContext: context,
    idempotencyKey: 'node-test-rejected-1',
  });

  assert.equal(result.ok, false);
  assert.equal(result.status, 'rejected');
  assert.equal(result.errorCode, 'quota_exceeded');
  assert.equal(providerCallCount, 0);
  assert.equal(harness.beginCalls, 1);
  assert.equal(harness.completeCalls, 0);
  assert.equal(harness.createRunCalls, 0);
  assert.equal(harness.usageOperationUpdates.length, 1);
  assert.equal(
    harness.auditLogs.at(-1)?.action,
    'ai.workflow.test-node.live',
  );
});

test('live node test releases quota and logs failed provider attempts', async () => {
  const harness = createHarness({
    adapter: {
      callOpenAiCompatible: async () => {
        throw new AiProviderRequestError(
          'AI_PROVIDER_UNAVAILABLE',
          true,
          503,
        );
      },
    },
  });
  const node = harness.graph.nodes.find((item) => item.id === 'llm')!;
  const result = await harness.runtime.testNode({
    workflow,
    version: version(harness.graph),
    graph: harness.graph,
    node,
    input: { query: 'fail' },
    upstream: [],
    tenantContext: context,
    idempotencyKey: 'node-test-failure-1',
    maxAttempts: 2,
  });

  assert.equal(result.ok, false);
  assert.equal(result.status, 'failed');
  assert.equal(result.errorCode, 'AI_PROVIDER_UNAVAILABLE');
  assert.equal(harness.completeCalls, 0);
  assert.equal(harness.failCalls, 1);
  assert.equal(harness.providerCalls.length, 2);
  assert.equal(harness.createRunCalls, 0);
  assert.equal(
    harness.auditLogs.at(-1)?.action,
    'ai.workflow.test-node.live',
  );
});

test('live node test rejects a tenant outside the active context before quota', async () => {
  const harness = createHarness();
  const node = harness.graph.nodes.find((item) => item.id === 'llm')!;
  await assert.rejects(
    () =>
      harness.runtime.testNode({
        workflow,
        version: version(harness.graph),
        graph: harness.graph,
        node,
        input: { query: 'blocked' },
        upstream: [],
        tenantContext: { ...context, tenantId: 'tenant-other' },
        idempotencyKey: 'node-test-tenant-1',
      }),
    ForbiddenException,
  );
  assert.equal(harness.beginCalls, 0);
  assert.equal(harness.createRunCalls, 0);
});

test('live node test replay omits output and does not call provider again', async () => {
  let providerCallCount = 0;
  const harness = createHarness({
    replay: true,
    adapter: {
      callOpenAiCompatible: async () => {
        providerCallCount += 1;
        return {};
      },
    },
  });
  const node = harness.graph.nodes.find((item) => item.id === 'llm')!;
  const result = await harness.runtime.testNode({
    workflow,
    version: version(harness.graph),
    graph: harness.graph,
    node,
    input: { query: 'replay' },
    upstream: [],
    tenantContext: context,
    idempotencyKey: 'node-test-replay-1',
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, 'succeeded');
  assert.equal(result.outputOmitted, true);
  assert.equal(result.output, undefined);
  assert.equal(result.operationId, 'operation-old');
  assert.equal(providerCallCount, 0);
  assert.equal(harness.completeCalls, 0);
  assert.equal(harness.createRunCalls, 0);
});
