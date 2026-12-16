import assert from 'node:assert/strict';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import * as bcrypt from 'bcryptjs';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { test } from 'node:test';
import {
  AuthenticatedRequest,
  TenantContext,
} from '../../common/types/authenticated-request';
import { REQUIRED_PERMISSIONS_KEY } from '../../common/decorators/require-permissions.decorator';
import { AiCenterController } from './ai-center.controller';
import { AiCenterService } from './ai-center.service';
import { UpdatePromptMetadataDto } from './dto/ai.dto';

const tenantContext: TenantContext = {
  appId: 'app-a',
  tenantId: 'tenant-a',
  userId: 'user-a',
  isPlatform: false,
  isAppScope: false,
  roleIds: ['role-a'],
};

test('prompt and AI call pagination is opt-in and counts only tenant scoped rows', async () => {
  const captured: Record<string, unknown> = {};
  const rows = [{ id: 'row-a', appId: 'app-a', tenantId: 'tenant-a' }];
  const prisma = {
    prompt: {
      findMany: async (args: { where: unknown }) => {
        captured.promptWhere = args.where;
        return rows;
      },
      count: async (args: { where: unknown }) => {
        captured.promptCountWhere = args.where;
        return 3;
      },
    },
    aiCallLog: {
      findMany: async (args: { where: unknown }) => {
        captured.callWhere = args.where;
        return rows;
      },
      count: async (args: { where: unknown }) => {
        captured.callCountWhere = args.where;
        return 3;
      },
    },
  };
  const service = new AiCenterService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  const defaultList = await service.prompts({}, tenantContext);
  assert.deepEqual(defaultList, rows);
  const prompts = await service.prompts({ page: 3, pageSize: 1, paginated: true }, tenantContext);
  assert.deepEqual(prompts, { items: rows, page: 3, pageSize: 1, total: 3, hasMore: false });
  const calls = await service.callLogs({ page: 1, pageSize: 1, paginated: true }, tenantContext);
  assert.deepEqual(calls, { items: rows, page: 1, pageSize: 1, total: 3, hasMore: true });
  assert.deepEqual(captured.promptWhere, { appId: 'app-a', tenantId: 'tenant-a' });
  assert.deepEqual(captured.promptCountWhere, captured.promptWhere);
  assert.deepEqual(captured.callWhere, { appId: 'app-a', tenantId: 'tenant-a' });
  assert.deepEqual(captured.callCountWhere, captured.callWhere);
});

test('prompt and AI call detail reject records from another tenant', async () => {
  const prisma = {
    prompt: { findUnique: async () => ({ id: 'prompt-b', appId: 'app-a', tenantId: 'tenant-b' }) },
    promptVersion: { findMany: async () => [] },
    aiCallLog: { findUnique: async () => ({ id: 'call-b', appId: 'app-a', tenantId: 'tenant-b' }) },
  };
  const service = new AiCenterService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  await assert.rejects(() => service.promptDetail('prompt-b', tenantContext), ForbiddenException);
  await assert.rejects(() => service.callDetail('call-b', tenantContext), ForbiddenException);
});

test('prompt search and AI call date filters remain tenant scoped', async () => {
  const captured: Record<string, unknown> = {};
  const prisma = {
    prompt: {
      findMany: async (args: { where: unknown }) => {
        captured.promptWhere = args.where;
        return [];
      },
      count: async () => 0,
    },
    aiCallLog: {
      findMany: async (args: { where: unknown }) => {
        captured.callWhere = args.where;
        return [];
      },
      count: async () => 0,
    },
  };
  const service = new AiCenterService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  await service.prompts(
    { search: 'welcome', paginated: true, page: 1, pageSize: 20 },
    tenantContext,
  );
  await service.callLogs(
    { from: '2026-12-01', to: '2026-12-02', paginated: true, page: 1, pageSize: 20 },
    tenantContext,
  );

  assert.deepEqual(captured.promptWhere, {
    appId: 'app-a',
    tenantId: 'tenant-a',
    OR: [
      { promptKey: { contains: 'welcome', mode: 'insensitive' } },
      { name: { contains: 'welcome', mode: 'insensitive' } },
      { description: { contains: 'welcome', mode: 'insensitive' } },
    ],
  });
  assert.deepEqual(captured.callWhere, {
    appId: 'app-a',
    tenantId: 'tenant-a',
    createdAt: {
      gte: new Date('2026-12-01'),
      lt: new Date('2026-12-03'),
    },
  });
});

test('AI monitor summary calculates P95 and exposes stable dashboard aliases', async () => {
  const prisma = {
    aiCallLog: {
      findMany: async () => [
        { id: 'call-1', status: 'succeeded', latencyMs: 100, costAmount: 0.01, totalTokens: 10, createdAt: new Date('2026-12-01T00:00:00Z') },
        { id: 'call-2', status: 'succeeded', latencyMs: 200, costAmount: 0.02, totalTokens: 20, createdAt: new Date('2026-12-01T00:01:00Z') },
        { id: 'call-3', status: 'failed', latencyMs: 300, costAmount: 0.03, totalTokens: 30, createdAt: new Date('2026-12-01T00:02:00Z') },
      ],
    },
    usageLedger: { findMany: async () => [] },
    aiModelRoute: { findMany: async () => [] },
  };
  const service = new AiCenterService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const summary = await service.monitorSummary(
    { from: '2026-12-01', to: '2026-12-01' },
    tenantContext,
  );

  assert.equal(summary.p95DurationMs, 300);
  assert.equal(summary.failures, 1);
  assert.equal(summary.metrics.total, 3);
  assert.equal(summary.metrics.p95DurationMs, 300);
  assert.equal(summary.cost, 0.06);
  assert.equal(summary.reconciliationAnomalies, 3);
});

test('AI monitor summary uses database aggregation and only loads bounded detail rows', async () => {
  let rawCall = 0;
  const recentFailureQuery: Record<string, unknown>[] = [];
  const prisma = {
    $queryRaw: async () => {
      rawCall += 1;
      if (rawCall === 1) {
        return [
          {
            total: 100,
            success: 95,
            failed: 5,
            rejected: 1,
            timeoutCount: 1,
            errorCount: 3,
            fallbackCount: 2,
            latencySum: 10_000,
            latencyCount: 100,
            totalTokens: 50_000,
            totalCostAmount: 1.25,
            p95DurationMs: 180,
          },
        ];
      }
      return [
        {
          matchedCount: 94,
          failedWithCostOrUsageCount: 1,
          succeededMissingLedgerCount: 1,
          totalDiscrepancyCost: 0.02,
          anomalies: [
            {
              aiCallLogId: 'call-failed',
              usageLedgerId: null,
              issueType: 'failed_call_charged',
              callStatus: 'failed',
              providerKey: 'mock',
              modelKey: 'chat',
              routeKey: 'chat',
              callCostAmount: 0.02,
              ledgerQuantity: 0,
              ledgerChargeAmount: 0,
              createdAt: '2026-12-14T00:00:00.000Z',
              message: 'Non-succeeded AI call still recorded cost or usage',
            },
          ],
        },
      ];
    },
    aiModelRoute: { findMany: async () => [] },
    aiModel: { findMany: async () => [] },
    aiCallLog: {
      findMany: async (args: Record<string, unknown>) => {
        recentFailureQuery.push(args);
        return [];
      },
    },
    aiCallOperation: {
      findMany: async () => [
        {
          aiCallLogId: 'call-failed',
          reviewStatus: 'resolved',
        },
      ],
    },
  };
  const service = new AiCenterService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  const summary = await service.monitorSummary({ days: 90 }, tenantContext);

  assert.equal(rawCall, 2);
  assert.equal(summary.metrics.total, 100);
  assert.equal(summary.metrics.avgLatencyMs, 100);
  assert.equal(summary.reconciliationAnomalies, 2);
  assert.equal(
    (summary.reconciliation.anomalies[0] as { reviewStatus?: string })
      .reviewStatus,
    'resolved',
  );
  assert.equal(recentFailureQuery.length, 1);
  assert.equal(recentFailureQuery[0]?.take, 10);
  const where = recentFailureQuery[0]?.where as {
    appId: string;
    tenantId: string;
    status: { not: string };
    createdAt: { gte: Date };
  };
  assert.equal(where.appId, 'app-a');
  assert.equal(where.tenantId, 'tenant-a');
  assert.deepEqual(where.status, { not: 'succeeded' });
  assert.ok(where.createdAt.gte instanceof Date);
});

test('AI call detail redacts error text and returns only matching usage ledger fields', async () => {
  const prisma = {
    aiCallLog: {
      findUnique: async () => ({
        id: 'call-a', appId: 'app-a', tenantId: 'tenant-a', status: 'failed',
        errorMessage: 'provider failed with Bearer abcdef123456 and api_key=supersecret',
      }),
    },
    usageLedger: {
      findMany: async (args: { where: unknown; select: unknown }) => {
        assert.deepEqual(args.where, {
          appId: 'app-a', tenantId: 'tenant-a', sourceType: 'ai_call', sourceId: 'call-a',
        });
        assert.deepEqual(args.select, {
          id: true, featureKey: true, metric: true, quantity: true,
          costAmount: true, chargeAmount: true, occurredAt: true,
        });
        return [{ id: 'ledger-a', quantity: 1 }];
      },
    },
  };
  const service = new AiCenterService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const detail = await service.callDetail('call-a', tenantContext);
  assert.match(detail.errorMessage ?? '', /Bearer \[REDACTED\]/);
  assert.match(detail.errorMessage ?? '', /api_key=\[REDACTED\]/);
  assert.doesNotMatch(detail.errorMessage ?? '', /abcdef123456|supersecret/);
  assert.deepEqual(detail.usageLedger, [{ id: 'ledger-a', quantity: 1 }]);
  assert.equal('rawPayload' in detail, false);
});

test('prompt test-run defaults to local preview and has a dedicated permission', async () => {
  const prisma = {
    prompt: { findUnique: async () => ({ id: 'prompt-a', appId: 'app-a', tenantId: 'tenant-a', promptKey: 'welcome' }) },
    aiModelRoute: { findMany: async () => { throw new Error('provider route must not be resolved'); } },
  };
  const adapter = {
    resolveSecretStatus: () => { throw new Error('provider secret must not be inspected'); },
    callOpenAiCompatible: async () => { throw new Error('provider must not be called'); },
  };
  const service = new AiCenterService(
    prisma as never,
    {} as never,
    adapter as never,
    {} as never,
    {} as never,
  );
  const preview = await service.testRunPrompt('prompt-a', { content: 'Hello {{name}}', variables: { name: 'Ada' } }, tenantContext);
  assert.equal(preview.mode, 'dry_run');
  assert.equal(preview.renderedPrompt, 'Hello Ada');
  const noRoute = await service.testRunPrompt('prompt-a', { content: 'Hello', dryRun: false }, tenantContext);
  assert.equal(noRoute.mode, 'dry_run');
  assert.deepEqual(Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, AiCenterController.prototype.testRunPrompt), ['ai.prompt.test-run']);
});

test('prompt metadata exposes safe defaults for legacy rows and new prompts', async () => {
  const createdPayloads: Array<Record<string, unknown>> = [];
  const prisma = {
    prompt: {
      findUnique: async () => ({
        id: 'prompt-legacy',
        appId: 'app-a',
        tenantId: 'tenant-a',
        promptKey: 'legacy.prompt',
        name: 'Legacy Prompt',
      }),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        createdPayloads.push(data);
        return { id: 'prompt-new', ...data };
      },
    },
    promptVersion: { findMany: async () => [] },
    app: { findUnique: async () => ({ id: 'app-a' }) },
    tenant: { findUnique: async () => ({ id: 'tenant-a', appId: 'app-a' }) },
  };
  const service = new AiCenterService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  const detail = await service.promptDetail('prompt-legacy', tenantContext);
  assert.equal(detail.prompt.category, 'general');
  assert.deepEqual(detail.prompt.tags, []);
  assert.deepEqual(detail.prompt.applicableScenarioKeys, []);
  assert.deepEqual(detail.prompt.contextPolicy, {
    privateKnowledge: false,
    publicKnowledge: false,
    structuredAssets: false,
    runtimeParameters: false,
  });

  const created = await service.createPrompt(
    { promptKey: 'new.prompt', name: 'New Prompt' },
    tenantContext,
  );
  assert.equal(createdPayloads[0]?.category, 'general');
  assert.deepEqual(createdPayloads[0]?.tags, []);
  assert.deepEqual(createdPayloads[0]?.applicableScenarioKeys, []);
  assert.deepEqual(createdPayloads[0]?.contextPolicy, {
    privateKnowledge: false,
    publicKnowledge: false,
    structuredAssets: false,
    runtimeParameters: false,
  });
  assert.equal(created.category, 'general');
  assert.deepEqual(created.contextPolicy, createdPayloads[0]?.contextPolicy);
});

test('prompt metadata filters stay tenant scoped and preserve search pagination', async () => {
  const captured: { where?: Record<string, unknown> } = {};
  const prisma = {
    prompt: {
      findMany: async (args: { where: Record<string, unknown> }) => {
        captured.where = args.where;
        return [];
      },
      count: async () => 0,
    },
  };
  const service = new AiCenterService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  const page = await service.prompts(
    {
      category: ' Customer-Service ',
      tag: ' VIP ',
      scenarioKey: 'support.answer',
      search: 'welcome',
      page: 2,
      pageSize: 5,
      paginated: true,
    },
    tenantContext,
  );

  assert.deepEqual(captured.where, {
    appId: 'app-a',
    tenantId: 'tenant-a',
    category: 'customer-service',
    tags: { has: 'vip' },
    applicableScenarioKeys: { has: 'support.answer' },
    OR: [
      { promptKey: { contains: 'welcome', mode: 'insensitive' } },
      { name: { contains: 'welcome', mode: 'insensitive' } },
      { description: { contains: 'welcome', mode: 'insensitive' } },
    ],
  });
  assert.deepEqual(page, {
    items: [],
    page: 2,
    pageSize: 5,
    total: 0,
    hasMore: false,
  });

  await service.prompts(
    { category: '  ', tag: '', scenarioKey: ' ' },
    tenantContext,
  );
  assert.deepEqual(captured.where, {
    appId: 'app-a',
    tenantId: 'tenant-a',
  });
});

test('prompt metadata updates normalize, deduplicate, merge policy, and enforce tenant scope', async () => {
  let updateCalls = 0;
  let updateData: Record<string, unknown> | undefined;
  const currentPrompt = {
    id: 'prompt-a',
    appId: 'app-a',
    tenantId: 'tenant-a',
    promptKey: 'support.answer',
    name: 'Support',
    category: 'general',
    tags: [],
    applicableScenarioKeys: [],
    contextPolicy: {
      privateKnowledge: true,
      maxContextTokens: 2048,
      strategy: 'balanced',
    },
  };
  const prisma = {
    prompt: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === 'prompt-a'
          ? currentPrompt
          : {
              id: 'prompt-b',
              appId: 'app-a',
              tenantId: 'tenant-b',
              promptKey: 'other.prompt',
              name: 'Other',
            },
      update: async ({ data }: { data: Record<string, unknown> }) => {
        updateCalls += 1;
        updateData = data;
        return { ...currentPrompt, ...data };
      },
    },
  };
  const service = new AiCenterService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  const updated = await service.updatePromptMetadata(
    'prompt-a',
    {
      category: ' Customer-Service ',
      tags: [' VIP ', 'vip', ' FAQ '],
      applicableScenarioKeys: ['support.answer', 'support.answer'],
      contextPolicy: {
        publicKnowledge: true,
        structuredAssets: true,
        runtimeParameters: false,
        maxContextTokens: null,
      },
    },
    tenantContext,
  );

  assert.equal(updated.category, 'customer-service');
  assert.deepEqual(updated.tags, ['vip', 'faq']);
  assert.deepEqual(updated.applicableScenarioKeys, ['support.answer']);
  assert.deepEqual(updateData?.contextPolicy, {
    privateKnowledge: true,
    publicKnowledge: true,
    structuredAssets: true,
    runtimeParameters: false,
    strategy: 'balanced',
  });

  await assert.rejects(
    () =>
      service.updatePromptMetadata(
        'prompt-b',
        { tags: ['outside'] },
        tenantContext,
      ),
    ForbiddenException,
  );
  assert.equal(updateCalls, 1);
});

test('prompt metadata validation rejects unsafe policy fields and invalid collections', async () => {
  let updateCalls = 0;
  const prisma = {
    prompt: {
      findUnique: async () => ({
        id: 'prompt-a',
        appId: 'app-a',
        tenantId: 'tenant-a',
        promptKey: 'support.answer',
        name: 'Support',
      }),
      update: async () => {
        updateCalls += 1;
        return {};
      },
    },
  };
  const service = new AiCenterService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  const invalidPayloads = [
    { contextPolicy: { privateKnowledge: 'true' } },
    { contextPolicy: { privateKnowledge: true, arbitrary: 'value' } },
    { contextPolicy: { maxContextTokens: 0 } },
    { contextPolicy: { maxContextTokens: 2048.5 } },
    { contextPolicy: { maxContextTokens: 200_000 } },
    { contextPolicy: { strategy: 'arbitrary' } },
    { contextPolicy: [] },
    { tags: Array.from({ length: 21 }, (_, index) => `tag-${index}`) },
    { tags: ['x'.repeat(41)] },
    { tags: ['valid', 42] },
    { applicableScenarioKeys: ['bad key'] },
    {
      applicableScenarioKeys: Array.from(
        { length: 21 },
        (_, index) => `scenario.${index}`,
      ),
    },
  ];

  for (const payload of invalidPayloads) {
    await assert.rejects(
      () =>
        service.updatePromptMetadata(
          'prompt-a',
          payload as never,
          tenantContext,
        ),
      BadRequestException,
    );
  }
  await assert.rejects(
    () => service.updatePromptMetadata('prompt-a', {}, tenantContext),
    BadRequestException,
  );
  assert.equal(updateCalls, 0);
});

test('prompt metadata DTO and controller expose update permission and strict schema', async () => {
  assert.deepEqual(
    Reflect.getMetadata(
      REQUIRED_PERMISSIONS_KEY,
      AiCenterController.prototype.updatePromptMetadata,
    ),
    ['ai.prompt.update'],
  );
  assert.deepEqual(
    Reflect.getMetadata(
      PATH_METADATA,
      AiCenterController.prototype.updatePromptMetadata,
    ),
    ['admin/v1/prompts/:id/metadata', 'admin/v1/prompts/:id'],
  );

  const valid = plainToInstance(UpdatePromptMetadataDto, {
    category: 'customer-service',
    tags: ['vip'],
    applicableScenarioKeys: ['support.answer'],
    contextPolicy: { privateKnowledge: true },
  });
  assert.deepEqual(await validate(valid), []);

  const invalid = plainToInstance(UpdatePromptMetadataDto, {
    tags: Array.from({ length: 21 }, (_, index) => `tag-${index}`),
    applicableScenarioKeys: ['bad key'],
    contextPolicy: [],
  });
  const errors = await validate(invalid);
  assert.ok(errors.some((error) => error.property === 'tags'));
  assert.ok(errors.some((error) => error.property === 'applicableScenarioKeys'));
  assert.ok(errors.some((error) => error.property === 'contextPolicy'));
});

test('open chat and generate authenticate against the AI Center module before quota use', async () => {
  const rawApiKey = 'sk_ai_endpoint_test_key_123456';
  const request = {
    headers: {
      'x-api-key': rawApiKey,
      'idempotency-key': 'ai-open-idempotency-001',
    },
    method: 'POST',
  } as AuthenticatedRequest;
  const moduleCalls: unknown[] = [];
  const prisma = {
    apiKey: {
      findMany: async () => [
        {
          id: 'key-ai',
          appId: 'app-a',
          tenantId: 'tenant-a',
          name: 'AI key',
          keyHash: bcrypt.hashSync(rawApiKey, 4),
          keyPrefix: rawApiKey.slice(0, 10),
          scopes: ['ai:chat', 'ai:generate'],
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
  const usage = {
    beginOperation: async () => {
      throw new Error('auth passed');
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
  const service = new AiCenterService(
    prisma as never,
    usage as never,
    {} as never,
    {} as never,
    moduleRegistry as never,
  );
  const controller = new AiCenterController(service);

  await assert.rejects(() => controller.chat({}, request), /auth passed/);
  await assert.rejects(() => controller.generate({}, request), /auth passed/);
  assert.deepEqual(moduleCalls, [
    {
      moduleId: 'ai-center',
      scope: { appId: 'app-a', tenantId: 'tenant-a' },
    },
    {
      moduleId: 'ai-center',
      scope: { appId: 'app-a', tenantId: 'tenant-a' },
    },
  ]);
});

test('AI call filters are intersected with tenant scope and list errors are redacted', async () => {
  const captured: Record<string, unknown> = {};
  const prisma = {
    aiCallLog: {
      findMany: async (args: { where: unknown }) => {
        captured.where = args.where;
        return [
          {
            id: 'call-a',
            appId: 'app-a',
            tenantId: 'tenant-a',
            errorMessage: 'provider failed with Bearer abcdef123456 and api_key=supersecret',
          },
        ];
      },
      count: async () => 1,
    },
  };
  const service = new AiCenterService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const result = await service.callLogs(
    {
      appId: 'app-b',
      tenantId: 'tenant-b',
      status: 'failed',
      providerKey: 'openai',
      modelKey: 'gpt-4.1-mini',
      routeKey: 'support-chat',
      promptKey: 'support.answer',
      sourceType: 'workflow_test_run',
      sourceId: 'run-1',
      paginated: true,
      page: 1,
      pageSize: 20,
    },
    tenantContext,
  );

  assert.deepEqual(captured.where, {
    appId: 'app-a',
    tenantId: 'tenant-a',
    status: 'failed',
    providerKey: 'openai',
    modelKey: 'gpt-4.1-mini',
    routeKey: 'support-chat',
    promptKey: 'support.answer',
    sourceType: 'workflow_test_run',
    sourceId: 'run-1',
  });
  assert.match(
    String((result as { items: Array<{ errorMessage?: string }> }).items[0]?.errorMessage),
    /Bearer \[REDACTED\]/,
  );
  assert.doesNotMatch(
    JSON.stringify(result),
    /abcdef123456|supersecret/,
  );
});

test('platform staff may narrow tenant filters within scope but cannot escape a bound tenant', async () => {
  const captured: unknown[] = [];
  const prisma = {
    aiCallLog: {
      findMany: async (args: { where: unknown }) => {
        captured.push(args.where);
        return [];
      },
      count: async () => 0,
    },
  };
  const service = new AiCenterService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const appWidePlatformContext: TenantContext = {
    appId: 'app-a',
    tenantId: null,
    userId: 'operator-a',
    isPlatform: true,
    isSuperAdmin: false,
    roleIds: ['role-operator'],
  };
  await service.callLogs(
    { tenantId: 'tenant-b', paginated: true, page: 1, pageSize: 20 },
    appWidePlatformContext,
  );
  assert.deepEqual(captured[0], {
    appId: 'app-a',
    tenantId: 'tenant-b',
  });

  const boundPlatformContext: TenantContext = {
    ...appWidePlatformContext,
    tenantId: 'tenant-a',
  };
  await assert.rejects(
    () =>
      service.callLogs(
        { tenantId: 'tenant-b', paginated: true, page: 1, pageSize: 20 },
        boundPlatformContext,
      ),
    ForbiddenException,
  );

  const superAdminContext: TenantContext = {
    ...appWidePlatformContext,
    tenantId: 'tenant-a',
    isSuperAdmin: true,
  };
  await service.callLogs(
    { tenantId: 'tenant-b', paginated: true, page: 1, pageSize: 20 },
    superAdminContext,
  );
  assert.deepEqual(captured[1], {
    appId: 'app-a',
    tenantId: 'tenant-b',
  });
});

test('AI monitor summary applies the same filters to SQL aggregation and recent failures', async () => {
  const rawQueries: Array<{ values?: unknown[] }> = [];
  const recentFailureQueries: Array<Record<string, unknown>> = [];
  const prisma = {
    $queryRaw: async (query: { values?: unknown[] }) => {
      rawQueries.push(query);
      if (rawQueries.length === 1) {
        return [
          {
            total: 4,
            success: 1,
            failed: 3,
            rejected: 0,
            timeoutCount: 1,
            errorCount: 2,
            fallbackCount: 1,
            latencySum: 400,
            latencyCount: 4,
            totalTokens: 500,
            totalCostAmount: 0.02,
            p95DurationMs: 180,
          },
        ];
      }
      return [
        {
          matchedCount: 1,
          failedWithCostOrUsageCount: 1,
          succeededMissingLedgerCount: 0,
          totalDiscrepancyCost: 0.01,
          anomalies: [],
        },
      ];
    },
    aiModelRoute: { findMany: async () => [] },
    aiModel: { findMany: async () => [] },
    aiCallLog: {
      findMany: async (args: Record<string, unknown>) => {
        recentFailureQueries.push(args);
        return [];
      },
    },
  };
  const service = new AiCenterService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  await service.monitorSummary(
    {
      status: 'failed',
      providerKey: 'openai',
      modelKey: 'gpt-4.1-mini',
      routeKey: 'support-chat',
      promptKey: 'support.answer',
      sourceType: 'workflow_test_run',
      sourceId: 'run-1',
    },
    tenantContext,
  );

  assert.equal(rawQueries.length, 2);
  for (const query of rawQueries) {
    const values = query.values ?? [];
    assert.ok(values.includes('app-a'));
    assert.ok(values.includes('tenant-a'));
    assert.ok(values.includes('failed'));
    assert.ok(values.includes('openai'));
    assert.ok(values.includes('gpt-4.1-mini'));
    assert.ok(values.includes('support-chat'));
    assert.ok(values.includes('support.answer'));
    assert.ok(values.includes('workflow_test_run'));
    assert.ok(values.includes('run-1'));
  }
  assert.deepEqual(recentFailureQueries[0]?.where, {
    appId: 'app-a',
    tenantId: 'tenant-a',
    status: 'failed',
    providerKey: 'openai',
    modelKey: 'gpt-4.1-mini',
    routeKey: 'support-chat',
    promptKey: 'support.answer',
    sourceType: 'workflow_test_run',
    sourceId: 'run-1',
  });
});

test('AI call detail adds classification, usage reconciliation, and a redacted diagnostic timeline', async () => {
  const now = new Date('2026-12-15T08:00:00.000Z');
  const operationWhere: unknown[] = [];
  const prisma = {
    aiCallLog: {
      findUnique: async () => ({
        id: 'call-a',
        appId: 'app-a',
        tenantId: 'tenant-a',
        status: 'failed',
        costAmount: 0.01,
        errorMessage: 'provider timed out with Bearer abcdef123456',
        createdAt: now,
      }),
    },
    usageLedger: {
      findMany: async () => [
        {
          id: 'ledger-a',
          featureKey: 'ai.chat',
          metric: 'count',
          quantity: 1,
          costAmount: 0.01,
          chargeAmount: 1,
          occurredAt: new Date('2026-12-15T08:00:01.000Z'),
        },
      ],
    },
    aiCallOperation: {
      findMany: async (args: { where: unknown; take: number }) => {
        operationWhere.push(args.where);
        assert.equal(args.take, 50);
        return [
          {
            id: 'op-a',
            type: 'note',
            status: 'succeeded',
            reviewStatus: 'investigating',
            note: 'api_key=supersecret 已核查',
            errorMessage: null,
            createdAt: new Date('2026-12-15T08:01:00.000Z'),
            completedAt: new Date('2026-12-15T08:01:00.000Z'),
          },
        ];
      },
    },
  };
  const service = new AiCenterService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  const detail = await service.callDetail('call-a', tenantContext);

  assert.equal(detail.errorClassification, 'timeout');
  assert.equal(detail.usageReconciled, false);
  assert.equal(detail.usageStatus, 'mismatch');
  assert.deepEqual(operationWhere[0], {
    aiCallLogId: 'call-a',
    appId: 'app-a',
    tenantId: 'tenant-a',
  });
  const timeline = detail.diagnosticTimeline as Array<{
    type: string;
    detail?: string | null;
  }>;
  assert.ok(timeline.some((event) => event.type === 'created'));
  assert.ok(timeline.some((event) => event.type === 'error'));
  assert.ok(timeline.some((event) => event.type === 'note'));
  assert.ok(timeline.some((event) => event.type === 'usage'));
  assert.doesNotMatch(JSON.stringify(detail), /abcdef123456|supersecret/);
});
