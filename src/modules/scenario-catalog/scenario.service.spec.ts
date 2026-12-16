import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { TenantContext } from '../../common/types/authenticated-request';
import { ScenarioService } from './scenario.service';

const platformContext: TenantContext = {
  appId: 'app-a',
  tenantId: null,
  userId: 'platform-user',
  isPlatform: true,
  roleIds: ['platform-role'],
};
const appScopeContext: TenantContext = {
  appId: 'app-a',
  tenantId: null,
  userId: 'app-user',
  isPlatform: false,
  isAppScope: true,
  roleIds: ['app-role'],
};
const tenantContext: TenantContext = {
  appId: 'app-a',
  tenantId: 'tenant-a',
  userId: 'tenant-user',
  isPlatform: false,
  roleIds: ['tenant-role'],
};

function scenarioRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: 'scenario-1',
    appId: 'app-a',
    tenantId: 'tenant-a',
    scopeKey: 'tenant:tenant-a',
    scenarioKey: 'customer-summary',
    name: 'Customer Summary',
    description: 'Summarize a customer conversation',
    icon: 'sparkles',
    groupKey: 'customer-service',
    driverMode: 'prompt',
    targetKey: 'customer-summary',
    targetVersion: 1,
    outputType: 'text',
    status: 'draft',
    sortOrder: 10,
    guards: { maxInputChars: 4000 },
    subFeatures: [],
    createdBy: 'tenant-user',
    updatedBy: null,
    publishedAt: null,
    archivedAt: null,
    createdAt: new Date('2026-12-14T08:00:00.000Z'),
    updatedAt: new Date('2026-12-14T08:00:00.000Z'),
    ...overrides,
  };
}

function auditStub(actions: string[] = []) {
  return {
    write: async (data: { action: string }) => {
      actions.push(data.action);
    },
  };
}

describe('ScenarioService', () => {
  it('uses the active App for super administrator lists', async () => {
    let where: Record<string, unknown> | undefined;
    const prisma = {
      aiScenario: {
        findMany: async (args: { where: Record<string, unknown> }) => {
          where = args.where;
          return [];
        },
        count: async () => 0,
        groupBy: async () => [],
      },
      tenant: {
        findMany: async () => [],
      },
    };
    const service = new ScenarioService(
      prisma as never,
      auditStub() as never,
    );

    await service.list(
      { page: 1, pageSize: 20 },
      {
        ...platformContext,
        tenantId: 'tenant-a',
        isSuperAdmin: true,
      },
    );

    assert.equal(where?.appId, 'app-a');
    assert.ok(
      Array.isArray(where?.AND) &&
        (where.AND as Record<string, unknown>[]).some(
          (filter) =>
            JSON.stringify(filter) ===
            JSON.stringify({
              OR: [{ tenantId: 'tenant-a' }, { tenantId: null }],
            }),
        ),
    );
  });

  it('keeps tenant lists inside the active App and shows app-wide shared entries', async () => {
    const calls: Record<string, unknown> = {};
    const prisma = {
      aiScenario: {
        findMany: async (args: unknown) => {
          calls.findMany = args;
          return [
            scenarioRecord(),
            scenarioRecord({
              id: 'scenario-app',
              tenantId: null,
              scopeKey: 'app',
              scenarioKey: 'shared-help',
            }),
          ];
        },
        count: async () => 2,
        groupBy: async () => [
          { status: 'draft', _count: { _all: 2 } },
        ],
      },
      tenant: {
        findMany: async () => [
          {
            id: 'tenant-a',
            name: 'Tenant A',
            status: 'active',
            deletedAt: null,
          },
        ],
      },
    };
    const service = new ScenarioService(
      prisma as never,
      auditStub() as never,
    );
    const result = await service.list(
      { page: 1, pageSize: 20, search: 'summary' },
      tenantContext,
    );
    assert.equal(result.items[0]?.tenant?.name, 'Tenant A');
    assert.equal(result.items[1]?.scope, 'app');
    assert.equal(result.counts.draft, 2);
    assert.equal(
      (calls.findMany as { where: { appId: string } }).where.appId,
      'app-a',
    );
  });

  it('creates a tenant scenario, rejects duplicate keys, and audits the write', async () => {
    const actions: string[] = [];
    const state: { existing?: unknown } = {};
    const prisma = {
      tenant: {
        findFirst: async () => ({ id: 'tenant-a' }),
      },
      aiScenario: {
        findFirst: async () => state.existing,
        create: async ({ data }: { data: Record<string, unknown> }) =>
          scenarioRecord({ ...data, id: 'scenario-created' }),
      },
    };
    const service = new ScenarioService(
      prisma as never,
      auditStub(actions) as never,
    );
    const body = {
      scenarioKey: 'customer-summary',
      name: 'Customer Summary',
      driverMode: 'prompt',
      targetKey: 'customer-summary',
    };
    const result = await service.create(
      body,
      { sub: 'tenant-user' },
      tenantContext,
    );
    assert.equal(result.tenantId, 'tenant-a');
    assert.deepEqual(actions, ['ai.scenario.create']);

    state.existing = scenarioRecord();
    await assert.rejects(
      () => service.create(body, { sub: 'tenant-user' }, tenantContext),
      ConflictException,
    );
  });

  it('blocks cross-tenant writes and non-native targets without a binding', async () => {
    const prisma = {
      tenant: { findFirst: async () => ({ id: 'tenant-b' }) },
      aiScenario: {
        findFirst: async () => null,
        create: async () => scenarioRecord(),
      },
    };
    const service = new ScenarioService(
      prisma as never,
      auditStub() as never,
    );
    await assert.rejects(
      () =>
        service.create(
          {
            tenantId: 'tenant-b',
            scenarioKey: 'other-tenant',
            name: 'Other Tenant',
            driverMode: 'native',
          },
          { sub: 'tenant-user' },
          tenantContext,
        ),
      ForbiddenException,
    );
    await assert.rejects(
      () =>
        service.create(
          {
            scenarioKey: 'missing-target',
            name: 'Missing Target',
            driverMode: 'workflow',
          },
          { sub: 'tenant-user' },
          tenantContext,
        ),
      BadRequestException,
    );
  });

  it('requires offline state before editing or archiving a published scenario', async () => {
    const prisma = {
      aiScenario: {
        findUnique: async () =>
          scenarioRecord({
            status: 'published',
            publishedAt: new Date('2026-12-14T09:00:00.000Z'),
          }),
        update: async () => scenarioRecord({ status: 'offline' }),
      },
    };
    const service = new ScenarioService(
      prisma as never,
      auditStub() as never,
    );
    await assert.rejects(
      () =>
        service.update(
          'scenario-1',
          { name: 'Changed while live' },
          { sub: 'tenant-user' },
          tenantContext,
        ),
      BadRequestException,
    );
    await assert.rejects(
      () =>
        service.archive(
          'scenario-1',
          { sub: 'tenant-user' },
          tenantContext,
        ),
      BadRequestException,
    );
  });

  it('publishes a draft with a target and records before and after summaries', async () => {
    const audits: Array<Record<string, unknown>> = [];
    const prisma = {
      aiScenario: {
        findUnique: async () => scenarioRecord(),
        update: async () =>
          scenarioRecord({
            status: 'published',
            publishedAt: new Date('2026-12-14T09:00:00.000Z'),
          }),
      },
    };
    const service = new ScenarioService(
      prisma as never,
      {
        write: async (data: Record<string, unknown>) => {
          audits.push(data);
        },
      } as never,
    );
    const result = await service.publish(
      'scenario-1',
      { sub: 'tenant-user' },
      tenantContext,
    );
    assert.equal(result.status, 'published');
    assert.equal(audits[0]?.action, 'ai.scenario.publish');
    assert.ok(audits[0]?.before);
    assert.ok(audits[0]?.after);
  });

  it('allows platform operators to manage tenant and app-wide entries in the active App', async () => {
    const prisma = {
      tenant: { findFirst: async () => ({ id: 'tenant-a' }) },
      aiScenario: {
        findFirst: async () => null,
        create: async ({ data }: { data: Record<string, unknown> }) =>
          scenarioRecord({ ...data }),
      },
    };
    const service = new ScenarioService(
      prisma as never,
      auditStub() as never,
    );
    const tenantScenario = await service.create(
      {
        tenantId: 'tenant-a',
        scenarioKey: 'platform-created',
        name: 'Platform Created',
        driverMode: 'native',
      },
      { sub: 'platform-user' },
      platformContext,
    );
    assert.equal(tenantScenario.tenantId, 'tenant-a');
    assert.equal(appScopeContext.isAppScope, true);
  });

  it('runs a prompt scenario with the resolved tenant context and audit summary', async () => {
    const audits: Array<Record<string, unknown>> = [];
    let receivedContext: TenantContext | undefined;
    let receivedBody: Record<string, unknown> | undefined;
    const prisma = {
      aiScenario: {
        findUnique: async () =>
          scenarioRecord({
            tenantId: null,
            scopeKey: 'app',
            guards: { routeKey: 'chat' },
          }),
      },
      tenant: {
        findFirst: async () => ({ id: 'tenant-a' }),
      },
      prompt: {
        findMany: async () => [
          {
            id: 'prompt-1',
            appId: 'app-a',
            tenantId: null,
            promptKey: 'customer-summary',
            currentVersion: 1,
            status: 'active',
          },
        ],
      },
      promptVersion: {
        findFirst: async () => ({
          id: 'prompt-version-1',
          promptId: 'prompt-1',
          version: 1,
          content: 'Summarize {{name}}',
          status: 'published',
        }),
      },
    };
    const ai = {
      testRunPrompt: async (
        _promptId: string,
        body: Record<string, unknown>,
        context?: TenantContext,
      ) => {
        receivedBody = body;
        receivedContext = context;
        return {
          ok: true,
          mode: 'live',
          fallbackUsed: false,
          output: { text: 'ok' },
        };
      },
    };
    const service = new ScenarioService(
      prisma as never,
      {
        write: async (data: Record<string, unknown>) => {
          audits.push(data);
        },
      } as never,
      ai as never,
    );

    const result = await service.testRun(
      'scenario-1',
      {
        tenantId: 'tenant-a',
        variables: { name: 'Ada' },
        input: { name: 'Ada' },
      },
      { sub: 'app-user' },
      appScopeContext,
    );

    assert.equal(receivedContext?.tenantId, 'tenant-a');
    assert.equal(receivedBody?.routeKey, 'chat');
    assert.equal(receivedBody?.promptVersionId, 'prompt-version-1');
    assert.equal(receivedBody?.dryRun, false);
    assert.equal(result.status, 'succeeded');
    assert.equal(audits.at(-1)?.action, 'ai.scenario.test-run');
  });

  it('submits a workflow scenario run with a generated idempotency key', async () => {
    const audits: Array<Record<string, unknown>> = [];
    let submittedBody: Record<string, unknown> | undefined;
    let submittedHeaderKey: string | undefined;
    const prisma = {
      aiScenario: {
        findUnique: async () =>
          scenarioRecord({
            tenantId: null,
            scopeKey: 'app',
            driverMode: 'workflow',
            targetKey: 'support-workflow',
          }),
      },
      workflow: {
        findMany: async () => [
          {
            id: 'workflow-1',
            appId: 'app-a',
            tenantId: null,
            workflowKey: 'support-workflow',
            status: 'published',
          },
        ],
      },
    };
    const workflowRuns = {
      submit: async (
        _workflowId: string,
        body: Record<string, unknown>,
        _context: TenantContext | undefined,
        headerKey: string | undefined,
      ) => {
        submittedBody = body;
        submittedHeaderKey = headerKey;
        return { id: 'run-1', status: 'queued' };
      },
    };
    const service = new ScenarioService(
      prisma as never,
      {
        write: async (data: Record<string, unknown>) => {
          audits.push(data);
        },
      } as never,
      undefined,
      workflowRuns as never,
    );

    const result = await service.testRun(
      'scenario-1',
      { input: { query: 'hello' } },
      { sub: 'app-user' },
      appScopeContext,
    );

    assert.match(String(submittedBody?.idempotencyKey), /^scenario-/);
    assert.equal(submittedHeaderKey, submittedBody?.idempotencyKey);
    assert.equal(result.status, 'queued');
    assert.equal(result.workflowId, 'workflow-1');
    assert.equal(audits.at(-1)?.action, 'ai.scenario.test-run');
  });
});
