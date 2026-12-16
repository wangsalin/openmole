import assert from 'node:assert/strict';
import test from 'node:test';
import { ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { WorkflowService } from './workflow.service';
import { findWorkflowTemplate } from './workflow-templates';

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
  workflowKey: 'support-flow',
  name: 'Support Flow',
  description: null,
  status: 'draft',
  draftVersion: 1,
  publishedVersion: null,
  createdBy: 'user-1',
  updatedBy: 'user-1',
  createdAt: new Date(),
  updatedAt: new Date(),
};

const validGraph = {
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

test('saveDraft persists graph validation and audit inside tenant scope', async () => {
  let auditAction = '';
  const prisma = {
    workflow: {
      findUnique: async () => workflow,
      update: async () => workflow,
    },
    workflowVersion: {
      upsert: async () => ({
        id: 'version-1',
        workflowId: workflow.id,
        version: 1,
        status: 'draft',
        graph: validGraph,
      }),
    },
    auditLog: {
      create: async (args: { data: { action: string } }) => {
        auditAction = args.data.action;
        return { id: 'audit-1' };
      },
    },
    $transaction: async (
      callback: (transaction: unknown) => Promise<unknown>,
    ) =>
      callback({
        workflow: {
          update: async () => workflow,
        },
        workflowVersion: {
          upsert: async () => ({
            id: 'version-1',
            workflowId: workflow.id,
            version: 1,
            status: 'draft',
            graph: validGraph,
          }),
        },
        auditLog: {
          create: async (args: { data: { action: string } }) => {
            auditAction = args.data.action;
            return { id: 'audit-1' };
          },
        },
      }),
  };
  const service = new WorkflowService(
    prisma as unknown as PrismaService,
  );
  const result = await service.saveDraft(
    workflow.id,
    { graph: validGraph },
    context,
  );
  assert.equal(result.validation.valid, true);
  assert.equal(auditAction, 'ai.workflow.draft.save');
});

test('publish rejects a graph with no output before opening a transaction', async () => {
  let transactionOpened = false;
  const invalidGraph = {
    nodes: [validGraph.nodes[0]],
    edges: [],
  };
  const prisma = {
    workflow: {
      findUnique: async () => workflow,
    },
    workflowVersion: {
      findUnique: async () => ({
        id: 'version-1',
        workflowId: workflow.id,
        version: 1,
        status: 'draft',
        graph: invalidGraph,
      }),
    },
    $transaction: async () => {
      transactionOpened = true;
      return {};
    },
  };
  const service = new WorkflowService(
    prisma as unknown as PrismaService,
  );
  await assert.rejects(
    () => service.publish(workflow.id, 'bad publish', context),
    /blocking validation errors/,
  );
  assert.equal(transactionOpened, false);
});

test('publish freezes the draft and creates the next editable draft', async () => {
  let updateManyArgs: Record<string, unknown> = {};
  let createdVersion: Record<string, unknown> = {};
  const published = {
    id: 'version-1',
    workflowId: workflow.id,
    version: 1,
    status: 'published',
    graph: validGraph,
    validation: {},
    publishedAt: new Date(),
  };
  const nextDraft = {
    id: 'version-2',
    workflowId: workflow.id,
    version: 2,
    status: 'draft',
    graph: validGraph,
  };
  const transaction = {
    workflowVersion: {
      updateMany: async (args: Record<string, unknown>) => {
        updateManyArgs = args;
        return { count: 1 };
      },
      findUniqueOrThrow: async () => published,
      create: async (args: { data: Record<string, unknown> }) => {
        createdVersion = args.data;
        return nextDraft;
      },
    },
    workflow: {
      update: async () => ({
        ...workflow,
        status: 'active',
        publishedVersion: 1,
        draftVersion: 2,
      }),
    },
    auditLog: {
      create: async () => ({ id: 'audit-1' }),
    },
  };
  const prisma = {
    workflow: {
      findUnique: async () => workflow,
    },
    workflowVersion: {
      findUnique: async () => ({
        id: 'version-1',
        workflowId: workflow.id,
        version: 1,
        status: 'draft',
        graph: validGraph,
      }),
    },
    $transaction: async (
      callback: (client: typeof transaction) => Promise<unknown>,
    ) => callback(transaction),
  };
  const service = new WorkflowService(
    prisma as unknown as PrismaService,
  );
  const result = await service.publish(
    workflow.id,
    'ship support flow',
    context,
  );
  assert.equal(result.published.status, 'published');
  assert.equal(result.nextDraft.version, 2);
  assert.deepEqual(updateManyArgs.where, {
    id: 'version-1',
    status: 'draft',
  });
  assert.equal(createdVersion.status, 'draft');
  assert.equal(createdVersion.version, 2);
});

test('dry-run executes deterministically without provider dependencies', async () => {
  let storedOutput: Record<string, unknown> = {};
  const prisma = {
    workflow: {
      findUnique: async () => workflow,
    },
    workflowVersion: {
      findUnique: async () => ({
        id: 'version-1',
        workflowId: workflow.id,
        version: 1,
        status: 'draft',
        graph: validGraph,
      }),
    },
    workflowTestRun: {
      create: async (args: { data: { output: Record<string, unknown> } }) => {
        storedOutput = args.data.output;
        return { id: 'run-1' };
      },
    },
    auditLog: {
      create: async () => ({ id: 'audit-1' }),
    },
  };
  const service = new WorkflowService(
    prisma as unknown as PrismaService,
  );
  const result = await service.testRun(
    workflow.id,
    { input: { query: 'refund policy' } },
    context,
  );
  assert.equal(result.ok, true);
  assert.equal(result.nodeResults.length, 2);
  assert.deepEqual(result.finalOutput, {
    outputKey: 'answer',
    value: {
      upstream: [
        {
          source: 'input',
          condition: null,
          result: { query: 'refund policy' },
        },
      ],
      runtime: { query: 'refund policy' },
    },
  });
  assert.ok('finalOutput' in storedOutput);
});

test('live test-run delegates to the runtime with target tenant and idempotency key', async () => {
  let runtimeInput: Record<string, unknown> = {};
  const prisma = {
    workflow: {
      findUnique: async () => ({
        ...workflow,
        tenantId: null,
      }),
    },
    workflowVersion: {
      findUnique: async () => ({
        id: 'version-1',
        workflowId: workflow.id,
        version: 1,
        status: 'draft',
        graph: validGraph,
      }),
    },
  };
  const runtime = {
    execute: async (input: Record<string, unknown>) => {
      runtimeInput = input;
      return {
        runId: 'run-live-1',
        ok: true,
        mode: 'live',
        status: 'succeeded',
      };
    },
  };
  const service = new WorkflowService(
    prisma as unknown as PrismaService,
    runtime as never,
  );
  const result = await service.testRun(
    workflow.id,
    {
      mode: 'live',
      tenantId: 'tenant-live',
      input: { query: 'live query' },
    },
    {
      ...context,
      tenantId: null,
      isAppScope: true,
    },
    'workflow-idempotency-1',
  );

  assert.equal(result.status, 'succeeded');
  assert.equal(runtimeInput.tenantId, 'tenant-live');
  assert.equal(runtimeInput.idempotencyKey, 'workflow-idempotency-1');
  assert.equal(runtimeInput.tenantContext instanceof Object, true);
});

test('workflow detail rejects a workflow outside the active tenant', async () => {
  const prisma = {
    workflow: {
      findUnique: async () => ({
        ...workflow,
        tenantId: 'tenant-other',
      }),
    },
  };
  const service = new WorkflowService(
    prisma as unknown as PrismaService,
  );
  await assert.rejects(
    () => service.detail(workflow.id, context),
    ForbiddenException,
  );
});

test('prepareLiveRun resolves an app-wide workflow target tenant for app scope', async () => {
  const appWideWorkflow = {
    ...workflow,
    tenantId: null,
    status: 'active',
  };
  const prisma = {
    workflow: {
      findUnique: async () => appWideWorkflow,
    },
    workflowVersion: {
      findUnique: async () => ({
        id: 'version-1',
        workflowId: workflow.id,
        version: 1,
        status: 'draft',
        graph: validGraph,
      }),
    },
    app: {
      findUnique: async () => ({ id: 'app-1', status: 'active' }),
    },
    tenant: {
      findFirst: async () => ({
        id: 'tenant-live',
        appId: 'app-1',
        status: 'active',
        deletedAt: null,
      }),
    },
  };
  const service = new WorkflowService(
    prisma as unknown as PrismaService,
  );
  const prepared = await service.prepareLiveRun(
    workflow.id,
    { tenantId: 'tenant-live', input: { query: 'hello' } },
    {
      ...context,
      tenantId: null,
      isAppScope: true,
    },
  );

  assert.equal(prepared.tenantId, 'tenant-live');
  assert.equal(prepared.validation.valid, true);
  assert.equal(prepared.version.id, 'version-1');
});

test('prepareLiveRun rejects a target tenant outside the caller tenant context', async () => {
  const prisma = {
    workflow: {
      findUnique: async () => workflow,
    },
    workflowVersion: {
      findUnique: async () => ({
        id: 'version-1',
        workflowId: workflow.id,
        version: 1,
        status: 'draft',
        graph: validGraph,
      }),
    },
  };
  const service = new WorkflowService(
    prisma as unknown as PrismaService,
  );
  await assert.rejects(
    () =>
      service.prepareLiveRun(
        workflow.id,
        { tenantId: 'tenant-live', input: {} },
        context,
      ),
    ForbiddenException,
  );
});

function errorCode(error: unknown) {
  const candidate = error as { getResponse?: () => unknown };
  const response = candidate?.getResponse?.();
  if (
    response &&
    typeof response === 'object' &&
    'code' in response
  ) {
    return (response as { code?: unknown }).code;
  }
  return undefined;
}

test('create from template enforces current scope, allocates a unique key, and writes version and audit', async () => {
  const captured: {
    workflow?: Record<string, unknown>;
    version?: Record<string, unknown>;
    audit?: Record<string, unknown>;
  } = {};
  let allocationCalls = 0;
  const prisma = {
    app: {
      findUnique: async () => ({ id: 'app-1', status: 'active' }),
    },
    tenant: {
      findFirst: async () => ({
        id: 'tenant-1',
        appId: 'app-1',
        status: 'active',
        deletedAt: null,
      }),
    },
    workflow: {
      findFirst: async (args: {
        where: { workflowKey: string };
        select?: { id: boolean };
      }) => {
        if (args.select?.id) {
          allocationCalls += 1;
          return args.where.workflowKey === 'rag-qa'
            ? { id: 'existing-workflow' }
            : null;
        }
        return null;
      },
    },
    $transaction: async (
      callback: (tx: unknown) => Promise<unknown>,
    ) =>
      callback({
        workflow: {
          create: async (args: { data: Record<string, unknown> }) => {
            captured.workflow = args.data;
            return {
              ...workflow,
              ...args.data,
              id: 'workflow-template-1',
              draftVersion: 1,
            };
          },
        },
        workflowVersion: {
          create: async (args: { data: Record<string, unknown> }) => {
            captured.version = args.data;
            return {
              id: 'version-template-1',
              workflowId: 'workflow-template-1',
              ...args.data,
            };
          },
        },
        auditLog: {
          create: async (args: { data: Record<string, unknown> }) => {
            captured.audit = args.data;
            return { id: 'audit-template-1' };
          },
        },
      }),
  };
  const service = new WorkflowService(
    prisma as unknown as PrismaService,
  );
  const result = await service.create(
    {
      templateKey: 'rag-qa',
      appId: 'app-other',
      tenantId: 'tenant-other',
    },
    context,
  );
  const template = findWorkflowTemplate('rag-qa')!;

  assert.equal(result.workflow.workflowKey, 'rag-qa-2');
  assert.equal(result.workflow.name, template.defaultName);
  assert.equal(
    result.workflow.description,
    template.defaultDescription,
  );
  assert.equal(captured.workflow?.appId, 'app-1');
  assert.equal(captured.workflow?.tenantId, 'tenant-1');
  assert.equal(allocationCalls, 2);
  assert.equal(result.validation.valid, true);
  assert.equal(captured.version?.version, 1);
  assert.equal(captured.version?.status, 'draft');
  assert.equal(captured.audit?.action, 'ai.workflow.create');
  assert.deepEqual(captured.audit?.after, {
    workflowKey: 'rag-qa-2',
    version: 1,
    templateKey: 'rag-qa',
  });
});

test('create rejects unknown templates and template graph overrides', async () => {
  const prisma = {
    app: {
      findUnique: async () => ({ id: 'app-1', status: 'active' }),
    },
    tenant: {
      findFirst: async () => ({
        id: 'tenant-1',
        appId: 'app-1',
        status: 'active',
        deletedAt: null,
      }),
    },
  };
  const service = new WorkflowService(
    prisma as unknown as PrismaService,
  );
  await assert.rejects(
    () => service.create({ templateKey: 'missing-template' }, context),
    (error: unknown) =>
      errorCode(error) === 'WORKFLOW_TEMPLATE_NOT_FOUND',
  );
  await assert.rejects(
    () =>
      service.create(
        { templateKey: 'rag-qa', graph: validGraph },
        context,
      ),
    (error: unknown) =>
      errorCode(error) === 'WORKFLOW_TEMPLATE_GRAPH_CONFLICT',
  );
});

test('create from template validates super-admin target tenant in app scope', async () => {
  let transactionOpened = false;
  const prisma = {
    app: {
      findUnique: async () => ({ id: 'app-1', status: 'active' }),
    },
    tenant: {
      findFirst: async () => null,
    },
    $transaction: async () => {
      transactionOpened = true;
      return {};
    },
  };
  const service = new WorkflowService(
    prisma as unknown as PrismaService,
  );
  await assert.rejects(
    () =>
      service.create(
        {
          templateKey: 'rag-qa',
          appId: 'app-1',
          tenantId: 'tenant-other',
        },
        {
          appId: 'app-1',
          tenantId: null,
          userId: 'super-1',
          isPlatform: true,
          isSuperAdmin: true,
          roleIds: [],
        },
      ),
    /Active tenant not found in app/,
  );
  assert.equal(transactionOpened, false);
});

function nodeTestService(
  workflowRecord: Record<string, unknown>,
  graph: unknown,
  options?: {
    versions?: Array<Record<string, unknown>>;
    runtime?: Record<string, unknown>;
  },
) {
  const captured = {
    audit: undefined as Record<string, unknown> | undefined,
    runCreated: false,
  };
  const prisma = {
    workflow: {
      findUnique: async () => workflowRecord,
    },
    workflowVersion: {
      findUnique: async () => ({
        id: 'version-1',
        workflowId: workflowRecord.id,
        version: 1,
        status: 'draft',
        graph,
      }),
      findMany: async () => options?.versions ?? [],
    },
    workflowTestRun: {
      create: async () => {
        captured.runCreated = true;
        throw new Error('node tests must not persist workflowTestRun');
      },
    },
    auditLog: {
      create: async (args: { data: Record<string, unknown> }) => {
        captured.audit = args.data;
        return { id: 'audit-node-test' };
      },
    },
  };
  const service = new WorkflowService(
    prisma as unknown as PrismaService,
    options?.runtime as never,
  );
  return { service, captured };
}

test('testNode simulates input and condition nodes locally without persisting runs', async () => {
  const template = findWorkflowTemplate('classification-branch')!;
  const workflowRecord = {
    ...workflow,
    status: 'draft',
  };
  const { service, captured } = nodeTestService(
    workflowRecord,
    template.graph,
  );

  const inputResult = await service.testNode(
    workflowRecord.id,
    {
      nodeKey: 'input-text',
      input: { text: '我要退款' },
    },
    context,
  );
  assert.equal(inputResult.ok, true);
  assert.equal(inputResult.mode, 'dry-run');
  assert.equal(inputResult.nodeType, 'input');
  assert.deepEqual(inputResult.output, { text: '我要退款' });
  assert.equal(captured.runCreated, false);
  assert.equal(captured.audit?.action, 'ai.workflow.test-node');
  assert.equal(captured.audit?.resource, 'workflow');
  assert.equal('input' in (captured.audit?.after as object), false);
  assert.equal('output' in (captured.audit?.after as object), false);

  const conditionResult = await service.testNode(
    workflowRecord.id,
    {
      nodeKey: 'condition-intent',
      input: {},
      mockContext: {
        upstream: {
          'input-text': { text: '我要退款' },
        },
      },
    },
    context,
  );
  assert.equal(conditionResult.ok, true);
  assert.equal(
    (conditionResult.output as { matched: boolean }).matched,
    true,
  );
  assert.equal(captured.runCreated, false);
});

test('testNode requires upstream mock output instead of fabricating it', async () => {
  const template = findWorkflowTemplate('classification-branch')!;
  const { service } = nodeTestService(workflow, template.graph);
  await assert.rejects(
    () =>
      service.testNode(
        workflow.id,
        {
          nodeKey: 'condition-intent',
          input: {},
        },
        context,
      ),
    (error: unknown) =>
      errorCode(error) === 'WORKFLOW_NODE_TEST_UPSTREAM_REQUIRED',
  );
});

test('testNode rejects unsaved graph edits, invalid graphs, missing nodes, and oversized input', async () => {
  const template = findWorkflowTemplate('classification-branch')!;
  const { service } = nodeTestService(
    workflow,
    template.graph,
    { versions: [] },
  );
  const editedGraph = {
    nodes: template.graph.nodes.map((node) =>
      node.id === 'condition-intent'
        ? {
            ...node,
            config: { expression: 'contains:换货' },
          }
        : node,
    ),
    edges: template.graph.edges,
  };
  await assert.rejects(
    () =>
      service.testNode(
        workflow.id,
        {
          nodeKey: 'condition-intent',
          graph: editedGraph,
          mockContext: {
            upstream: { 'input-text': { text: '换货' } },
          },
        },
        context,
      ),
    (error: unknown) =>
      errorCode(error) === 'WORKFLOW_NODE_TEST_GRAPH_UNSAVED',
  );

  await assert.rejects(
    () =>
      service.testNode(
        workflow.id,
        {
          nodeKey: 'input-text',
          graph: { nodes: template.graph.nodes, edges: [] },
        },
        context,
      ),
    (error: unknown) => errorCode(error) === 'WORKFLOW_GRAPH_INVALID',
  );

  await assert.rejects(
    () =>
      service.testNode(
        workflow.id,
        { nodeKey: 'missing-node', input: {} },
        context,
      ),
    (error: unknown) =>
      errorCode(error) === 'WORKFLOW_NODE_NOT_FOUND',
  );

  await assert.rejects(
    () =>
      service.testNode(
        workflow.id,
        {
          nodeKey: 'input-text',
          input: { text: 'x'.repeat(70 * 1024) },
        },
        context,
      ),
    (error: unknown) =>
      errorCode(error) === 'WORKFLOW_NODE_TEST_INPUT_TOO_LARGE',
  );
});

test('testNode requires live mode for provider nodes and delegates within scope', async () => {
  const template = findWorkflowTemplate('rag-qa')!;
  const workflowRecord = {
    ...workflow,
    status: 'draft',
  };
  let runtimeCalls = 0;
  const runtimeInputs: Array<Record<string, unknown>> = [];
  const runtime = {
    testNode: async (input: Record<string, unknown>) => {
      runtimeCalls += 1;
      runtimeInputs.push(input);
      return {
        ok: true,
        mode: 'live',
        status: 'succeeded',
        nodeKey: 'llm-answer',
        nodeId: 'llm-answer',
        nodeType: 'llm',
        title: 'LLM 生成',
        output: { text: 'ok' },
        latencyMs: 10,
        providerCalls: [],
        totalCostAmount: 0,
      };
    },
  };
  const { service } = nodeTestService(
    workflowRecord,
    template.graph,
    { runtime },
  );
  await assert.rejects(
    () =>
      service.testNode(
        workflowRecord.id,
        {
          nodeKey: 'rag-retrieve',
          input: { query: 'refund' },
          mockContext: {
            upstream: { 'input-query': { query: 'refund' } },
          },
        },
        context,
      ),
    (error: unknown) =>
      errorCode(error) === 'WORKFLOW_NODE_TEST_LIVE_REQUIRED',
  );
  assert.equal(runtimeCalls, 0);

  const result = await service.testNode(
    workflowRecord.id,
    {
      nodeKey: 'llm-answer',
      mode: 'live',
      tenantId: 'tenant-1',
      featureKey: 'ai_text_generate',
      timeoutMs: 5_000,
      maxAttempts: 2,
      input: { query: 'hello' },
      mockContext: {
        upstream: {
          'prompt-answer': {
            text: 'rendered prompt',
            promptKey: 'placeholder.prompt',
          },
        },
      },
    },
    context,
    'node-test-idempotency-1',
  );
  assert.equal(result.status, 'succeeded');
  assert.equal(runtimeCalls, 1);
  assert.equal(runtimeInputs[0].workflow, workflowRecord);
  assert.equal(
    runtimeInputs[0].idempotencyKey,
    'node-test-idempotency-1',
  );
  assert.equal(runtimeInputs[0].tenantId, 'tenant-1');
  assert.equal(runtimeInputs[0].timeoutMs, 5_000);
  assert.equal(runtimeInputs[0].maxAttempts, 2);
  assert.equal(
    (runtimeInputs[0].upstream as Array<{ source: string }>)[0]
      .source,
    'prompt-answer',
  );
});

test('testNode rejects a workflow outside the caller tenant scope', async () => {
  const template = findWorkflowTemplate('classification-branch')!;
  const { service } = nodeTestService(
    { ...workflow, tenantId: 'tenant-other' },
    template.graph,
  );
  await assert.rejects(
    () =>
      service.testNode(
        workflow.id,
        { nodeKey: 'input-text', input: { text: 'hello' } },
        context,
      ),
    ForbiddenException,
  );
});
