import assert from 'node:assert/strict';
import { ForbiddenException } from '@nestjs/common';
import { test } from 'node:test';
import { REQUIRED_PERMISSIONS_KEY } from '../../common/decorators/require-permissions.decorator';
import { TenantContext } from '../../common/types/authenticated-request';
import { FinOpsController } from './finops.controller';
import { FinOpsService } from './finops.service';

const tenantContext: TenantContext = {
  appId: 'app-a',
  tenantId: 'tenant-a',
  userId: 'user-a',
  isPlatform: false,
  isAppScope: false,
  roleIds: ['role-a'],
};

const platformContext: TenantContext = {
  appId: 'app-a',
  tenantId: null,
  userId: 'finance-user',
  isPlatform: true,
  roleIds: ['finance-role'],
};

function serviceWith(
  prisma: Record<string, unknown>,
  audit = { write: async () => undefined },
) {
  return new FinOpsService(prisma as never, audit as never);
}

interface CapturedQuery {
  sql?: string;
  values?: unknown[];
}

function rule(overrides: Record<string, unknown> = {}) {
  return {
    id: 'rule-a',
    providerKey: 'openai',
    modelKey: 'gpt-5',
    modality: 'text',
    currency: 'USD',
    inputTokenPricePerMillion: '2.5',
    outputTokenPricePerMillion: '10',
    unitPrice: null,
    effectiveFrom: new Date('2026-12-01T00:00:00.000Z'),
    effectiveTo: null,
    version: 2,
    status: 'draft',
    notes: 'Contract update',
    reviewNotes: null,
    createdBy: 'finance-user',
    reviewedBy: null,
    reviewedAt: null,
    createdAt: new Date('2026-11-20T00:00:00.000Z'),
    updatedAt: new Date('2026-11-20T00:00:00.000Z'),
    ...overrides,
  };
}

test('provider cost summary stays tenant scoped and aggregates shares and workflow attribution', async () => {
  const results = [
    [
      {
        call_count: 3,
        failed_count: 1,
        total_cost: '0.42',
        failed_sunk_cost: '0.12',
        total_tokens: 300,
        average_call_cost: '0.14',
      },
    ],
    [
      {
        day: '2026-12-01',
        call_count: 3,
        failed_count: 1,
        total_cost: '0.42',
        failed_sunk_cost: '0.12',
        total_tokens: 300,
        average_call_cost: '0.14',
      },
    ],
    [
      {
        provider_key: 'openai',
        call_count: 3,
        failed_count: 1,
        total_cost: '0.30',
        failed_sunk_cost: '0.10',
        total_tokens: 300,
        average_call_cost: '0.10',
      },
      {
        provider_key: 'deepseek',
        call_count: 1,
        failed_count: 0,
        total_cost: '0.12',
        failed_sunk_cost: '0',
        total_tokens: 100,
        average_call_cost: '0.12',
      },
    ],
    [
      {
        provider_key: 'openai',
        model_key: 'gpt-5',
        modality: 'text',
        call_count: 3,
        failed_count: 1,
        total_cost: '0.30',
        failed_sunk_cost: '0.10',
        total_tokens: 300,
        average_call_cost: '0.10',
      },
      {
        provider_key: 'deepseek',
        model_key: 'deepseek-chat',
        modality: 'text',
        call_count: 1,
        failed_count: 0,
        total_cost: '0.12',
        failed_sunk_cost: '0',
        total_tokens: 100,
        average_call_cost: '0.12',
      },
    ],
    [
      {
        modality: 'text',
        call_count: 3,
        failed_count: 1,
        total_cost: '0.42',
        failed_sunk_cost: '0.12',
        total_tokens: 300,
        average_call_cost: '0.14',
      },
    ],
    [
      {
        workflow_id: 'workflow-1',
        workflow_key: 'support-flow',
        workflow_name: 'Support Flow',
        run_count: 2,
        call_count: 3,
        failed_count: 1,
        total_cost: '0.30',
        failed_sunk_cost: '0.10',
        total_tokens: 300,
        average_call_cost: '0.10',
      },
      {
        workflow_id: null,
        workflow_key: null,
        workflow_name: null,
        run_count: 0,
        call_count: 1,
        failed_count: 0,
        total_cost: '0.12',
        failed_sunk_cost: '0',
        total_tokens: 100,
        average_call_cost: '0.12',
      },
    ],
    [
      {
        route_key: 'chat',
        prompt_key: 'support',
        call_count: 3,
        failed_count: 1,
        total_cost: '0.30',
        failed_sunk_cost: '0.10',
        total_tokens: 300,
        average_call_cost: '0.10',
      },
      {
        route_key: null,
        prompt_key: null,
        call_count: 1,
        failed_count: 0,
        total_cost: '0.12',
        failed_sunk_cost: '0',
        total_tokens: 100,
        average_call_cost: '0.12',
      },
    ],
  ];
  let index = 0;
  const queries: CapturedQuery[] = [];
  const prisma = {
    $queryRaw: async (query: CapturedQuery) => {
      queries.push(query);
      return results[index++];
    },
  };
  const service = serviceWith(prisma);
  const summary = await service.summary(
    {
      from: new Date('2026-12-01T00:00:00.000Z'),
      to: new Date('2026-12-02T00:00:00.000Z'),
    },
    tenantContext,
  );

  assert.deepEqual(summary.scope, {
    appId: 'app-a',
    tenantId: 'tenant-a',
  });
  assert.equal(summary.currency, 'UNSPECIFIED');
  assert.equal(summary.currencyMode, 'unspecified');
  assert.match(summary.currencyNote, /currency snapshot/);
  assert.equal(summary.aiEnabled, true);
  assert.equal(summary.metrics.totalCost, 0.42);
  assert.equal(summary.metrics.failedSunkCost, 0.12);
  assert.equal(summary.dailyTrend.length, 2);
  assert.equal(summary.dailyTrend[0].totalCost, 0.42);
  assert.equal(summary.dailyTrend[1].totalCost, 0);
  assert.equal(summary.byProvider[0].sharePercent, 71.4286);
  assert.equal(summary.byProvider[1].sharePercent, 28.5714);
  assert.equal(summary.byModel[0].label, 'openai / gpt-5');
  assert.equal(summary.byModel[0].modality, 'text');
  assert.equal(summary.byModel[0].sharePercent, 71.4286);
  assert.equal(summary.byModality[0].modality, 'text');
  assert.equal(summary.byModality[0].sharePercent, 100);
  assert.equal(summary.byWorkflow[0].workflowName, 'Support Flow');
  assert.equal(summary.byWorkflow[0].attribution, 'workflow');
  assert.equal(summary.byWorkflow[0].runCount, 2);
  assert.equal(summary.byWorkflow[0].sharePercent, 71.4286);
  assert.equal(summary.byWorkflow[1].attribution, 'unattributed');
  assert.equal(summary.byWorkflow[1].sharePercent, 28.5714);
  assert.equal(summary.byRoutePrompt[0].label, 'chat / support');
  assert.equal(summary.byRoutePrompt[0].attribution, 'route_prompt');
  assert.equal(summary.byRoutePrompt[0].sharePercent, 71.4286);
  assert.equal(summary.byRoutePrompt[1].attribution, 'unattributed');
  assert.deepEqual(summary.workflowAttribution, {
    mode: 'source_type_source_id',
    exactScenarioAttribution: false,
    attributedCallCount: 3,
    attributedCost: 0.3,
    attributedCostSharePercent: 71.4286,
    attributedRunCount: 2,
    unattributedCallCount: 1,
    unattributedCost: 0.12,
    unattributedCostSharePercent: 28.5714,
    note: summary.workflowAttribution.note,
  });
  assert.equal(queries.length, 7);
  for (const query of queries) {
    assert.ok(query.values?.includes('app-a'));
    assert.ok(query.values?.includes('tenant-a'));
  }
  assert.ok(
    queries.some((query) => query.sql?.includes('workflow_test_runs')),
  );
  assert.ok(queries.some((query) => query.sql?.includes('LEFT JOIN workflows')));
});

test('provider cost summary returns explicit zeroes for empty datasets', async () => {
  const prisma = {
    $queryRaw: async () => [],
  };
  const service = serviceWith(prisma);
  const summary = await service.summary(
    {
      from: new Date('2026-12-01T00:00:00.000Z'),
      to: new Date('2026-12-02T00:00:00.000Z'),
    },
    tenantContext,
  );

  assert.equal(summary.currency, 'UNSPECIFIED');
  assert.equal(summary.metrics.totalCost, 0);
  assert.equal(summary.metrics.callCount, 0);
  assert.equal(summary.dailyTrend.length, 2);
  assert.equal(summary.dailyTrend[0].totalCost, 0);
  assert.deepEqual(summary.byProvider, []);
  assert.deepEqual(summary.byWorkflow, []);
  assert.equal(summary.workflowAttribution.attributedCost, 0);
  assert.equal(summary.workflowAttribution.unattributedCostSharePercent, 0);
  assert.ok(!JSON.stringify(summary).includes('"USD"'));
});

test('provider cost details stay tenant scoped and expose currency semantics', async () => {
  const queries: CapturedQuery[] = [];
  const prisma = {
    $queryRaw: async (query: CapturedQuery) => {
      queries.push(query);
      if (queries.length === 1) {
        return [
          {
            id: 'call-1',
            created_at: new Date('2026-12-01T10:00:00.000Z'),
            status: 'succeeded',
            provider_key: 'openai',
            model_key: 'gpt-5',
            modality: 'text',
            route_key: 'chat',
            prompt_key: 'support',
            total_tokens: 120,
            cost_amount: '0.0012',
            latency_ms: 210,
          },
        ];
      }
      return [{ total: 1 }];
    },
  };
  const service = serviceWith(prisma);
  const result = await service.details(
    {
      from: new Date('2026-12-01T00:00:00.000Z'),
      to: new Date('2026-12-02T00:00:00.000Z'),
      page: 1,
      pageSize: 20,
    },
    tenantContext,
  );

  assert.equal(result.total, 1);
  assert.equal(result.hasMore, false);
  assert.equal(result.items[0].costAmount, 0.0012);
  assert.equal(result.currency, 'UNSPECIFIED');
  assert.equal(result.currencyMode, 'unspecified');
  assert.equal(result.aiEnabled, true);
  assert.equal(queries.length, 2);
  for (const query of queries) {
    assert.ok(query.values?.includes('app-a'));
    assert.ok(query.values?.includes('tenant-a'));
  }
});

test('analytics return safe empty payloads when OPENMOLE_PROFILE=core', async () => {
  let queries = 0;
  const prisma = {
    $queryRaw: async () => {
      queries += 1;
      return [];
    },
    aiCostRule: {
      findUnique: async () => {
        throw new Error('cost rule lookup should not run when AI is disabled');
      },
    },
  };
  const service = new FinOpsService(
    prisma as never,
    { write: async () => undefined } as never,
    {
      get: (key: string) =>
        key === 'OPENMOLE_PROFILE' ? 'core' : undefined,
    } as never,
  );
  const summary = await service.summary(
    {
      from: new Date('2026-12-01T00:00:00.000Z'),
      to: new Date('2026-12-02T00:00:00.000Z'),
    },
    tenantContext,
  );
  const details = await service.details(
    {
      from: new Date('2026-12-01T00:00:00.000Z'),
      to: new Date('2026-12-02T00:00:00.000Z'),
    },
    tenantContext,
  );
  const rules = await service.listRules({ page: 1, pageSize: 20 }, platformContext);
  const catalog = await service.catalog(platformContext);
  const ruleDetail = await service.rule('rule-a', platformContext);

  assert.equal(summary.aiEnabled, false);
  assert.equal(summary.currency, 'UNSPECIFIED');
  assert.equal(summary.metrics.totalCost, 0);
  assert.deepEqual(summary.byProvider, []);
  assert.deepEqual(summary.byWorkflow, []);
  assert.equal(details.aiEnabled, false);
  assert.deepEqual(details.items, []);
  assert.equal(details.total, 0);
  assert.deepEqual(rules.items, []);
  assert.equal(rules.total, 0);
  assert.deepEqual(catalog, { providers: [], models: [] });
  assert.equal(ruleDetail, null);
  assert.equal(queries, 0);
});

test('analytics return empty when AI Center is disabled for the workspace', async () => {
  let queries = 0;
  const registryCalls: Array<{ moduleId: string; scope: unknown }> = [];
  const prisma = {
    $queryRaw: async () => {
      queries += 1;
      return [];
    },
  };
  const service = new FinOpsService(
    prisma as never,
    { write: async () => undefined } as never,
    { get: (key: string) => (key === 'OPENMOLE_PROFILE' ? 'full' : undefined) } as never,
    {
      isModuleEnabled: async (moduleId: string, scope: unknown) => {
        registryCalls.push({ moduleId, scope });
        return { enabled: false };
      },
    } as never,
  );
  const summary = await service.summary(
    {
      from: new Date('2026-12-01T00:00:00.000Z'),
      to: new Date('2026-12-02T00:00:00.000Z'),
    },
    tenantContext,
  );

  assert.equal(summary.aiEnabled, false);
  assert.equal(summary.metrics.totalCost, 0);
  assert.deepEqual(summary.byModel, []);
  assert.equal(queries, 0);
  assert.deepEqual(registryCalls, [
    {
      moduleId: 'ai-center',
      scope: { appId: 'app-a', tenantId: 'tenant-a' },
    },
  ]);
});

test('cost rules require a platform workspace and are versioned before audit', async () => {
  let createdData: Record<string, unknown> | undefined;
  let audits = 0;
  const prisma = {
    aiProvider: {
      findUnique: async () => ({ id: 'provider-a', providerKey: 'openai' }),
    },
    aiModel: {
      findFirst: async () => ({ id: 'model-a', modelKey: 'gpt-5' }),
    },
    $transaction: async (
      callback: (tx: unknown) => Promise<unknown>,
    ) =>
      callback({
        aiCostRule: {
          aggregate: async () => ({ _max: { version: 4 } }),
          create: async ({ data }: { data: Record<string, unknown> }) => {
            createdData = data;
            return rule({ ...data, version: data.version });
          },
        },
      }),
  };
  const service = serviceWith(prisma, {
    write: async () => {
      audits += 1;
    },
  });

  await assert.rejects(
    service.createRule(
      {
        providerKey: 'openai',
        modelKey: 'gpt-5',
        modality: 'text',
        currency: 'USD',
        inputTokenPricePerMillion: 2.5,
        effectiveFrom: new Date('2027-01-01T00:00:00.000Z'),
      },
      tenantContext,
    ),
    ForbiddenException,
  );

  const created = await service.createRule(
    {
      providerKey: 'openai',
      modelKey: 'gpt-5',
      modality: 'text',
      currency: 'usd',
      inputTokenPricePerMillion: 2.5,
      effectiveFrom: new Date('2027-01-01T00:00:00.000Z'),
    },
    platformContext,
  );
  assert.equal(createdData?.version, 5);
  assert.equal(createdData?.currency, 'USD');
  assert.equal(createdData?.status, 'draft');
  assert.equal(created.status, 'draft');
  assert.equal(audits, 1);
});

test('approving a replacement closes only the prior effective boundary', async () => {
  const draft = rule({
    effectiveFrom: new Date('2027-01-01T00:00:00.000Z'),
  });
  const previous = rule({
    id: 'rule-old',
    version: 1,
    status: 'active',
    effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
    effectiveTo: null,
  });
  const updates: Array<Record<string, unknown>> = [];
  const prisma = {
    $transaction: async (
      callback: (tx: unknown) => Promise<unknown>,
    ) =>
      callback({
        aiCostRule: {
          findUnique: async () => draft,
          findMany: async () => [previous],
          update: async ({
            where,
            data,
          }: {
            where: { id: string };
            data: Record<string, unknown>;
          }) => {
            updates.push({ id: where.id, ...data });
            return { ...draft, ...data, id: where.id };
          },
        },
      }),
  };
  const service = serviceWith(prisma);
  const approved = await service.reviewRule(
    draft.id,
    { decision: 'approve', notes: 'Reviewed' },
    platformContext,
  );

  assert.equal(updates[0].id, 'rule-old');
  assert.equal(
    (updates[0].effectiveTo as Date).toISOString(),
    '2027-01-01T00:00:00.000Z',
  );
  assert.equal(updates[1].id, 'rule-a');
  assert.equal(updates[1].status, 'active');
  assert.equal(approved.status, 'active');
});

test('cost rule writes reject missing prices and inverted effective windows', async () => {
  const service = serviceWith({});
  await assert.rejects(
    service.createRule(
      {
        providerKey: 'openai',
        modelKey: 'gpt-5',
        modality: 'text',
        currency: 'USD',
        effectiveFrom: new Date('2027-01-01T00:00:00.000Z'),
      },
      platformContext,
    ),
    /At least one token or unit price is required/,
  );
  await assert.rejects(
    service.createRule(
      {
        providerKey: 'openai',
        modelKey: 'gpt-5',
        modality: 'text',
        currency: 'USD',
        unitPrice: 1,
        effectiveFrom: new Date('2027-01-02T00:00:00.000Z'),
        effectiveTo: new Date('2027-01-01T00:00:00.000Z'),
      },
      platformContext,
    ),
    /effectiveTo must be after effectiveFrom/,
  );
});

test('FinOps controller separates read, update, and review permissions', () => {
  assert.deepEqual(
    Reflect.getMetadata(
      REQUIRED_PERMISSIONS_KEY,
      FinOpsController.prototype.summary,
    ),
    ['billing.provider_cost.read'],
  );
  assert.deepEqual(
    Reflect.getMetadata(
      REQUIRED_PERMISSIONS_KEY,
      FinOpsController.prototype.createRule,
    ),
    ['billing.provider_cost.update'],
  );
  assert.deepEqual(
    Reflect.getMetadata(
      REQUIRED_PERMISSIONS_KEY,
      FinOpsController.prototype.reviewRule,
    ),
    ['billing.provider_cost.review'],
  );
});
