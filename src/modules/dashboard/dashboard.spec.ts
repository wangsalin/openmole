import assert from 'node:assert/strict';
import { ForbiddenException } from '@nestjs/common';
import { test } from 'node:test';
import { TenantContext } from '../../common/types/authenticated-request';
import {
  countHighFailureProviders,
  DashboardService,
} from './dashboard.service';

const tenantCtx: TenantContext = {
  appId: 'app-1',
  tenantId: 'tenant-1',
  userId: 'user-1',
  isPlatform: false,
  isAppScope: false,
  roleIds: ['role-1'],
};

const appAdminCtx: TenantContext = {
  appId: 'app-1',
  tenantId: null,
  userId: 'user-app',
  isPlatform: false,
  isAppScope: true,
  roleIds: ['role-app'],
};

const superAdminCtx: TenantContext = {
  appId: 'app-1',
  tenantId: null,
  userId: 'user-sa',
  isPlatform: true,
  isSuperAdmin: true,
  isAppScope: false,
  roleIds: ['role-sa'],
};

function makeDashboardFixture(
  profile: 'full' | 'core' = 'full',
  moduleRegistry?: {
    isModuleEnabled: (
      moduleId: string,
      scope: { appId?: string; tenantId?: string },
    ) => Promise<{ enabled: boolean }>;
  },
  extraAiLogs: Array<{
    id: string;
    appId: string;
    tenantId: string;
    providerKey: string;
    modelKey: string;
    routeKey: string;
    status: string;
    errorMessage: string | null;
    costAmount: number;
    createdAt: Date;
  }> = [],
) {
  const now = new Date();
  const minutesAgo = (m: number) => new Date(now.getTime() - m * 60 * 1000);
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 60 * 60 * 1000);
  const daysFromNow = (d: number) => new Date(now.getTime() + d * 24 * 60 * 60 * 1000);

  const tenants = [
    {
      id: 'tenant-1',
      appId: 'app-1',
      status: 'active',
      deletedAt: null,
      expiredAt: daysFromNow(4),
    },
    {
      id: 'tenant-2',
      appId: 'app-1',
      status: 'active',
      deletedAt: null,
      expiredAt: daysFromNow(30),
    },
    {
      id: 'tenant-3',
      appId: 'app-2',
      status: 'active',
      deletedAt: null,
      expiredAt: daysFromNow(40),
    },
  ];
  const orders = [
    { id: 'o-1', appId: 'app-1', tenantId: 'tenant-1', amount: 12.5, status: 'paid', paidAt: minutesAgo(20), createdAt: minutesAgo(20) },
    { id: 'o-2', appId: 'app-1', tenantId: 'tenant-1', amount: 99, status: 'pending', paidAt: null, createdAt: minutesAgo(30) },
    { id: 'o-3', appId: 'app-1', tenantId: 'tenant-2', amount: 50, status: 'paid', paidAt: minutesAgo(15), createdAt: minutesAgo(15) },
    { id: 'o-4', appId: 'app-2', tenantId: 'tenant-3', amount: 25, status: 'paid', paidAt: minutesAgo(10), createdAt: minutesAgo(10) },
  ];
  const tasks = [
    { id: 'tk-1', appId: 'app-1', tenantId: 'tenant-1', taskType: 'knowledge.reindex', status: 'pending', errorMessage: null, payload: null, result: null, createdAt: minutesAgo(50) },
    { id: 'tk-2', appId: 'app-1', tenantId: 'tenant-1', taskType: 'knowledge.parse', status: 'failed', errorMessage: 'PDF parse timeout', payload: { requestId: 'req-task-1' }, result: null, createdAt: minutesAgo(5) },
    { id: 'tk-3', appId: 'app-1', tenantId: 'tenant-2', taskType: 'billing.sync', status: 'failed', errorMessage: 'Gateway 502', payload: null, result: { requestId: 'req-task-2' }, createdAt: minutesAgo(40) },
  ];
  const aiLogs = [
    { id: 'ai-1', appId: 'app-1', tenantId: 'tenant-1', providerKey: 'openai', modelKey: 'gpt-4o', routeKey: 'chat', status: 'succeeded', errorMessage: null, costAmount: 0.01, createdAt: minutesAgo(45) },
    { id: 'ai-2', appId: 'app-1', tenantId: 'tenant-1', providerKey: 'openai', modelKey: 'gpt-4o', routeKey: 'chat', status: 'failed', errorMessage: 'Upstream 503', costAmount: 0.02, createdAt: minutesAgo(10) },
    { id: 'ai-3', appId: 'app-1', tenantId: 'tenant-1', providerKey: 'openai', modelKey: 'gpt-4o', routeKey: 'chat', status: 'failed', errorMessage: 'Old failure', costAmount: 0.04, createdAt: hoursAgo(48) },
    { id: 'ai-4', appId: 'app-1', tenantId: 'tenant-2', providerKey: 'anthropic', modelKey: 'claude', routeKey: 'chat', status: 'rejected', errorMessage: 'quota_exceeded', costAmount: 0.03, createdAt: minutesAgo(8) },
    ...extraAiLogs,
  ];
  const subscriptions = [
    { id: 'sub-1', appId: 'app-1', tenantId: 'tenant-1', status: 'active', endAt: daysFromNow(3) },
    { id: 'sub-2', appId: 'app-1', tenantId: 'tenant-1', status: 'active', endAt: daysFromNow(20) },
    { id: 'sub-3', appId: 'app-1', tenantId: 'tenant-2', status: 'trialing', endAt: daysFromNow(5) },
  ];
  const webhooks = [
    { id: 'wh-1', appId: 'app-1', tenantId: 'tenant-1' },
    { id: 'wh-2', appId: 'app-1', tenantId: 'tenant-2' },
  ];
  const webhookDeliveries = [
    { id: 'wd-1', webhookId: 'wh-1', status: 'failed' },
    { id: 'wd-2', webhookId: 'wh-1', status: 'succeeded' },
    { id: 'wd-3', webhookId: 'wh-2', status: 'failed' },
  ];
  const workflows = [
    {
      id: 'workflow-1',
      appId: 'app-1',
      tenantId: 'tenant-1',
      status: 'published',
    },
    {
      id: 'workflow-2',
      appId: 'app-1',
      tenantId: 'tenant-2',
      status: 'disabled',
    },
    {
      id: 'workflow-3',
      appId: 'app-2',
      tenantId: 'tenant-3',
      status: 'disabled',
    },
  ];
  const workflowRuns = [
    {
      id: 'workflow-run-1',
      workflowId: 'workflow-1',
      status: 'succeeded',
      createdAt: minutesAgo(30),
    },
    {
      id: 'workflow-run-2',
      workflowId: 'workflow-1',
      status: 'failed',
      createdAt: minutesAgo(15),
    },
    {
      id: 'workflow-run-3',
      workflowId: 'workflow-2',
      status: 'succeeded',
      createdAt: minutesAgo(5),
    },
  ];
  const wallets = [
    {
      id: 'wallet-1',
      appId: 'app-1',
      tenantId: 'tenant-1',
      balance: 80,
      reservedBalance: 50,
      lowBalanceThreshold: 100,
    },
    {
      id: 'wallet-2',
      appId: 'app-1',
      tenantId: 'tenant-2',
      balance: 500,
      reservedBalance: 0,
      lowBalanceThreshold: 100,
    },
    {
      id: 'wallet-orphan',
      appId: 'app-1',
      tenantId: 'tenant-archived',
      balance: 0,
      reservedBalance: 0,
      lowBalanceThreshold: 100,
    },
    {
      id: 'wallet-3',
      appId: 'app-2',
      tenantId: 'tenant-3',
      balance: 10,
      reservedBalance: 0,
      lowBalanceThreshold: 100,
    },
  ];
  const verifications = [
    { id: 'verification-1', appId: 'app-1', tenantId: 'tenant-1', status: 'pending' },
    { id: 'verification-2', appId: 'app-1', tenantId: 'tenant-2', status: 'approved' },
    { id: 'verification-3', appId: 'app-2', tenantId: 'tenant-3', status: 'pending' },
  ];
  const supportTickets = [
    { id: 'ticket-1', appId: 'app-1', tenantId: 'tenant-1', status: 'open' },
    { id: 'ticket-2', appId: 'app-1', tenantId: 'tenant-2', status: 'in_progress' },
    { id: 'ticket-3', appId: 'app-2', tenantId: 'tenant-3', status: 'closed' },
  ];

  let aiLogQueries = 0;

  const matchesScope = (
    item: { appId?: string | null; tenantId?: string | null },
    where: { appId?: string; tenantId?: string },
  ) =>
    (!where.appId || item.appId === where.appId) &&
    (!where.tenantId || item.tenantId === where.tenantId);

  const matchesStatus = (status: string, filter: unknown) => {
    if (!filter) return true;
    if (typeof filter === 'string') return status === filter;
    if (typeof filter === 'object' && filter !== null && 'in' in filter) {
      return (filter as { in: string[] }).in.includes(status);
    }
    return true;
  };

  const matchesDate = (
    value: Date,
    filter?: { gte?: Date; lte?: Date },
  ) => {
    if (!filter) return true;
    if (filter.gte && value < filter.gte) return false;
    if (filter.lte && value > filter.lte) return false;
    return true;
  };

  const prisma = {
    tenant: {
      count: async ({ where }: { where: { appId?: string; id?: string } }) =>
        tenants.filter(
          (t) =>
            (!where.appId || t.appId === where.appId) &&
            (!where.id || t.id === where.id),
        ).length,
      findMany: async ({
        where,
      }: {
        where: {
          appId?: string;
          id?: string;
          tenantId?: string;
          status?: string;
          deletedAt?: null;
        };
      }) =>
        tenants.filter(
          (tenant) =>
            (!where.appId || tenant.appId === where.appId) &&
            (!where.id || tenant.id === where.id) &&
            (!where.tenantId || tenant.id === where.tenantId) &&
            matchesStatus(tenant.status, where.status) &&
            (where.deletedAt !== null || tenant.deletedAt === null),
        ),
    },
    tenantWallet: {
      findMany: async ({
        where,
      }: {
        where: { appId?: string; tenantId?: string };
      }) => wallets.filter((wallet) => matchesScope(wallet, where)),
    },
    tenantVerification: {
      count: async ({
        where,
      }: {
        where: {
          appId?: string;
          tenantId?: string;
          status?: string;
        };
      }) =>
        verifications.filter(
          (verification) =>
            matchesScope(verification, where) &&
            matchesStatus(verification.status, where.status),
        ).length,
    },
    supportTicket: {
      count: async ({
        where,
      }: {
        where: {
          appId?: string;
          tenantId?: string;
          status?: unknown;
        };
      }) =>
        supportTickets.filter(
          (ticket) =>
            matchesScope(ticket, where) &&
            matchesStatus(ticket.status, where.status),
        ).length,
    },
    order: {
      count: async ({ where }: { where: { appId?: string; tenantId?: string } }) =>
        orders.filter((o) => matchesScope(o, where)).length,
      findMany: async ({
        where,
      }: {
        where: {
          appId?: string;
          tenantId?: string;
          status?: string;
          createdAt?: { gte?: Date };
          paidAt?: { gte?: Date };
        };
      }) =>
        orders.filter(
          (o) =>
            matchesScope(o, where) &&
            matchesStatus(o.status, where.status) &&
            matchesDate(o.createdAt, where.createdAt) &&
            (!where.paidAt ||
              (o.paidAt !== null &&
                matchesDate(o.paidAt as Date, where.paidAt))),
        ),
    },
    task: {
      count: async ({
        where,
      }: {
        where: { appId?: string; tenantId?: string; status?: string };
      }) =>
        tasks.filter(
          (t) => matchesScope(t, where) && matchesStatus(t.status, where.status),
        ).length,
      findMany: async ({
        where,
        take,
      }: {
        where: {
          appId?: string;
          tenantId?: string;
          status?: string;
          createdAt?: { gte?: Date };
        };
        take?: number;
      }) =>
        tasks
          .filter(
            (t) =>
              matchesScope(t, where) &&
              matchesStatus(t.status, where.status) &&
              matchesDate(t.createdAt, where.createdAt),
          )
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .slice(0, take ?? 100),
    },
    aiCallLog: {
      count: async ({
        where,
      }: {
        where: {
          appId?: string;
          tenantId?: string;
          status?: unknown;
          createdAt?: { gte?: Date };
        };
      }) => {
        aiLogQueries += 1;
        return aiLogs.filter(
          (a) =>
            matchesScope(a, where) &&
            matchesStatus(a.status, where.status) &&
            matchesDate(a.createdAt, where.createdAt),
        ).length;
      },
      findMany: async ({
        where,
        take,
      }: {
        where: {
          appId?: string;
          tenantId?: string;
          status?: unknown;
          createdAt?: { gte?: Date };
        };
        take?: number;
      }) => {
        aiLogQueries += 1;
        return aiLogs
          .filter(
            (a) =>
              matchesScope(a, where) &&
              matchesStatus(a.status, where.status) &&
              matchesDate(a.createdAt, where.createdAt),
          )
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .slice(0, take ?? 100);
      },
    },
    subscription: {
      count: async ({
        where,
      }: {
        where: {
          appId?: string;
          tenantId?: string;
          status?: unknown;
          endAt?: { gte?: Date; lte?: Date };
        };
      }) =>
        subscriptions.filter(
          (s) =>
            matchesScope(s, where) &&
            matchesStatus(s.status, where.status) &&
            matchesDate(s.endAt, where.endAt),
        ).length,
    },
    webhook: {
      findMany: async ({
        where,
      }: {
        where: { appId?: string; tenantId?: string };
      }) => webhooks.filter((w) => matchesScope(w, where)),
    },
    webhookDelivery: {
      count: async ({
        where,
      }: {
        where: { webhookId?: { in: string[] }; status?: string };
      }) =>
        webhookDeliveries.filter(
          (d) =>
            (!where.webhookId || where.webhookId.in.includes(d.webhookId)) &&
            (!where.status || d.status === where.status),
        ).length,
    },
    workflow: {
      findMany: async ({
        where,
      }: {
        where: { appId?: string; tenantId?: string };
      }) => workflows.filter((workflow) => matchesScope(workflow, where)),
    },
    workflowTestRun: {
      findMany: async ({
        where,
      }: {
        where: {
          workflowId?: { in: string[] };
          createdAt?: { gte?: Date };
        };
      }) =>
        workflowRuns.filter(
          (run) =>
            (!where.workflowId ||
              where.workflowId.in.includes(run.workflowId)) &&
            matchesDate(run.createdAt, where.createdAt),
        ),
    },
  };

  const config = {
    get: (key: string) => (key === 'OPENMOLE_PROFILE' ? profile : undefined),
  };

  return {
    service: new DashboardService(
      prisma as never,
      config as never,
      moduleRegistry as never,
    ),
    getAiLogQueries: () => aiLogQueries,
  };
}

test('DashboardService enforces tenant scoping on overview and insights', async () => {
  const { service } = makeDashboardFixture('full');

  // Tenant caller passing another appId/tenantId is clamped to own tenant-1
  const tenantView = await service.overview(
    { appId: 'app-2', tenantId: 'tenant-3' },
    tenantCtx,
  );
  assert.equal(tenantView.tenants, 1);
  assert.equal(tenantView.orders, 2);
  assert.equal(tenantView.tasks, 2);
  assert.equal(tenantView.aiCalls, 3);
  assert.equal(tenantView.todayRevenueCents, 1250);
  assert.equal(tenantView.todayAiCostAmount, 0.03);
  assert.equal(tenantView.workflowSuccessRate24h, 50);
  assert.deepEqual(tenantView.todos, {
    pendingTasks: 1,
    failedTasks: 1,
    aiFailures24h: 1,
    expiringSubscriptions7d: 1,
    failedWebhooks: 1,
    lowBalanceTenants: 1,
    expiringTenants7d: 1,
    disabledWorkflows: 0,
    workflowFailures24h: 1,
    highFailureProviders: 0,
    pendingVerifications: 1,
    openSupportTickets: 1,
  });
  assert.equal(tenantView.trends7d.length, 7);
  const todayBucket = tenantView.trends7d[6];
  assert.equal(todayBucket.orders, 2);
  assert.equal(todayBucket.revenueCents, 1250);
  assert.equal(todayBucket.aiCalls, 2);
  assert.equal(todayBucket.aiCostAmount, 0.03);
  assert.equal(todayBucket.failedTasks, 1);
  assert.equal(tenantView.trends30d.length, 30);

  assert.equal(tenantView.recentExceptions.length, 3);
  assert.deepEqual(
    tenantView.recentExceptions.map((item) => item.id),
    ['tk-2', 'ai-2', 'ai-3'],
  );
  assert.equal(tenantView.recentExceptions[0].requestId, 'req-task-1');

  // App-scoped caller sees both tenant-1 and tenant-2 in app-1, never app-2
  const appView = await service.overview({ appId: 'app-2' }, appAdminCtx);
  assert.equal(appView.tenants, 2);
  assert.equal(appView.orders, 3);
  assert.equal(appView.todayRevenueCents, 6250);
  assert.equal(appView.todayAiCostAmount, 0.06);
  assert.equal(appView.workflowSuccessRate24h, 66.7);
  assert.equal(appView.todos.failedWebhooks, 2);
  assert.equal(appView.todos.expiringSubscriptions7d, 2);
  assert.equal(appView.todos.lowBalanceTenants, 1);
  assert.equal(appView.todos.expiringTenants7d, 1);
  assert.equal(appView.todos.disabledWorkflows, 1);
  assert.equal(appView.todos.workflowFailures24h, 1);
  assert.equal(appView.todos.highFailureProviders, 0);
  assert.equal(appView.todos.pendingVerifications, 1);
  assert.equal(appView.todos.openSupportTickets, 2);

  // Super admin defaults to the active App and can explicitly inspect another one
  const platformView = await service.overview({}, superAdminCtx);
  assert.equal(platformView.tenants, 2);
  assert.equal(platformView.orders, 3);
  const otherAppView = await service.overview(
    { appId: 'app-2' },
    superAdminCtx,
  );
  assert.equal(otherAppView.tenants, 1);
  assert.equal(otherAppView.orders, 1);
  assert.equal(otherAppView.todos.lowBalanceTenants, 1);
  assert.equal(otherAppView.todos.expiringTenants7d, 0);
  assert.equal(otherAppView.todos.disabledWorkflows, 1);
  assert.equal(otherAppView.todos.workflowFailures24h, 0);
  assert.equal(otherAppView.todos.pendingVerifications, 1);
  assert.equal(otherAppView.todos.openSupportTickets, 0);

  // Missing context rejected
  await assert.rejects(() => service.overview({}), ForbiddenException);
  await assert.rejects(() => service.insights({}), ForbiddenException);
});

test('DashboardService zeroes AI metrics and skips aiCallLog queries when OPENMOLE_PROFILE=core', async () => {
  const { service, getAiLogQueries } = makeDashboardFixture('core');

  const coreView = await service.overview({}, tenantCtx);
  assert.equal(coreView.aiCalls, 0);
  assert.equal(coreView.todos.aiFailures24h, 0);
  assert.equal(coreView.todos.disabledWorkflows, 0);
  assert.equal(coreView.todos.workflowFailures24h, 0);
  assert.equal(coreView.todos.highFailureProviders, 0);
  assert.equal(coreView.todos.failedTasks, 1);
  assert.equal(
    coreView.trends7d.every((point) => point.aiCalls === 0),
    true,
  );
  assert.equal(
    coreView.recentExceptions.every((item) => item.source === 'task'),
    true,
  );
  assert.equal(getAiLogQueries(), 0);
});

test('DashboardService flags providers with a high recent failure rate inside scope', async () => {
  const now = new Date();
  const recent = new Date(now.getTime() - 5 * 60 * 1000);
  const extraAiLogs = Array.from({ length: 5 }, (_, index) => ({
    id: `provider-failure-${index}`,
    appId: 'app-1',
    tenantId: 'tenant-2',
    providerKey: 'unstable-provider',
    modelKey: 'model-a',
    routeKey: 'chat',
    status: index === 0 ? 'succeeded' : 'failed',
    errorMessage: index === 0 ? null : 'upstream unavailable',
    costAmount: 0,
    createdAt: recent,
  }));
  const { service } = makeDashboardFixture('full', undefined, extraAiLogs);

  const appView = await service.overview({}, appAdminCtx);
  assert.equal(appView.todos.highFailureProviders, 1);

  const tenantView = await service.overview({}, tenantCtx);
  assert.equal(tenantView.todos.highFailureProviders, 0);

  const { service: coreService, getAiLogQueries } = makeDashboardFixture(
    'core',
    undefined,
    extraAiLogs,
  );
  const coreView = await coreService.overview({}, appAdminCtx);
  assert.equal(coreView.todos.highFailureProviders, 0);
  assert.equal(getAiLogQueries(), 0);
});

test('countHighFailureProviders requires enough attempts and a sustained failure rate', () => {
  const calls = [
    ...Array.from({ length: 4 }, () => ({
      providerKey: 'small-sample',
      status: 'failed',
    })),
    ...Array.from({ length: 5 }, (_, index) => ({
      providerKey: 'unstable',
      status: index < 2 ? 'failed' : 'succeeded',
    })),
    ...Array.from({ length: 5 }, () => ({
      providerKey: 'healthy',
      status: 'succeeded',
    })),
    { providerKey: null, status: 'failed' },
  ];
  assert.equal(countHighFailureProviders(calls), 1);
});

test('DashboardService follows the current App module state', async () => {
  const calls: Array<{
    moduleId: string;
    scope: { appId?: string; tenantId?: string };
  }> = [];
  const { service, getAiLogQueries } = makeDashboardFixture('full', {
    isModuleEnabled: async (moduleId, scope) => {
      calls.push({ moduleId, scope });
      return { enabled: false };
    },
  });

  const view = await service.overview({}, appAdminCtx);

  assert.equal(view.aiCalls, 0);
  assert.equal(view.todos.aiFailures24h, 0);
  assert.equal(view.todos.disabledWorkflows, 0);
  assert.equal(view.todos.workflowFailures24h, 0);
  assert.equal(view.todos.highFailureProviders, 0);
  assert.equal(view.trends7d.every((point) => point.aiCalls === 0), true);
  assert.equal(
    view.recentExceptions.every((item) => item.source === 'task'),
    true,
  );
  assert.equal(getAiLogQueries(), 0);
  assert.deepEqual(calls[0], {
    moduleId: 'ai-center',
    scope: { appId: 'app-1' },
  });
});
