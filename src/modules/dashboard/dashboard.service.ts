import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isAiModuleEnabled } from '../../common/config/deployment-profile';
import { ModuleRegistryService } from '../../common/modules/module-registry.service';
import { omitUndefined } from '../../common/prisma-list';
import { tenantScopedQuery } from '../../common/tenant-scope';
import { TenantContext } from '../../common/types/authenticated-request';
import { PrismaService } from '../prisma/prisma.service';
import {
  DashboardExceptionItem,
  DashboardInsightsResponse,
  DashboardOverviewResponse,
  DashboardSummaryCounts,
  DashboardTodos,
  DashboardTrendPoint,
} from './dashboard.types';
import { DashboardQueryDto } from './dto/dashboard-query.dto';

const DAY_MS = 24 * 60 * 60 * 1000;
const TREND_DAYS = 7;
const LONG_TREND_DAYS = 30;
const MAX_RECENT_EXCEPTIONS = 10;
const PROVIDER_FAILURE_MIN_ATTEMPTS = 5;
const PROVIDER_FAILURE_RATE_THRESHOLD = 0.3;

interface DashboardWorkflowHealth {
  disabledWorkflows: number;
  workflowFailures24h: number;
}

interface DashboardAiCallSample {
  providerKey: string | null;
  status: string;
}

export function countHighFailureProviders(
  calls: DashboardAiCallSample[],
): number {
  const byProvider = new Map<string, { total: number; failed: number }>();
  for (const call of calls) {
    const providerKey = call.providerKey?.trim();
    if (!providerKey) continue;
    const bucket = byProvider.get(providerKey) ?? { total: 0, failed: 0 };
    bucket.total += 1;
    if (call.status === 'failed') {
      bucket.failed += 1;
    }
    byProvider.set(providerKey, bucket);
  }
  return [...byProvider.values()].filter(
    ({ total, failed }) =>
      total >= PROVIDER_FAILURE_MIN_ATTEMPTS &&
      failed / total >= PROVIDER_FAILURE_RATE_THRESHOLD,
  ).length;
}

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly config?: ConfigService,
    @Optional()
    private readonly moduleRegistry?: ModuleRegistryService,
  ) {}

  private async isAiEnabled(scope: {
    appId?: string;
    tenantId?: string;
  }): Promise<boolean> {
    const profileEnabled = isAiModuleEnabled(
      this.config ?? { get: (key: string) => process.env[key] },
    );
    if (!profileEnabled) return false;
    if (!this.moduleRegistry) return true;
    return (
      await this.moduleRegistry.isModuleEnabled('ai-center', scope)
    ).enabled;
  }

  private resolveScope(
    query: DashboardQueryDto | Record<string, string>,
    tenantContext?: TenantContext,
  ) {
    const scopedQuery = tenantScopedQuery(query, tenantContext);
    const scope = omitUndefined({
      appId: scopedQuery.appId,
      tenantId: scopedQuery.tenantId,
    }) as { appId?: string; tenantId?: string };
    const tenantScope = omitUndefined({
      appId: scopedQuery.appId,
      id: scopedQuery.tenantId,
    });
    return { scope, tenantScope };
  }

  async summary(
    query: DashboardQueryDto | Record<string, string>,
    tenantContext?: TenantContext,
  ): Promise<DashboardSummaryCounts> {
    const { scope, tenantScope } = this.resolveScope(query, tenantContext);
    const aiEnabled = await this.isAiEnabled(scope);
    const now = new Date();
    const todayStart = this.getUtcDayStart(now);
    const since24h = new Date(now.getTime() - DAY_MS);
    const [tenants, orders, aiCalls, tasks, paidToday, aiLogsToday, workflows] =
      await Promise.all([
      this.prisma.tenant.count({ where: tenantScope }),
      this.prisma.order.count({ where: scope }),
      aiEnabled ? this.prisma.aiCallLog.count({ where: scope }) : Promise.resolve(0),
      this.prisma.task.count({ where: scope }),
      this.prisma.order.findMany({
        where: {
          ...scope,
          status: 'paid',
          paidAt: { gte: todayStart },
        },
        select: { amount: true },
      }),
      aiEnabled
        ? this.prisma.aiCallLog.findMany({
            where: { ...scope, createdAt: { gte: todayStart } },
            select: { costAmount: true },
          })
        : Promise.resolve([]),
      aiEnabled
        ? this.prisma.workflow.findMany({
            where: scope,
            select: { id: true },
          })
        : Promise.resolve([]),
    ]);
    const workflowRuns = workflows.length
      ? await this.prisma.workflowTestRun.findMany({
          where: {
            workflowId: { in: workflows.map(({ id }) => id) },
            createdAt: { gte: since24h },
          },
          select: { status: true },
        })
      : [];
    const succeededWorkflowRuns = workflowRuns.filter(
      ({ status }) => status === 'succeeded',
    ).length;
    return {
      tenants,
      orders,
      aiCalls,
      tasks,
      todayRevenueCents: paidToday.reduce(
        (sum, order) => sum + Math.round(Number(order.amount ?? 0) * 100),
        0,
      ),
      todayAiCostAmount: Number(
        aiLogsToday
          .reduce((sum, log) => sum + Number(log.costAmount ?? 0), 0)
          .toFixed(6),
      ),
      workflowSuccessRate24h: workflowRuns.length
        ? Number(((succeededWorkflowRuns / workflowRuns.length) * 100).toFixed(1))
        : null,
    };
  }

  async insights(
    query: DashboardQueryDto | Record<string, string>,
    tenantContext?: TenantContext,
  ): Promise<DashboardInsightsResponse> {
    const { scope, tenantScope } = this.resolveScope(query, tenantContext);
    const aiEnabled = await this.isAiEnabled(scope);
    const now = new Date();
    const since24h = new Date(now.getTime() - DAY_MS);
    const in7d = new Date(now.getTime() + TREND_DAYS * DAY_MS);
    const trendStart = this.getUtcDayStart(now, -(TREND_DAYS - 1));
    const longTrendStart = this.getUtcDayStart(
      now,
      -(LONG_TREND_DAYS - 1),
    );

    const [todos, trends7d, trends30d, recentExceptions] = await Promise.all([
      this.loadTodos(scope, tenantScope, aiEnabled, now, since24h, in7d),
      this.loadTrends(scope, aiEnabled, now, trendStart, TREND_DAYS),
      this.loadTrends(
        scope,
        aiEnabled,
        now,
        longTrendStart,
        LONG_TREND_DAYS,
      ),
      this.loadRecentExceptions(scope, aiEnabled),
    ]);

    return { todos, trends7d, trends30d, recentExceptions };
  }

  async overview(
    query: DashboardQueryDto | Record<string, string>,
    tenantContext?: TenantContext,
  ): Promise<DashboardOverviewResponse> {
    const [counts, insightData] = await Promise.all([
      this.summary(query, tenantContext),
      this.insights(query, tenantContext),
    ]);
    return { ...counts, ...insightData };
  }

  private async loadTodos(
    scope: { appId?: string; tenantId?: string },
    tenantScope: { appId?: string; id?: string },
    aiEnabled: boolean,
    now: Date,
    since24h: Date,
    in7d: Date,
  ): Promise<DashboardTodos> {
    const [
      pendingTasks,
      failedTasks,
      aiFailures24h,
      expiringSubscriptions7d,
      failedWebhooks,
      activeTenants,
      wallets,
      pendingVerifications,
      openSupportTickets,
      workflowHealth,
      highFailureProviders,
    ] = await Promise.all([
      this.prisma.task.count({ where: { ...scope, status: 'pending' } }),
      this.prisma.task.count({ where: { ...scope, status: 'failed' } }),
      aiEnabled
        ? this.prisma.aiCallLog.count({
            where: {
              ...scope,
              status: { in: ['failed', 'rejected'] },
              createdAt: { gte: since24h },
            },
          })
        : Promise.resolve(0),
      this.prisma.subscription.count({
        where: {
          ...scope,
          status: { in: ['active', 'trialing'] },
          endAt: { gte: now, lte: in7d },
        },
      }),
      this.countFailedWebhooks(scope),
      this.prisma.tenant.findMany({
        where: { ...tenantScope, status: 'active', deletedAt: null },
        select: { id: true, expiredAt: true },
      }),
      this.prisma.tenantWallet.findMany({
        where: scope,
        select: {
          tenantId: true,
          balance: true,
          reservedBalance: true,
          lowBalanceThreshold: true,
        },
      }),
      this.prisma.tenantVerification.count({
        where: { ...scope, status: 'pending' },
      }),
      this.prisma.supportTicket.count({
        where: { ...scope, status: { in: ['open', 'in_progress'] } },
      }),
      aiEnabled
        ? this.loadWorkflowHealth(scope, since24h)
        : Promise.resolve({
            disabledWorkflows: 0,
            workflowFailures24h: 0,
          }),
      aiEnabled
        ? this.countHighFailureProviders(scope, since24h)
        : Promise.resolve(0),
    ]);
    const activeTenantIds = new Set(activeTenants.map(({ id }) => id));
    const lowBalanceTenants = wallets.filter(
      (wallet) =>
        activeTenantIds.has(wallet.tenantId) &&
        wallet.balance - wallet.reservedBalance <=
          wallet.lowBalanceThreshold,
    ).length;
    const expiringTenants7d = activeTenants.filter(
      ({ expiredAt }) =>
        expiredAt !== null && expiredAt >= now && expiredAt <= in7d,
    ).length;

    return {
      pendingTasks,
      failedTasks,
      aiFailures24h,
      expiringSubscriptions7d,
      failedWebhooks,
      lowBalanceTenants,
      expiringTenants7d,
      disabledWorkflows: workflowHealth.disabledWorkflows,
      workflowFailures24h: workflowHealth.workflowFailures24h,
      highFailureProviders,
      pendingVerifications,
      openSupportTickets,
    };
  }

  private async loadWorkflowHealth(
    scope: { appId?: string; tenantId?: string },
    since24h: Date,
  ): Promise<DashboardWorkflowHealth> {
    const workflows = await this.prisma.workflow.findMany({
      where: scope,
      select: { id: true, status: true },
    });
    const disabledWorkflows = workflows.filter(
      ({ status }) => status === 'disabled',
    ).length;
    const workflowIds = workflows.map(({ id }) => id);
    const runs = workflowIds.length
      ? await this.prisma.workflowTestRun.findMany({
          where: {
            workflowId: { in: workflowIds },
            createdAt: { gte: since24h },
          },
          select: { status: true },
        })
      : [];
    return {
      disabledWorkflows,
      workflowFailures24h: runs.filter(
        ({ status }) => status === 'failed' || status === 'blocked',
      ).length,
    };
  }

  private async countHighFailureProviders(
    scope: { appId?: string; tenantId?: string },
    since24h: Date,
  ): Promise<number> {
    const calls = await this.prisma.aiCallLog.findMany({
      where: { ...scope, createdAt: { gte: since24h } },
      select: { providerKey: true, status: true },
    });
    return countHighFailureProviders(calls);
  }

  private async countFailedWebhooks(scope: {
    appId?: string;
    tenantId?: string;
  }): Promise<number> {
    if (scope.appId !== undefined || scope.tenantId !== undefined) {
      const webhooks = await this.prisma.webhook.findMany({
        where: scope,
        select: { id: true },
      });
      if (!webhooks.length) return 0;
      return this.prisma.webhookDelivery.count({
        where: {
          webhookId: { in: webhooks.map((webhook) => webhook.id) },
          status: 'failed',
        },
      });
    }
    return this.prisma.webhookDelivery.count({
      where: { status: 'failed' },
    });
  }

  private async loadTrends(
    scope: { appId?: string; tenantId?: string },
    aiEnabled: boolean,
    now: Date,
    trendStart: Date,
    days: number,
  ): Promise<DashboardTrendPoint[]> {
    const [orders, aiLogs, failedTasks] = await Promise.all([
      this.prisma.order.findMany({
        where: { ...scope, createdAt: { gte: trendStart } },
        select: { amount: true, status: true, createdAt: true },
      }),
      aiEnabled
        ? this.prisma.aiCallLog.findMany({
            where: { ...scope, createdAt: { gte: trendStart } },
            select: { createdAt: true, costAmount: true },
          })
        : Promise.resolve([]),
      this.prisma.task.findMany({
        where: { ...scope, status: 'failed', createdAt: { gte: trendStart } },
        select: { createdAt: true },
      }),
    ]);

    const buckets = new Map<string, DashboardTrendPoint>();
    for (let offset = days - 1; offset >= 0; offset -= 1) {
      const date = this.formatUtcDate(this.getUtcDayStart(now, -offset));
      buckets.set(date, {
        date,
        orders: 0,
        revenueCents: 0,
        aiCalls: 0,
        aiCostAmount: 0,
        failedTasks: 0,
      });
    }

    for (const order of orders) {
      const point = buckets.get(this.formatUtcDate(order.createdAt));
      if (!point) continue;
      point.orders += 1;
      if (order.status === 'paid') {
        point.revenueCents += Math.round(Number(order.amount ?? 0) * 100);
      }
    }

    for (const log of aiLogs) {
      const point = buckets.get(this.formatUtcDate(log.createdAt));
      if (!point) continue;
      point.aiCalls += 1;
      point.aiCostAmount += Number(log.costAmount ?? 0);
    }

    for (const task of failedTasks) {
      const point = buckets.get(this.formatUtcDate(task.createdAt));
      if (!point) continue;
      point.failedTasks += 1;
    }

    return [...buckets.values()].map((point) => ({
      ...point,
      aiCostAmount: Number(point.aiCostAmount.toFixed(6)),
    }));
  }

  private async loadRecentExceptions(
    scope: { appId?: string; tenantId?: string },
    aiEnabled: boolean,
  ): Promise<DashboardExceptionItem[]> {
    const [failedTasks, failedAiLogs] = await Promise.all([
      this.prisma.task.findMany({
        where: { ...scope, status: 'failed' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: MAX_RECENT_EXCEPTIONS,
        select: {
          id: true,
          taskType: true,
          errorMessage: true,
          payload: true,
          result: true,
          createdAt: true,
        },
      }),
      aiEnabled
        ? this.prisma.aiCallLog.findMany({
            where: { ...scope, status: { in: ['failed', 'rejected'] } },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: MAX_RECENT_EXCEPTIONS,
            select: {
              id: true,
              providerKey: true,
              modelKey: true,
              routeKey: true,
              status: true,
              errorMessage: true,
              createdAt: true,
            },
          })
        : Promise.resolve([]),
    ]);

    const taskItems: DashboardExceptionItem[] = failedTasks.map((task) => ({
      id: task.id,
      source: 'task' as const,
      title: task.taskType,
      reason: task.errorMessage ?? 'Task failed',
      requestId: this.extractRequestId(task.payload, task.result),
      createdAt: task.createdAt.toISOString(),
    }));

    const aiItems: DashboardExceptionItem[] = failedAiLogs.map((log) => ({
      id: log.id,
      source: 'ai_call' as const,
      title:
        [log.providerKey, log.modelKey, log.routeKey]
          .filter(Boolean)
          .join(' / ') || 'AI Call',
      reason: log.errorMessage ?? log.status,
      requestId: null,
      createdAt: log.createdAt.toISOString(),
    }));

    return [...taskItems, ...aiItems]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, MAX_RECENT_EXCEPTIONS);
  }

  private extractRequestId(...values: unknown[]): string | null {
    for (const value of values) {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const record = value as Record<string, unknown>;
        if (typeof record.requestId === 'string' && record.requestId.trim()) {
          return record.requestId;
        }
      }
    }
    return null;
  }

  private getUtcDayStart(date: Date, dayOffset = 0): Date {
    return new Date(
      Date.UTC(
        date.getUTCFullYear(),
        date.getUTCMonth(),
        date.getUTCDate() + dayOffset,
      ),
    );
  }

  private formatUtcDate(date: Date): string {
    return date.toISOString().slice(0, 10);
  }
}
