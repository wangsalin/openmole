import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { isAiModuleEnabled } from '../../common/config/deployment-profile';
import { ModuleRegistryService } from '../../common/modules/module-registry.service';
import { tenantScopedQuery } from '../../common/tenant-scope';
import { TenantContext } from '../../common/types/authenticated-request';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateAiCostRuleDto,
  DisableAiCostRuleDto,
  ListAiCostRulesDto,
  ProviderCostQueryDto,
  ReviewAiCostRuleDto,
  UpdateAiCostRuleDto,
} from './dto/finops.dto';
import {
  FinOpsBreakdownRow,
  FinOpsDailyPoint,
  FinOpsMetricBreakdown,
  FinOpsPeriod,
  FinOpsRoutePromptBreakdownRow,
  FinOpsScope,
  FinOpsWorkflowAttribution,
  FinOpsWorkflowBreakdownRow,
} from './finops.types';

interface RawMetricRow {
  call_count?: unknown;
  failed_count?: unknown;
  total_cost?: unknown;
  failed_sunk_cost?: unknown;
  total_tokens?: unknown;
  average_call_cost?: unknown;
}

interface RawDailyRow extends RawMetricRow {
  day?: unknown;
}

interface RawBreakdownRow extends RawMetricRow {
  provider_key?: unknown;
  model_key?: unknown;
  modality?: unknown;
}

interface RawWorkflowRow extends RawMetricRow {
  workflow_id?: unknown;
  workflow_key?: unknown;
  workflow_name?: unknown;
  run_count?: unknown;
}

interface RawRoutePromptRow extends RawMetricRow {
  route_key?: unknown;
  prompt_key?: unknown;
}

interface RawDetailRow {
  id?: unknown;
  created_at?: unknown;
  status?: unknown;
  provider_key?: unknown;
  model_key?: unknown;
  modality?: unknown;
  route_key?: unknown;
  prompt_key?: unknown;
  total_tokens?: unknown;
  cost_amount?: unknown;
  latency_ms?: unknown;
}

const DEFAULT_PERIOD_DAYS = 30;
const MAX_PERIOD_DAYS = 366;
const UNSPECIFIED_CURRENCY = 'UNSPECIFIED';
const CURRENCY_MODE = 'unspecified' as const;
const CURRENCY_NOTE =
  'AiCallLog.costAmount does not persist a currency snapshot. Amounts are returned in their original unit without FX conversion; cost-rule currencies apply only to pricing governance.';
const WORKFLOW_ATTRIBUTION_NOTE =
  'Workflows are attributed through AiCallLog.sourceType=workflow_test_run and sourceId=WorkflowTestRun.id. Prompt scenarios do not store scenarioId, so routeKey/promptKey is reported as an entry-point dimension without inferring a specific scenario.';

@Injectable()
export class FinOpsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() private readonly config?: ConfigService,
    @Optional()
    private readonly moduleRegistry?: ModuleRegistryService,
  ) {}

  async summary(query: ProviderCostQueryDto, tenantContext?: TenantContext) {
    const scope = this.resolveScope(query, tenantContext);
    const period = this.resolvePeriod(query.from, query.to);
    if (
      !(await this.isAiEnabled({
        appId: scope.appId,
        tenantId: scope.tenantId,
      }))
    ) {
      return this.emptySummary(scope, period);
    }
    const conditions = this.callConditions(scope, period, query);
    const metricColumns = this.metricColumns();
    const baseFrom = Prisma.sql`
      FROM ai_call_logs c
      LEFT JOIN ai_providers p ON p.provider_key = c.provider_key
      LEFT JOIN ai_models m
        ON m.provider_id = p.id AND m.model_key = c.model_key
      WHERE ${Prisma.join(conditions, ' AND ')}
    `;
    const workflowFrom = Prisma.sql`
      FROM ai_call_logs c
      LEFT JOIN ai_providers p ON p.provider_key = c.provider_key
      LEFT JOIN ai_models m
        ON m.provider_id = p.id AND m.model_key = c.model_key
      LEFT JOIN workflow_test_runs wr
        ON c.source_type = ${'workflow_test_run'}
       AND wr.id = c.source_id
       AND wr.app_id = c.app_id
       AND wr.tenant_id IS NOT DISTINCT FROM c.tenant_id
      LEFT JOIN workflows w
        ON w.id = wr.workflow_id
       AND w.app_id = c.app_id
       AND (w.tenant_id IS NULL OR w.tenant_id = wr.tenant_id)
      WHERE ${Prisma.join(conditions, ' AND ')}
    `;

    const [
      metricRows,
      dailyRows,
      providerRows,
      modelRows,
      modalityRows,
      workflowRows,
      routePromptRows,
    ] =
      await Promise.all([
        this.prisma.$queryRaw<RawMetricRow[]>(Prisma.sql`
          SELECT
            ${metricColumns}
          ${baseFrom}
        `),
        this.prisma.$queryRaw<RawDailyRow[]>(Prisma.sql`
          SELECT
            date_trunc('day', c.created_at)::date AS day,
            ${metricColumns}
          ${baseFrom}
          GROUP BY 1
          ORDER BY 1
        `),
        this.prisma.$queryRaw<RawBreakdownRow[]>(Prisma.sql`
          SELECT
            COALESCE(c.provider_key, 'unknown') AS provider_key,
            ${metricColumns}
          ${baseFrom}
          GROUP BY 1
          ORDER BY total_cost DESC, 1
        `),
        this.prisma.$queryRaw<RawBreakdownRow[]>(Prisma.sql`
          SELECT
            COALESCE(c.provider_key, 'unknown') AS provider_key,
            COALESCE(c.model_key, 'unknown') AS model_key,
            COALESCE(m.modality, 'text') AS modality,
            ${metricColumns}
          ${baseFrom}
          GROUP BY 1, 2, 3
          ORDER BY total_cost DESC, 1, 2
        `),
        this.prisma.$queryRaw<RawBreakdownRow[]>(Prisma.sql`
          SELECT
            COALESCE(m.modality, 'text') AS modality,
            ${metricColumns}
          ${baseFrom}
          GROUP BY 1
          ORDER BY total_cost DESC, 1
        `),
        this.prisma.$queryRaw<RawWorkflowRow[]>(Prisma.sql`
          SELECT
            ${metricColumns},
            w.id AS workflow_id,
            w.workflow_key AS workflow_key,
            w.name AS workflow_name,
            COUNT(DISTINCT wr.id)::int AS run_count
          ${workflowFrom}
          GROUP BY w.id, w.workflow_key, w.name
          ORDER BY total_cost DESC,
            workflow_name ASC NULLS LAST,
            workflow_id ASC NULLS LAST
        `),
        this.prisma.$queryRaw<RawRoutePromptRow[]>(Prisma.sql`
          SELECT
            c.route_key AS route_key,
            c.prompt_key AS prompt_key,
            ${metricColumns}
          ${baseFrom}
          GROUP BY c.route_key, c.prompt_key
          ORDER BY total_cost DESC,
            route_key ASC NULLS LAST,
            prompt_key ASC NULLS LAST
        `),
      ]);

    const metrics = this.metric(metricRows[0] ?? {});
    const byProvider = this.withShares(
      providerRows.map((row) => this.providerBreakdown(row)),
      metrics.totalCost,
    );
    const byModel = this.withShares(
      modelRows.map((row) => this.modelBreakdown(row)),
      metrics.totalCost,
    );
    const byModality = this.withShares(
      modalityRows.map((row) => this.modalityBreakdown(row)),
      metrics.totalCost,
    );
    const byWorkflow = this.withShares(
      workflowRows.map((row) => this.workflowBreakdown(row)),
      metrics.totalCost,
    );
    const byRoutePrompt = this.withShares(
      routePromptRows.map((row) => this.routePromptBreakdown(row)),
      metrics.totalCost,
    );

    return {
      scope: {
        appId: scope.appId ?? null,
        tenantId: scope.tenantId ?? null,
      },
      period: {
        from: period.from.toISOString(),
        to: period.to.toISOString(),
      },
      currency: UNSPECIFIED_CURRENCY,
      currencyMode: CURRENCY_MODE,
      currencyNote: CURRENCY_NOTE,
      aiEnabled: true,
      metrics,
      dailyTrend: this.fillDailyTrend(period, dailyRows),
      byProvider,
      byModel,
      byModality,
      byWorkflow,
      byRoutePrompt,
      workflowAttribution: this.workflowAttribution(byWorkflow, metrics),
    };
  }

  async details(query: ProviderCostQueryDto, tenantContext?: TenantContext) {
    const scope = this.resolveScope(query, tenantContext);
    const period = this.resolvePeriod(query.from, query.to);
    const { page, pageSize, skip, take } = this.pagination(query);
    if (
      !(await this.isAiEnabled({
        appId: scope.appId,
        tenantId: scope.tenantId,
      }))
    ) {
      return {
        items: [],
        page,
        pageSize,
        total: 0,
        hasMore: false,
        currency: UNSPECIFIED_CURRENCY,
        currencyMode: CURRENCY_MODE,
        currencyNote: CURRENCY_NOTE,
        aiEnabled: false,
      };
    }
    const conditions = this.callConditions(scope, period, query);
    const where = Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`;
    const [rows, countRows] = await Promise.all([
      this.prisma.$queryRaw<RawDetailRow[]>(Prisma.sql`
        SELECT
          c.id,
          c.created_at,
          c.status,
          c.provider_key,
          c.model_key,
          COALESCE(m.modality, 'text') AS modality,
          c.route_key,
          c.prompt_key,
          c.total_tokens,
          c.cost_amount,
          c.latency_ms
        FROM ai_call_logs c
        LEFT JOIN ai_providers p ON p.provider_key = c.provider_key
        LEFT JOIN ai_models m
          ON m.provider_id = p.id AND m.model_key = c.model_key
        ${where}
        ORDER BY c.created_at DESC, c.id DESC
        LIMIT ${take} OFFSET ${skip}
      `),
      this.prisma.$queryRaw<Array<{ total?: unknown }>>(Prisma.sql`
        SELECT COUNT(*)::int AS total
        FROM ai_call_logs c
        LEFT JOIN ai_providers p ON p.provider_key = c.provider_key
        LEFT JOIN ai_models m
          ON m.provider_id = p.id AND m.model_key = c.model_key
        ${where}
      `),
    ]);
    const total = this.number(countRows[0]?.total);

    return {
      items: rows.map((row) => ({
        id: String(row.id ?? ''),
        createdAt: this.isoDate(row.created_at),
        status: String(row.status ?? 'unknown'),
        providerKey: row.provider_key ? String(row.provider_key) : null,
        modelKey: row.model_key ? String(row.model_key) : null,
        modality: String(row.modality ?? 'text'),
        routeKey: row.route_key ? String(row.route_key) : null,
        promptKey: row.prompt_key ? String(row.prompt_key) : null,
        totalTokens: this.number(row.total_tokens),
        costAmount: this.number(row.cost_amount),
        latencyMs:
          row.latency_ms === null || row.latency_ms === undefined
            ? null
            : this.number(row.latency_ms),
      })),
      page,
      pageSize,
      total,
      hasMore: skip + rows.length < total,
      currency: UNSPECIFIED_CURRENCY,
      currencyMode: CURRENCY_MODE,
      currencyNote: CURRENCY_NOTE,
      aiEnabled: true,
    };
  }

  async listRules(
    query: ListAiCostRulesDto,
    tenantContext?: TenantContext,
  ) {
    this.assertPlatformControl(tenantContext);
    const { page, pageSize, skip, take } = this.pagination(query);
    if (!(await this.isAiEnabledForContext(tenantContext))) {
      return {
        items: [],
        page,
        pageSize,
        total: 0,
        hasMore: false,
      };
    }
    const where: Prisma.AiCostRuleWhereInput = {
      ...(query.providerKey
        ? { providerKey: query.providerKey.trim() }
        : {}),
      ...(query.modelKey ? { modelKey: query.modelKey.trim() } : {}),
      ...(query.modality ? { modality: query.modality } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.effectiveAt
        ? {
            effectiveFrom: { lte: query.effectiveAt },
            OR: [
              { effectiveTo: null },
              { effectiveTo: { gt: query.effectiveAt } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.aiCostRule.findMany({
        where,
        skip,
        take,
        orderBy: [
          { effectiveFrom: 'desc' },
          { version: 'desc' },
          { id: 'desc' },
        ],
      }),
      this.prisma.aiCostRule.count({ where }),
    ]);
    return {
      items: items.map((item) => this.presentRule(item)),
      page,
      pageSize,
      total,
      hasMore: skip + items.length < total,
    };
  }

  async catalog(tenantContext?: TenantContext) {
    this.assertPlatformControl(tenantContext);
    if (!(await this.isAiEnabledForContext(tenantContext))) {
      return { providers: [], models: [] };
    }
    const [providers, models] = await Promise.all([
      this.prisma.aiProvider.findMany({
        where: { status: { in: ['active', 'inactive'] } },
        select: {
          id: true,
          providerKey: true,
          name: true,
          status: true,
        },
        orderBy: { providerKey: 'asc' },
      }),
      this.prisma.aiModel.findMany({
        where: { status: { in: ['active', 'inactive'] } },
        select: {
          id: true,
          providerId: true,
          modelKey: true,
          name: true,
          modality: true,
          status: true,
        },
        orderBy: [{ providerId: 'asc' }, { modelKey: 'asc' }],
      }),
    ]);
    return { providers, models };
  }

  async rule(id: string, tenantContext?: TenantContext) {
    this.assertPlatformControl(tenantContext);
    if (!(await this.isAiEnabledForContext(tenantContext))) {
      return null;
    }
    const rule = await this.prisma.aiCostRule.findUnique({ where: { id } });
    if (!rule) throw new NotFoundException('AI cost rule not found');
    return this.presentRule(rule);
  }

  async createRule(
    body: CreateAiCostRuleDto,
    tenantContext?: TenantContext,
  ) {
    this.assertPlatformControl(tenantContext);
    const normalized = this.normalizeRule(body);
    await this.assertCatalogEntry(normalized.providerKey, normalized.modelKey);
    const rule = await this.prisma.$transaction(
      async (tx) => {
        const latest = await tx.aiCostRule.aggregate({
          where: {
            providerKey: normalized.providerKey,
            modelKey: normalized.modelKey,
            modality: normalized.modality,
            currency: normalized.currency,
          },
          _max: { version: true },
        });
        return tx.aiCostRule.create({
          data: {
            ...normalized,
            version: Number(latest._max.version ?? 0) + 1,
            status: 'draft',
            createdBy: tenantContext?.userId,
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    await this.writeAudit(
      'billing.provider_cost_rule.create',
      rule.id,
      tenantContext,
      null,
      this.presentRule(rule),
    );
    return this.presentRule(rule);
  }

  async updateRule(
    id: string,
    body: UpdateAiCostRuleDto,
    tenantContext?: TenantContext,
  ) {
    this.assertPlatformControl(tenantContext);
    const current = await this.findRule(id);
    if (current.status !== 'draft') {
      throw new ConflictException('Only draft cost rules can be edited');
    }
    const next = this.normalizeRule({ ...this.ruleInput(current), ...body });
    const updated = await this.prisma.aiCostRule.update({
      where: { id },
      data: {
        ...next,
        status: 'draft',
      },
    });
    await this.writeAudit(
      'billing.provider_cost_rule.update',
      id,
      tenantContext,
      this.presentRule(current),
      this.presentRule(updated),
    );
    return this.presentRule(updated);
  }

  async reviewRule(
    id: string,
    body: ReviewAiCostRuleDto,
    tenantContext?: TenantContext,
  ) {
    this.assertPlatformControl(tenantContext);
    const reviewed = await this.prisma.$transaction(
      async (tx) => {
        const current = await tx.aiCostRule.findUnique({ where: { id } });
        if (!current) throw new NotFoundException('AI cost rule not found');
        if (current.status !== 'draft') {
          throw new ConflictException('Only draft cost rules can be reviewed');
        }
        if (body.decision === 'reject') {
          return tx.aiCostRule.update({
            where: { id },
            data: {
              status: 'rejected',
              reviewNotes: body.notes?.trim() || 'Rejected',
              reviewedBy: tenantContext?.userId,
              reviewedAt: new Date(),
            },
          });
        }

        const effectiveFrom = current.effectiveFrom;
        const effectiveTo = current.effectiveTo;
        this.assertEffectiveWindow(effectiveFrom, effectiveTo);
        const overlaps = await tx.aiCostRule.findMany({
          where: {
            id: { not: id },
            providerKey: current.providerKey,
            modelKey: current.modelKey,
            modality: current.modality,
            currency: current.currency,
            status: 'active',
            effectiveFrom: effectiveTo
              ? { lt: effectiveTo }
              : undefined,
            OR: [{ effectiveTo: null }, { effectiveTo: { gt: effectiveFrom } }],
          },
          orderBy: { effectiveFrom: 'asc' },
        });
        for (const overlap of overlaps) {
          if (overlap.effectiveFrom >= effectiveFrom) {
            throw new ConflictException(
              'A scheduled or active cost rule already covers this effective window',
            );
          }
          await tx.aiCostRule.update({
            where: { id: overlap.id },
            data: { effectiveTo: effectiveFrom },
          });
        }

        return tx.aiCostRule.update({
          where: { id },
          data: {
            status: 'active',
            reviewNotes: body.notes?.trim() || 'Approved',
            reviewedBy: tenantContext?.userId,
            reviewedAt: new Date(),
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    await this.writeAudit(
      `billing.provider_cost_rule.${body.decision}`,
      id,
      tenantContext,
      null,
      this.presentRule(reviewed),
    );
    return this.presentRule(reviewed);
  }

  async disableRule(
    id: string,
    body: DisableAiCostRuleDto,
    tenantContext?: TenantContext,
  ) {
    this.assertPlatformControl(tenantContext);
    const current = await this.findRule(id);
    if (current.status === 'retired' || current.status === 'rejected') {
      return this.presentRule(current);
    }
    const now = new Date();
    const effectiveTo =
      current.status === 'active' &&
      current.effectiveFrom < now &&
      (!current.effectiveTo || current.effectiveTo > now)
        ? now
        : current.effectiveTo;
    const updated = await this.prisma.aiCostRule.update({
      where: { id },
      data: {
        status: 'retired',
        effectiveTo,
        reviewNotes:
          body.reason?.trim() || current.reviewNotes || 'Disabled by operator',
      },
    });
    await this.writeAudit(
      'billing.provider_cost_rule.disable',
      id,
      tenantContext,
      this.presentRule(current),
      this.presentRule(updated),
    );
    return this.presentRule(updated);
  }

  private callConditions(
    scope: FinOpsScope,
    period: FinOpsPeriod,
    query: ProviderCostQueryDto,
  ) {
    const conditions = [
      Prisma.sql`c.created_at >= ${period.from}`,
      Prisma.sql`c.created_at <= ${period.to}`,
    ];
    if (scope.appId) conditions.push(Prisma.sql`c.app_id = ${scope.appId}`);
    if (scope.tenantId) {
      conditions.push(Prisma.sql`c.tenant_id = ${scope.tenantId}`);
    }
    if (query.providerKey?.trim()) {
      conditions.push(
        Prisma.sql`c.provider_key = ${query.providerKey.trim()}`,
      );
    }
    if (query.modelKey?.trim()) {
      conditions.push(Prisma.sql`c.model_key = ${query.modelKey.trim()}`);
    }
    if (query.modality) {
      conditions.push(
        Prisma.sql`COALESCE(m.modality, 'text') = ${query.modality}`,
      );
    }
    return conditions;
  }

  private metricColumns() {
    return Prisma.sql`
      COUNT(*)::int AS call_count,
      COUNT(*) FILTER (WHERE c.status <> 'succeeded')::int
        AS failed_count,
      COALESCE(SUM(c.cost_amount), 0) AS total_cost,
      COALESCE(SUM(
        CASE WHEN c.status <> 'succeeded' THEN c.cost_amount ELSE 0 END
      ), 0) AS failed_sunk_cost,
      COALESCE(SUM(c.total_tokens), 0)::bigint AS total_tokens,
      COALESCE(AVG(c.cost_amount), 0) AS average_call_cost
    `;
  }

  private async isAiEnabled(scope: {
    appId?: string;
    tenantId?: string;
  }): Promise<boolean> {
    const profileEnabled = isAiModuleEnabled(
      this.config ?? { get: (key: string) => process.env[key] },
    );
    if (!profileEnabled) return false;
    if (!this.moduleRegistry) return true;
    return (await this.moduleRegistry.isModuleEnabled('ai-center', scope))
      .enabled;
  }

  private isAiEnabledForContext(tenantContext?: TenantContext) {
    return this.isAiEnabled({
      appId: tenantContext?.appId,
      tenantId: tenantContext?.tenantId ?? undefined,
    });
  }

  private emptySummary(scope: FinOpsScope, period: FinOpsPeriod) {
    return {
      scope: {
        appId: scope.appId ?? null,
        tenantId: scope.tenantId ?? null,
      },
      period: {
        from: period.from.toISOString(),
        to: period.to.toISOString(),
      },
      currency: UNSPECIFIED_CURRENCY,
      currencyMode: CURRENCY_MODE,
      currencyNote: CURRENCY_NOTE,
      aiEnabled: false,
      metrics: this.emptyMetric(),
      dailyTrend: this.fillDailyTrend(period, []),
      byProvider: [] as FinOpsBreakdownRow[],
      byModel: [] as FinOpsBreakdownRow[],
      byModality: [] as FinOpsBreakdownRow[],
      byWorkflow: [] as FinOpsWorkflowBreakdownRow[],
      byRoutePrompt: [] as FinOpsRoutePromptBreakdownRow[],
      workflowAttribution: this.emptyWorkflowAttribution(),
    };
  }

  private resolveScope(
    query: { appId?: string; tenantId?: string },
    tenantContext?: TenantContext,
  ): FinOpsScope {
    const scope = tenantScopedQuery(query, tenantContext);
    return {
      appId: scope.appId,
      tenantId: scope.tenantId ?? undefined,
    };
  }

  private resolvePeriod(from?: Date, to?: Date): FinOpsPeriod {
    const periodTo = to ?? new Date();
    const periodFrom =
      from ??
      new Date(
        periodTo.getTime() - DEFAULT_PERIOD_DAYS * 24 * 60 * 60 * 1000,
      );
    if (periodFrom > periodTo) {
      throw new BadRequestException('from must be before or equal to to');
    }
    if (
      periodTo.getTime() - periodFrom.getTime() >
      MAX_PERIOD_DAYS * 24 * 60 * 60 * 1000
    ) {
      throw new BadRequestException(
        `Cost analytics period cannot exceed ${MAX_PERIOD_DAYS} days`,
      );
    }
    return { from: periodFrom, to: periodTo };
  }

  private assertPlatformControl(tenantContext?: TenantContext) {
    if (tenantContext?.isSuperAdmin) return;
    if (!tenantContext?.isPlatform || !tenantContext.appId) {
      throw new ForbiddenException(
        'Provider cost rules require a platform workspace',
      );
    }
  }

  private async assertCatalogEntry(providerKey: string, modelKey: string) {
    const provider = await this.prisma.aiProvider.findUnique({
      where: { providerKey },
    });
    if (!provider) throw new BadRequestException('AI provider not found');
    if (modelKey === '*') return;
    const model = await this.prisma.aiModel.findFirst({
      where: { providerId: provider.id, modelKey },
    });
    if (!model) throw new BadRequestException('AI model not found');
  }

  private normalizeRule(input: CreateAiCostRuleDto) {
    const providerKey = input.providerKey.trim();
    const modelKey = input.modelKey.trim();
    const currency = input.currency.trim().toUpperCase();
    if (!providerKey || !modelKey) {
      throw new BadRequestException('Provider and model keys are required');
    }
    this.assertEffectiveWindow(input.effectiveFrom, input.effectiveTo);
    const prices = [
      input.inputTokenPricePerMillion,
      input.outputTokenPricePerMillion,
      input.unitPrice,
    ];
    if (!prices.some((value) => value !== undefined)) {
      throw new BadRequestException(
        'At least one token or unit price is required',
      );
    }
    if (prices.some((value) => value !== undefined && Number(value) < 0)) {
      throw new BadRequestException('Cost prices cannot be negative');
    }
    return {
      providerKey,
      modelKey,
      modality: input.modality,
      currency,
      inputTokenPricePerMillion: input.inputTokenPricePerMillion,
      outputTokenPricePerMillion: input.outputTokenPricePerMillion,
      unitPrice: input.unitPrice,
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo,
      notes: input.notes?.trim() || null,
    };
  }

  private assertEffectiveWindow(from: Date, to?: Date | null) {
    if (!(from instanceof Date) || Number.isNaN(from.getTime())) {
      throw new BadRequestException('effectiveFrom must be a valid date');
    }
    if (to && to <= from) {
      throw new BadRequestException(
        'effectiveTo must be after effectiveFrom',
      );
    }
  }

  private ruleInput(rule: {
    providerKey: string;
    modelKey: string;
    modality: string;
    currency: string;
    inputTokenPricePerMillion: unknown;
    outputTokenPricePerMillion: unknown;
    unitPrice: unknown;
    effectiveFrom: Date;
    effectiveTo: Date | null;
    notes: string | null;
  }): CreateAiCostRuleDto {
    return {
      providerKey: rule.providerKey,
      modelKey: rule.modelKey,
      modality: rule.modality,
      currency: rule.currency,
      inputTokenPricePerMillion:
        rule.inputTokenPricePerMillion === null
          ? undefined
          : this.number(rule.inputTokenPricePerMillion),
      outputTokenPricePerMillion:
        rule.outputTokenPricePerMillion === null
          ? undefined
          : this.number(rule.outputTokenPricePerMillion),
      unitPrice:
        rule.unitPrice === null ? undefined : this.number(rule.unitPrice),
      effectiveFrom: rule.effectiveFrom,
      effectiveTo: rule.effectiveTo ?? undefined,
      notes: rule.notes ?? undefined,
    };
  }

  private async findRule(id: string) {
    const rule = await this.prisma.aiCostRule.findUnique({ where: { id } });
    if (!rule) throw new NotFoundException('AI cost rule not found');
    return rule;
  }

  private presentRule(rule: {
    id: string;
    providerKey: string;
    modelKey: string;
    modality: string;
    currency: string;
    inputTokenPricePerMillion: unknown;
    outputTokenPricePerMillion: unknown;
    unitPrice: unknown;
    effectiveFrom: Date;
    effectiveTo: Date | null;
    version: number;
    status: string;
    notes: string | null;
    reviewNotes: string | null;
    createdBy: string | null;
    reviewedBy: string | null;
    reviewedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      ...rule,
      inputTokenPricePerMillion:
        rule.inputTokenPricePerMillion === null
          ? null
          : this.number(rule.inputTokenPricePerMillion),
      outputTokenPricePerMillion:
        rule.outputTokenPricePerMillion === null
          ? null
          : this.number(rule.outputTokenPricePerMillion),
      unitPrice:
        rule.unitPrice === null ? null : this.number(rule.unitPrice),
      effectiveFrom: rule.effectiveFrom.toISOString(),
      effectiveTo: rule.effectiveTo?.toISOString() ?? null,
      reviewedAt: rule.reviewedAt?.toISOString() ?? null,
      createdAt: rule.createdAt.toISOString(),
      updatedAt: rule.updatedAt.toISOString(),
    };
  }

  private metric(row: RawMetricRow): FinOpsMetricBreakdown {
    return {
      totalCost: this.number(row.total_cost),
      failedSunkCost: this.number(row.failed_sunk_cost),
      callCount: this.number(row.call_count),
      failedCount: this.number(row.failed_count),
      totalTokens: this.number(row.total_tokens),
      averageCallCost: this.number(row.average_call_cost),
    };
  }

  private withShares<T extends FinOpsMetricBreakdown>(
    rows: T[],
    totalCost: number,
  ): Array<T & { sharePercent: number }> {
    return rows.map((row) => ({
      ...row,
      sharePercent: this.sharePercent(row.totalCost, totalCost),
    }));
  }

  private sharePercent(value: number, total: number) {
    if (!(total > 0)) return 0;
    return Math.round((value / total) * 1_000_000) / 10_000;
  }

  private roundCost(value: number) {
    return Math.round(value * 1_000_000) / 1_000_000;
  }

  private workflowAttribution(
    rows: FinOpsWorkflowBreakdownRow[],
    total: FinOpsMetricBreakdown,
  ): FinOpsWorkflowAttribution {
    const attributed = rows.filter((row) => row.attribution === 'workflow');
    const unattributed = rows.filter(
      (row) => row.attribution === 'unattributed',
    );
    const attributedCallCount = attributed.reduce(
      (sum, row) => sum + row.callCount,
      0,
    );
    const attributedCost = this.roundCost(
      attributed.reduce((sum, row) => sum + row.totalCost, 0),
    );
    const attributedRunCount = attributed.reduce(
      (sum, row) => sum + row.runCount,
      0,
    );
    const unattributedCallCount = unattributed.reduce(
      (sum, row) => sum + row.callCount,
      0,
    );
    const unattributedCost = this.roundCost(
      unattributed.reduce((sum, row) => sum + row.totalCost, 0),
    );
    return {
      mode: 'source_type_source_id',
      exactScenarioAttribution: false,
      attributedCallCount,
      attributedCost,
      attributedCostSharePercent: this.sharePercent(
        attributedCost,
        total.totalCost,
      ),
      attributedRunCount,
      unattributedCallCount,
      unattributedCost,
      unattributedCostSharePercent: this.sharePercent(
        unattributedCost,
        total.totalCost,
      ),
      note: WORKFLOW_ATTRIBUTION_NOTE,
    };
  }

  private emptyWorkflowAttribution(): FinOpsWorkflowAttribution {
    return this.workflowAttribution([], this.emptyMetric());
  }

  private providerBreakdown(
    row: RawBreakdownRow,
  ): Omit<FinOpsBreakdownRow, 'sharePercent'> {
    const providerKey = this.optionalText(row.provider_key) ?? 'unknown';
    return {
      key: providerKey,
      label: providerKey,
      providerKey,
      ...this.metric(row),
    };
  }

  private modelBreakdown(
    row: RawBreakdownRow,
  ): Omit<FinOpsBreakdownRow, 'sharePercent'> {
    const providerKey = this.optionalText(row.provider_key) ?? 'unknown';
    const modelKey = this.optionalText(row.model_key) ?? 'unknown';
    return {
      key: `${providerKey}/${modelKey}`,
      label: `${providerKey} / ${modelKey}`,
      providerKey,
      modelKey,
      modality: this.optionalText(row.modality) ?? 'text',
      ...this.metric(row),
    };
  }

  private modalityBreakdown(
    row: RawBreakdownRow,
  ): Omit<FinOpsBreakdownRow, 'sharePercent'> {
    const modality = this.optionalText(row.modality) ?? 'text';
    return {
      key: modality,
      label: modality,
      modality,
      ...this.metric(row),
    };
  }

  private workflowBreakdown(
    row: RawWorkflowRow,
  ): Omit<FinOpsWorkflowBreakdownRow, 'sharePercent'> {
    const workflowId = this.optionalText(row.workflow_id);
    const workflowKey = this.optionalText(row.workflow_key);
    const workflowName = this.optionalText(row.workflow_name);
    const attribution: 'workflow' | 'unattributed' = workflowId
      ? 'workflow'
      : 'unattributed';
    return {
      key: workflowId ? `workflow:${workflowId}` : 'unattributed',
      label: workflowName ?? workflowKey ?? 'unattributed',
      workflowId,
      workflowKey,
      workflowName,
      runCount: this.number(row.run_count),
      attribution,
      ...this.metric(row),
    };
  }

  private routePromptBreakdown(
    row: RawRoutePromptRow,
  ): Omit<FinOpsRoutePromptBreakdownRow, 'sharePercent'> {
    const routeKey = this.optionalText(row.route_key);
    const promptKey = this.optionalText(row.prompt_key);
    const hasEntryPoint = Boolean(routeKey || promptKey);
    return {
      key: hasEntryPoint
        ? `route:${routeKey ?? ''}|prompt:${promptKey ?? ''}`
        : 'unattributed',
      label:
        routeKey && promptKey
          ? `${routeKey} / ${promptKey}`
          : routeKey ?? promptKey ?? 'unattributed',
      routeKey,
      promptKey,
      attribution: hasEntryPoint ? 'route_prompt' : 'unattributed',
      ...this.metric(row),
    };
  }

  private fillDailyTrend(
    period: FinOpsPeriod,
    rows: RawDailyRow[],
  ): FinOpsDailyPoint[] {
    const indexed = new Map(
      rows.map((row) => [this.day(row.day), this.metric(row)]),
    );
    const points: FinOpsDailyPoint[] = [];
    const cursor = new Date(period.from);
    cursor.setUTCHours(0, 0, 0, 0);
    const end = new Date(period.to);
    end.setUTCHours(0, 0, 0, 0);
    while (cursor <= end) {
      const date = cursor.toISOString().slice(0, 10);
      points.push({
        date,
        ...(indexed.get(date) ?? this.emptyMetric()),
      });
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return points;
  }

  private emptyMetric(): FinOpsMetricBreakdown {
    return {
      totalCost: 0,
      failedSunkCost: 0,
      callCount: 0,
      failedCount: 0,
      totalTokens: 0,
      averageCallCost: 0,
    };
  }

  private pagination(query: { page?: number; pageSize?: number }) {
    const page = Number(query.page ?? 1);
    const pageSize = Number(query.pageSize ?? 20);
    return {
      page,
      pageSize,
      skip: (page - 1) * pageSize,
      take: pageSize,
    };
  }

  private number(value: unknown) {
    const parsed = Number(value ?? 0);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  private optionalText(value: unknown) {
    if (value === null || value === undefined) return null;
    const text = String(value).trim();
    return text ? text : null;
  }

  private day(value: unknown) {
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    return String(value ?? '').slice(0, 10);
  }

  private isoDate(value: unknown) {
    if (value instanceof Date) return value.toISOString();
    const date = new Date(String(value ?? ''));
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }

  private writeAudit(
    action: string,
    resourceId: string,
    tenantContext: TenantContext | undefined,
    before: unknown,
    after: unknown,
  ) {
    return this.audit.write({
      action,
      resource: 'ai_cost_rule',
      resourceId,
      appId: tenantContext?.appId,
      tenantId: null,
      userId: tenantContext?.userId,
      before: before as Prisma.InputJsonValue,
      after: after as Prisma.InputJsonValue,
    });
  }
}
