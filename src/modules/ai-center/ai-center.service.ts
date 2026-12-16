import {
  BadRequestException,
  BadGatewayException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  ApiKey,
  AiModel,
  AiModelRoute,
  AiProvider,
  Prisma,
} from "@prisma/client";
import { createHash } from "crypto";
import { ModuleRegistryService } from "../../common/modules/module-registry.service";
import { authenticateOpenApiKey } from "../../common/open-api-key-auth";
import { buildPagination, omitUndefined } from "../../common/prisma-list";
import {
  assertTenantScopedAccess,
  tenantScopedQuery,
} from "../../common/tenant-scope";
import {
  AuthenticatedRequest,
  TenantContext,
} from "../../common/types/authenticated-request";
import { WebhookDeliveryService } from "../developer/webhook-delivery.service";
import { PrismaService } from "../prisma/prisma.service";
import { UsageService } from "../usage/usage.service";
import { UsageReservation } from "../usage/usage.types";
import {
  AiProviderErrorClassification,
  AiProviderAdapter,
  AiProviderRequestError,
  AiProviderResult,
  redactSensitiveText,
} from "./ai-provider.adapter";
import {
  AiRouteModelSource,
  buildAiRouteModelCandidates,
  getAiRouteFallbackModelIds,
  normalizeAiRouteFallbackModelIds,
  withAiRouteFallbackModelIds,
} from "./ai-route-models";
import {
  AiMonitorSummaryDto,
  CreateAiModelDto,
  CreateAiProviderDto,
  CreateAiRouteDto,
  CreatePromptDto,
  CreatePromptVersionDto,
  ListAiCallLogsDto,
  ListAiModelsDto,
  ListAiProvidersDto,
  ListAiRoutesDto,
  ListPromptsDto,
  TestAiProviderDto,
  TestRunPromptDto,
  UpdateAiModelDto,
  UpdateAiProviderDto,
  UpdateAiRouteDto,
  UpdatePromptMetadataDto,
} from "./dto/ai.dto";
import { OpenAiRequestDto } from "./dto/open-ai.dto";
import {
  normalizePromptCategoryFilter,
  normalizePromptMetadataForCreate,
  normalizePromptMetadataForUpdate,
  normalizePromptScenarioKeyFilter,
  normalizePromptTagFilter,
  presentPromptMetadata,
  PromptMetadataFields,
} from "./prompt-metadata";

interface AiMonitorAggregateRow {
  total: number;
  success: number;
  failed: number;
  rejected: number;
  timeoutCount: number;
  errorCount: number;
  fallbackCount: number;
  latencySum: number;
  latencyCount: number;
  totalTokens: number;
  totalCostAmount: number;
  p95DurationMs: number | null;
}

interface AiMonitorReconciliationRow {
  matchedCount: number;
  failedWithCostOrUsageCount: number;
  succeededMissingLedgerCount: number;
  totalDiscrepancyCost: number;
  anomalies: unknown;
}

interface AiMonitorAnomaly {
  aiCallLogId: string;
  usageLedgerId: string | null;
  issueType: "failed_call_charged" | "succeeded_missing_ledger";
  callStatus: string;
  providerKey: string | null;
  modelKey: string | null;
  routeKey: string | null;
  callCostAmount: number;
  ledgerQuantity: number;
  ledgerChargeAmount: number;
  createdAt: string;
  message: string;
  reviewStatus?: string;
}

interface AiCallFilterQuery {
  status?: string;
  providerKey?: string;
  modelKey?: string;
  routeKey?: string;
  promptKey?: string;
  sourceType?: string;
  sourceId?: string;
}

export interface AiCallDiagnosticEvent {
  at: string | null;
  type: string;
  label: string;
  status: string | null;
  detail: string | null;
}

export interface AiModelSelectionAttempt {
  modelId: string;
  providerKey: string | null;
  modelKey: string | null;
  status: "succeeded" | "failed";
  errorCode: string | null;
  retryable: boolean;
  httpStatus: number | null;
}

export type AiModelSelectionExecution<T> =
  | {
      ok: true;
      value: T;
      modelInfo: { model: AiModel; provider: AiProvider };
      attempts: AiModelSelectionAttempt[];
    }
  | {
      ok: false;
      error: unknown;
      lastModelInfo: { model: AiModel; provider: AiProvider } | null;
      attempts: AiModelSelectionAttempt[];
    };

@Injectable()
export class AiCenterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usage: UsageService,
    private readonly adapter: AiProviderAdapter,
    private readonly webhookDelivery: WebhookDeliveryService,
    private readonly moduleRegistry: ModuleRegistryService,
  ) {}

  providers(query: ListAiProvidersDto) {
    const { skip, take } = buildPagination(query);
    return this.prisma.aiProvider.findMany({
      where: omitUndefined({ status: query.status }),
      skip,
      take,
      orderBy: { createdAt: "desc" },
    });
  }

  createProvider(body: CreateAiProviderDto) {
    return this.prisma.aiProvider.create({ data: body as never });
  }

  async updateProvider(id: string, body: UpdateAiProviderDto) {
    await this.ensureProvider(id);
    if (body.status === "disabled" || body.status === "archived") {
      await this.assertProviderCanBeDisabled(id);
    }
    return this.prisma.aiProvider.update({
      where: { id },
      data: body as never,
    });
  }

  async disableProvider(id: string) {
    await this.ensureProvider(id);
    await this.assertProviderCanBeDisabled(id);
    return this.prisma.aiProvider.update({
      where: { id },
      data: { status: "disabled" },
    });
  }

  models(query: ListAiModelsDto) {
    const { skip, take } = buildPagination(query);
    return this.prisma.aiModel.findMany({
      where: omitUndefined({
        providerId: query.providerId,
        status: query.status,
        modality: query.modality,
      }),
      skip,
      take,
      orderBy: { createdAt: "desc" },
    });
  }

  async createModel(body: CreateAiModelDto) {
    const provider = await this.ensureProvider(body.providerId);
    if (provider.status !== "active") {
      throw new BadRequestException("AI provider is not active");
    }
    return this.prisma.aiModel.create({ data: body as never });
  }

  async updateModel(id: string, body: UpdateAiModelDto) {
    const model = await this.ensureModel(id);
    if (body.providerId && body.providerId !== model.providerId) {
      const provider = await this.ensureProvider(body.providerId);
      if (provider.status !== "active") {
        throw new BadRequestException("AI provider is not active");
      }
    }
    if (body.status === "disabled" || body.status === "archived") {
      await this.assertModelCanBeDisabled(id);
    }
    return this.prisma.aiModel.update({
      where: { id },
      data: body as never,
    });
  }

  async routes(query: ListAiRoutesDto, tenantContext?: TenantContext) {
    const { skip, take } = buildPagination(query);
    const scope = tenantScopedQuery(query, tenantContext);
    const rows = await this.prisma.aiModelRoute.findMany({
      where: omitUndefined({
        appId: scope.appId,
        tenantId: scope.tenantId,
        routeKey: query.routeKey,
        status: query.status,
      }),
      skip,
      take,
      orderBy: { updatedAt: "desc" },
    });
    return rows.map((route) => this.routeView(route));
  }

  async createRoute(body: CreateAiRouteDto, tenantContext?: TenantContext) {
    const primaryModelId = body.primaryModelId.trim();
    const primaryModel = await this.prisma.aiModel.findUnique({
      where: { id: primaryModelId },
    });
    if (!primaryModel)
      throw new BadRequestException("Primary AI model not found");
    if (primaryModel.status !== "active") {
      throw new BadRequestException("Primary AI model is not active");
    }

    const fallbackModelIds =
      body.fallbackModelIds !== undefined
        ? normalizeAiRouteFallbackModelIds(
            body.fallbackModelIds,
            primaryModelId,
          )
        : normalizeAiRouteFallbackModelIds(
            getAiRouteFallbackModelIds({
              fallbackModelId: body.fallbackModelId,
              config: body.config,
            }),
            primaryModelId,
          );
    const legacyFallbackModelId = fallbackModelIds[0] ?? null;
    await this.assertRouteModelsActive(primaryModelId, fallbackModelIds);
    const config = withAiRouteFallbackModelIds(
      body.config,
      fallbackModelIds,
    );

    const scope = await this.resolveAdminScope(body, tenantContext);
    const appId = scope.appId;
    const tenantId = scope.tenantId;
    await this.ensureAppTenant(appId, tenantId);
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.aiModelRoute.findFirst({
        where: { appId, tenantId, routeKey: body.routeKey },
      });
      if (existing) {
        const updated = await tx.aiModelRoute.update({
          where: { id: existing.id },
          data: {
            primaryModelId,
            fallbackModelId: legacyFallbackModelId,
            config: config as never,
            status: body.status ?? "active",
          } as never,
        });
        return this.routeView(updated);
      }
      const created = await tx.aiModelRoute.create({
        data: {
          appId,
          tenantId,
          routeKey: body.routeKey,
          primaryModelId,
          fallbackModelId: legacyFallbackModelId,
          config: config as never,
          status: body.status ?? "active",
        } as never,
      });
      return this.routeView(created);
    });
  }

  async updateRoute(
    id: string,
    body: UpdateAiRouteDto,
    tenantContext?: TenantContext,
  ) {
    const route = await this.prisma.aiModelRoute.findUnique({ where: { id } });
    if (!route) throw new NotFoundException("AI route not found");
    this.assertRouteAccess(route, tenantContext);

    const primaryModelId =
      body.primaryModelId?.trim() || route.primaryModelId;
    const configuredFallbackModelIds = normalizeAiRouteFallbackModelIds(
      getAiRouteFallbackModelIds(route),
      primaryModelId,
    );
    const fallbackModelIds =
      body.fallbackModelIds !== undefined
        ? normalizeAiRouteFallbackModelIds(
            body.fallbackModelIds,
            primaryModelId,
          )
        : body.fallbackModelId !== undefined
          ? normalizeAiRouteFallbackModelIds(
              [body.fallbackModelId],
              primaryModelId,
            )
          : body.config !== undefined
            ? normalizeAiRouteFallbackModelIds(
                getAiRouteFallbackModelIds({
                  fallbackModelId: route.fallbackModelId,
                  config: body.config,
                }),
                primaryModelId,
              )
            : configuredFallbackModelIds;
    const fallbackModelId =
      body.fallbackModelIds !== undefined
        ? (fallbackModelIds[0] ?? null)
        : body.fallbackModelId !== undefined
          ? body.fallbackModelId.trim() || null
          : body.config !== undefined
            ? (fallbackModelIds[0] ?? null)
            : route.fallbackModelId;
    const targetStatus = body.status ?? route.status;
    if (targetStatus === "active") {
      await this.assertRouteModelsActive(primaryModelId, fallbackModelIds);
    }

    const scope =
      body.appId !== undefined || body.tenantId !== undefined
        ? await this.resolveAdminScope(
            {
              appId: body.appId ?? route.appId ?? undefined,
              tenantId: body.tenantId ?? route.tenantId ?? undefined,
            },
            tenantContext,
          )
        : { appId: route.appId, tenantId: route.tenantId };
    await this.ensureAppTenant(scope.appId, scope.tenantId);

    const config = withAiRouteFallbackModelIds(
      body.config !== undefined ? body.config : route.config,
      fallbackModelIds,
    );
    const updated = await this.prisma.aiModelRoute.update({
      where: { id },
      data: {
        appId: scope.appId,
        tenantId: scope.tenantId,
        routeKey: body.routeKey,
        primaryModelId,
        fallbackModelId,
        status: targetStatus,
        config: config as never,
      } as never,
    });
    return this.routeView(updated);
  }

  async prompts(query: ListPromptsDto, tenantContext?: TenantContext) {
    const { skip, take } = buildPagination(query);
    const scope = tenantScopedQuery(query, tenantContext);
    const category = normalizePromptCategoryFilter(query.category);
    const tag = normalizePromptTagFilter(query.tag);
    const scenarioKey = normalizePromptScenarioKeyFilter(query.scenarioKey);
    const where = omitUndefined({
      appId: scope.appId,
      tenantId: scope.tenantId,
      status: query.status,
      category,
      ...(tag ? { tags: { has: tag } } : {}),
      ...(scenarioKey
        ? { applicableScenarioKeys: { has: scenarioKey } }
        : {}),
      ...(query.search
        ? {
            OR: [
              {
                promptKey: {
                  contains: query.search.trim(),
                  mode: "insensitive" as const,
                },
              },
              {
                name: {
                  contains: query.search.trim(),
                  mode: "insensitive" as const,
                },
              },
              {
                description: {
                  contains: query.search.trim(),
                  mode: "insensitive" as const,
                },
              },
            ],
          }
        : {}),
    });
    const items = await this.prisma.prompt.findMany({
      where,
      skip,
      take,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    if (!query.paginated) return items;
    const total = await this.prisma.prompt.count({ where });
    return {
      items,
      page: Number(query.page ?? 1),
      pageSize: Number(query.pageSize ?? 20),
      total,
      hasMore: skip + items.length < total,
    };
  }

  async promptDetail(promptId: string, tenantContext?: TenantContext) {
    const prompt = await this.findPromptForAdmin(promptId, tenantContext);
    const versions = await this.prisma.promptVersion.findMany({
      where: { promptId },
      orderBy: [{ version: "desc" }, { id: "desc" }],
      take: 50,
    });
    return { prompt: this.promptView(prompt), versions };
  }

  async createPrompt(body: CreatePromptDto, tenantContext?: TenantContext) {
    const scope = await this.resolveAdminScope(body, tenantContext);
    await this.ensureAppTenant(scope.appId, scope.tenantId);
    const metadata = normalizePromptMetadataForCreate(body);
    const created = await this.prisma.prompt.create({
      data: {
        appId: scope.appId,
        tenantId: scope.tenantId,
        promptKey: body.promptKey,
        name: body.name,
        description: body.description,
        category: metadata.category,
        tags: metadata.tags,
        applicableScenarioKeys: metadata.applicableScenarioKeys,
        contextPolicy: { ...metadata.contextPolicy },
      },
    });
    return this.promptView(created);
  }

  async updatePromptMetadata(
    promptId: string,
    body: UpdatePromptMetadataDto,
    tenantContext?: TenantContext,
  ) {
    const prompt = await this.findPromptForAdmin(promptId, tenantContext);
    const metadata = normalizePromptMetadataForUpdate(body, prompt);
    const data: Prisma.PromptUpdateInput = {};
    if (metadata.category !== undefined) data.category = metadata.category;
    if (metadata.tags !== undefined) data.tags = metadata.tags;
    if (metadata.applicableScenarioKeys !== undefined) {
      data.applicableScenarioKeys = metadata.applicableScenarioKeys;
    }
    if (metadata.contextPolicy !== undefined) {
      data.contextPolicy = { ...metadata.contextPolicy };
    }
    const updated = await this.prisma.prompt.update({
      where: { id: promptId },
      data,
    });
    return this.promptView(updated);
  }

  async promptVersions(promptId: string, tenantContext?: TenantContext) {
    await this.findPromptForAdmin(promptId, tenantContext);
    return this.prisma.promptVersion.findMany({
      where: { promptId },
      orderBy: { version: "desc" },
    });
  }

  async createPromptVersion(
    promptId: string,
    body: CreatePromptVersionDto,
    tenantContext?: TenantContext,
  ) {
    await this.findPromptForAdmin(promptId, tenantContext);
    const version =
      body.version ??
      ((
        await this.prisma.promptVersion.aggregate({
          where: { promptId },
          _max: { version: true },
        })
      )._max.version ?? 0) + 1;
    return this.prisma.promptVersion.create({
      data: {
        promptId,
        version,
        content: body.content,
        variables: body.variables as never,
        status: body.status ?? "draft",
      },
    });
  }

  async publishPrompt(
    promptId: string,
    version: number,
    tenantContext?: TenantContext,
  ) {
    await this.findPromptForAdmin(promptId, tenantContext);
    const promptVersion = await this.prisma.promptVersion.findUnique({
      where: { promptId_version: { promptId, version } },
    });
    if (!promptVersion)
      throw new BadRequestException("Prompt version not found");
    return this.prisma.$transaction(async (tx) => {
      await tx.promptVersion.updateMany({
        where: { promptId },
        data: { status: "archived" },
      });
      await tx.promptVersion.update({
        where: { promptId_version: { promptId, version } },
        data: { status: "published" },
      });
      return tx.prompt.update({
        where: { id: promptId },
        data: { currentVersion: version, status: "active" },
      });
    });
  }

  async callLogs(query: ListAiCallLogsDto, tenantContext?: TenantContext) {
    const { skip, take } = buildPagination(query);
    const scope = this.aiCallScope(query, tenantContext);
    const where = this.aiCallLogWhere(
      scope,
      query,
      this.createdAtRange({ from: query.from, to: query.to }),
    );
    const rows = await this.prisma.aiCallLog.findMany({
      where,
      skip,
      take,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    const items = rows.map((item) => this.redactCallError(item));
    if (!query.paginated) return items;
    const total = await this.prisma.aiCallLog.count({ where });
    return {
      items,
      page: Number(query.page ?? 1),
      pageSize: Number(query.pageSize ?? 20),
      total,
      hasMore: skip + items.length < total,
    };
  }

  async callDetail(callId: string, tenantContext?: TenantContext) {
    const call = await this.prisma.aiCallLog.findUnique({
      where: { id: callId },
    });
    if (!call) throw new NotFoundException("AI call not found");
    assertTenantScopedAccess(
      call,
      tenantContext,
      "AI call is outside tenant context",
    );
    const usageLedger = this.prisma.usageLedger?.findMany
      ? await this.prisma.usageLedger.findMany({
          where: {
            appId: call.appId,
            ...(call.tenantId ? { tenantId: call.tenantId } : {}),
            sourceType: "ai_call",
            sourceId: call.id,
          },
          select: {
            id: true,
            featureKey: true,
            metric: true,
            quantity: true,
            costAmount: true,
            chargeAmount: true,
            occurredAt: true,
          },
          orderBy: { occurredAt: "desc" },
        })
      : [];
    const operations =
      typeof this.prisma.aiCallOperation?.findMany === "function"
        ? await this.prisma.aiCallOperation.findMany({
            where: {
              aiCallLogId: call.id,
              appId: call.appId,
              ...(call.tenantId ? { tenantId: call.tenantId } : {}),
            },
            select: {
              id: true,
              type: true,
              status: true,
              reviewStatus: true,
              note: true,
              errorMessage: true,
              createdAt: true,
              completedAt: true,
            },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            take: 50,
          })
        : [];
    const errorMessage = redactSensitiveText(call.errorMessage);
    const hasUsageCharge =
      usageLedger.length > 0 || Number(call.costAmount ?? 0) > 0;
    const usageReconciled =
      call.status === "succeeded"
        ? usageLedger.length > 0
        : ["running", "queued", "pending"].includes(call.status)
          ? undefined
          : !hasUsageCharge;
    const usageStatus =
      usageReconciled === undefined
        ? "pending"
        : usageReconciled
          ? "reconciled"
          : "mismatch";
    const diagnosticTimeline: AiCallDiagnosticEvent[] = [
      {
        at: this.isoDateValue(call.createdAt),
        type: "created",
        label: "调用已创建",
        status: call.status,
        detail:
          call.status === "succeeded"
            ? "模型调用成功完成"
            : `当前状态：${call.status}`,
      },
      ...(errorMessage
        ? [
            {
              at: this.isoDateValue(call.createdAt),
              type: "error",
              label: "调用异常",
              status: call.status,
              detail: errorMessage,
            },
          ]
        : []),
      ...operations.map((operation) => ({
        at: this.isoDateValue(
          operation.completedAt ?? operation.createdAt,
        ),
        type: String(operation.type),
        label: this.aiCallOperationLabel(operation.type),
        status: operation.reviewStatus
          ? `${operation.status} · ${operation.reviewStatus}`
          : operation.status,
        detail: redactSensitiveText(
          operation.note ?? operation.errorMessage,
        ),
      })),
      ...usageLedger.map((ledger) => ({
        at: this.isoDateValue(ledger.occurredAt),
        type: "usage",
        label: "Usage 入账",
        status: "recorded",
        detail: `${ledger.featureKey} · ${ledger.metric} × ${ledger.quantity}`,
      })),
    ].sort((left, right) =>
      String(left.at ?? "").localeCompare(String(right.at ?? "")),
    );
    return {
      ...call,
      errorMessage,
      errorClassification: this.classifyAiCallError(
        call.status,
        errorMessage,
      ),
      usageReconciled,
      usageStatus,
      usageLedger,
      diagnosticTimeline,
    };
  }

  async monitorSummary(
    query: AiMonitorSummaryDto,
    tenantContext?: TenantContext,
  ) {
    const scope = this.aiCallScope(query, tenantContext);
    if (typeof this.prisma.$queryRaw !== "function") {
      return this.monitorSummaryCompatibility(scope, query);
    }
    return this.monitorSummaryAggregated(scope, query);
  }

  private async monitorSummaryAggregated(
    scope: { appId?: string; tenantId?: string },
    query: AiMonitorSummaryDto,
  ) {
    const createdAt = this.createdAtRange(query);
    const logConditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
    const ledgerConditions: Prisma.Sql[] = [
      Prisma.sql`"source_type" = 'ai_call'`,
    ];
    if (scope.appId) {
      logConditions.push(Prisma.sql`"app_id" = ${scope.appId}`);
      ledgerConditions.push(Prisma.sql`"app_id" = ${scope.appId}`);
    }
    if (scope.tenantId) {
      logConditions.push(Prisma.sql`"tenant_id" = ${scope.tenantId}`);
      ledgerConditions.push(Prisma.sql`"tenant_id" = ${scope.tenantId}`);
    }
    if (createdAt?.gte) {
      logConditions.push(Prisma.sql`"created_at" >= ${createdAt.gte}`);
      ledgerConditions.push(
        Prisma.sql`"occurred_at" >= ${createdAt.gte}`,
      );
    }
    if (createdAt?.lt) {
      logConditions.push(Prisma.sql`"created_at" < ${createdAt.lt}`);
      ledgerConditions.push(
        Prisma.sql`"occurred_at" < ${createdAt.lt}`,
      );
    }
    this.appendAiCallSqlFilters(logConditions, query);
    const logWhere = Prisma.join(logConditions, " AND ");
    const ledgerWhere = Prisma.join(ledgerConditions, " AND ");

    const routesWithFallback =
      typeof this.prisma.aiModelRoute?.findMany === "function"
        ? await this.prisma.aiModelRoute.findMany({
            where: {
              ...scope,
              fallbackModelId: { not: null },
            },
            select: {
              routeKey: true,
              fallbackModelId: true,
            },
          })
        : [];
    const fallbackModelIds = [
      ...new Set(
        routesWithFallback
          .map((route) => route.fallbackModelId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const fallbackModels =
      fallbackModelIds.length &&
      typeof this.prisma.aiModel?.findMany === "function"
        ? await this.prisma.aiModel.findMany({
            where: { id: { in: fallbackModelIds } },
            select: { id: true, modelKey: true },
          })
        : [];
    const fallbackModelKeyById = new Map(
      fallbackModels.map((model) => [model.id, model.modelKey]),
    );
    const fallbackKeysByRoute = new Map<string, string[]>();
    for (const route of routesWithFallback) {
      if (!route.fallbackModelId) continue;
      const modelKey = fallbackModelKeyById.get(route.fallbackModelId);
      if (!modelKey) continue;
      const keys = fallbackKeysByRoute.get(route.routeKey) ?? [];
      if (!keys.includes(modelKey)) keys.push(modelKey);
      fallbackKeysByRoute.set(route.routeKey, keys);
    }
    const fallbackConditions: Prisma.Sql[] = [
      Prisma.sql`"status" = 'fallback'`,
      Prisma.sql`"error_message" ILIKE '%fallback%'`,
    ];
    for (const [routeKey, modelKeys] of fallbackKeysByRoute) {
      fallbackConditions.push(
        Prisma.sql`(
          "route_key" = ${routeKey}
          AND "model_key" IN (${Prisma.join(
            modelKeys.map((modelKey) => Prisma.sql`${modelKey}`),
          )})
        )`,
      );
    }
    const fallbackWhere = Prisma.join(fallbackConditions, " OR ");

    const recentFailureStatus = this.normalizedFilter(query.status);
    const recentFailurePromise =
      recentFailureStatus === "succeeded"
        ? Promise.resolve([])
        : (() => {
            const where = this.aiCallLogWhere(scope, query, createdAt);
            if (!recentFailureStatus) {
              where.status = { not: "succeeded" };
            }
            return this.prisma.aiCallLog.findMany({
              where,
              take: 10,
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
              select: {
                id: true,
                tenantId: true,
                sourceType: true,
                sourceId: true,
                providerKey: true,
                modelKey: true,
                routeKey: true,
                promptKey: true,
                status: true,
                latencyMs: true,
                totalTokens: true,
                costAmount: true,
                errorMessage: true,
                createdAt: true,
              },
            });
          })();

    const [aggregateRows, reconciliationRows, recentFailures] =
      await Promise.all([
        this.prisma.$queryRaw<AiMonitorAggregateRow[]>(Prisma.sql`
          WITH filtered AS (
            SELECT *
            FROM "ai_call_logs"
            WHERE ${logWhere}
          )
          SELECT
            COUNT(*)::int AS "total",
            COUNT(*) FILTER (WHERE "status" = 'succeeded')::int AS "success",
            COUNT(*) FILTER (WHERE "status" <> 'succeeded')::int AS "failed",
            COUNT(*) FILTER (WHERE "status" = 'rejected')::int AS "rejected",
            COUNT(*) FILTER (
              WHERE
                "status" <> 'succeeded'
                AND "status" <> 'rejected'
                AND (
                  "status" = 'timeout'
                  OR COALESCE("error_message", '') ~* 'timeout|timed out|etimedout|504'
                )
            )::int AS "timeoutCount",
            COUNT(*) FILTER (
              WHERE
                "status" <> 'succeeded'
                AND "status" <> 'rejected'
                AND NOT (
                  "status" = 'timeout'
                  OR COALESCE("error_message", '') ~* 'timeout|timed out|etimedout|504'
                )
            )::int AS "errorCount",
            (SELECT COUNT(*)::int FROM filtered WHERE ${fallbackWhere}) AS "fallbackCount",
            COALESCE(SUM("latency_ms") FILTER (WHERE "latency_ms" IS NOT NULL), 0)::float8
              AS "latencySum",
            COUNT("latency_ms")::int AS "latencyCount",
            COALESCE(SUM("total_tokens"), 0)::float8 AS "totalTokens",
            COALESCE(SUM("cost_amount"), 0)::float8 AS "totalCostAmount",
            percentile_cont(0.95) WITHIN GROUP (ORDER BY "latency_ms")::float8
              AS "p95DurationMs"
          FROM filtered
        `),
        this.prisma.$queryRaw<AiMonitorReconciliationRow[]>(Prisma.sql`
          WITH filtered AS (
            SELECT *
            FROM "ai_call_logs"
            WHERE ${logWhere}
          ),
          ledger AS (
            SELECT
              "source_id",
              MIN("id") AS "id",
              SUM("quantity")::float8 AS "quantity",
              SUM("cost_amount")::float8 AS "costAmount",
              SUM("charge_amount")::float8 AS "chargeAmount"
            FROM "usage_ledger"
            WHERE ${ledgerWhere}
            GROUP BY "source_id"
          ),
          classified AS (
            SELECT
              call_log."id",
              call_log."status",
              call_log."provider_key",
              call_log."model_key",
              call_log."route_key",
              call_log."cost_amount",
              call_log."created_at",
              ledger."source_id" AS "ledger_source_id",
              ledger."id" AS "ledger_id",
              ledger."quantity",
              ledger."costAmount" AS "ledger_cost_amount",
              ledger."chargeAmount" AS "ledger_charge_amount",
              CASE
                WHEN call_log."status" = 'succeeded'
                  THEN ledger."source_id" IS NULL
                ELSE (
                  COALESCE(call_log."cost_amount", 0) > 0
                  OR COALESCE(ledger."quantity", 0) > 0
                  OR COALESCE(ledger."costAmount", 0) > 0
                  OR COALESCE(ledger."chargeAmount", 0) > 0
                )
              END AS "is_anomaly"
            FROM filtered AS call_log
            LEFT JOIN ledger ON ledger."source_id" = call_log."id"
          ),
          anomalies AS (
            SELECT *
            FROM classified
            WHERE "is_anomaly"
            ORDER BY "created_at" DESC
            LIMIT 20
          )
          SELECT
            COUNT(*) FILTER (
              WHERE "status" = 'succeeded' AND "ledger_source_id" IS NOT NULL
            )::int AS "matchedCount",
            COUNT(*) FILTER (
              WHERE "status" <> 'succeeded' AND "is_anomaly"
            )::int AS "failedWithCostOrUsageCount",
            COUNT(*) FILTER (
              WHERE "status" = 'succeeded' AND "is_anomaly"
            )::int AS "succeededMissingLedgerCount",
            COALESCE(SUM(
              CASE
                WHEN "status" <> 'succeeded' AND "is_anomaly"
                  THEN GREATEST(
                    COALESCE("cost_amount", 0),
                    COALESCE("ledger_charge_amount", 0),
                    COALESCE("ledger_cost_amount", 0)
                  )
                ELSE 0
              END
            ), 0)::float8 AS "totalDiscrepancyCost",
            COALESCE(
              (
                SELECT json_agg(
                  json_build_object(
                    'aiCallLogId', anomaly."id",
                    'usageLedgerId', anomaly."ledger_id",
                    'issueType',
                      CASE
                        WHEN anomaly."status" = 'succeeded'
                          THEN 'succeeded_missing_ledger'
                        ELSE 'failed_call_charged'
                      END,
                    'callStatus', anomaly."status",
                    'providerKey', anomaly."provider_key",
                    'modelKey', anomaly."model_key",
                    'routeKey', anomaly."route_key",
                    'callCostAmount', COALESCE(anomaly."cost_amount", 0)::float8,
                    'ledgerQuantity', COALESCE(anomaly."quantity", 0)::float8,
                    'ledgerChargeAmount', COALESCE(anomaly."ledger_charge_amount", 0)::float8,
                    'createdAt', anomaly."created_at",
                    'message',
                      CASE
                        WHEN anomaly."status" = 'succeeded'
                          THEN 'Succeeded AI call has no matching usage_ledger record'
                        ELSE 'Non-succeeded AI call still recorded cost or usage'
                      END
                  )
                  ORDER BY anomaly."created_at" DESC
                )
                FROM anomalies AS anomaly
              ),
              '[]'::json
            ) AS "anomalies"
          FROM classified
        `),
        recentFailurePromise,
      ]);

    const aggregate = aggregateRows[0] ?? {
      total: 0,
      success: 0,
      failed: 0,
      rejected: 0,
      timeoutCount: 0,
      errorCount: 0,
      fallbackCount: 0,
      latencySum: 0,
      latencyCount: 0,
      totalTokens: 0,
      totalCostAmount: 0,
      p95DurationMs: null,
    };
    const reconciliation = reconciliationRows[0] ?? {
      matchedCount: 0,
      failedWithCostOrUsageCount: 0,
      succeededMissingLedgerCount: 0,
      totalDiscrepancyCost: 0,
      anomalies: [],
    };
    const rawAnomalies: AiMonitorAnomaly[] = Array.isArray(
      reconciliation.anomalies,
    )
      ? (reconciliation.anomalies as AiMonitorAnomaly[])
      : [];
    const anomalyIds = rawAnomalies
      .map((anomaly) => anomaly.aiCallLogId)
      .filter(Boolean);
    const reviewOperations =
      anomalyIds.length &&
      typeof this.prisma.aiCallOperation?.findMany === "function"
        ? await this.prisma.aiCallOperation.findMany({
            where: {
              aiCallLogId: { in: anomalyIds },
              ...(scope.appId ? { appId: scope.appId } : {}),
              ...(scope.tenantId ? { tenantId: scope.tenantId } : {}),
              reviewStatus: { not: null },
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            select: {
              aiCallLogId: true,
              reviewStatus: true,
            },
          })
        : [];
    const reviewStatusByCall = new Map<string, string>();
    for (const operation of reviewOperations) {
      if (
        operation.reviewStatus &&
        !reviewStatusByCall.has(operation.aiCallLogId)
      ) {
        reviewStatusByCall.set(
          operation.aiCallLogId,
          operation.reviewStatus,
        );
      }
    }
    const anomalies = rawAnomalies.map((anomaly) => ({
      ...anomaly,
      callCostAmount: Number(anomaly.callCostAmount ?? 0),
      ledgerQuantity: Number(anomaly.ledgerQuantity ?? 0),
      ledgerChargeAmount: Number(anomaly.ledgerChargeAmount ?? 0),
      reviewStatus:
        reviewStatusByCall.get(anomaly.aiCallLogId) ?? "open",
    }));
    const total = Number(aggregate.total ?? 0);
    const success = Number(aggregate.success ?? 0);
    const successRate =
      total > 0 ? Math.round((success / total) * 10000) / 100 : 0;
    const totalCostAmount = Number(aggregate.totalCostAmount ?? 0);
    const totalDiscrepancyCost = Number(
      reconciliation.totalDiscrepancyCost ?? 0,
    );
    const failedWithCostOrUsageCount = Number(
      reconciliation.failedWithCostOrUsageCount ?? 0,
    );
    const succeededMissingLedgerCount = Number(
      reconciliation.succeededMissingLedgerCount ?? 0,
    );

    return {
      windowDays: query.days ?? null,
      successRate,
      failures: Number(aggregate.failed ?? 0),
      p95DurationMs:
        aggregate.p95DurationMs === null
          ? null
          : Number(aggregate.p95DurationMs),
      cost: Math.round(totalCostAmount * 1_000_000) / 1_000_000,
      reconciliationAnomalies:
        failedWithCostOrUsageCount + succeededMissingLedgerCount,
      metrics: {
        total,
        success,
        failed: Number(aggregate.failed ?? 0),
        rejected: Number(aggregate.rejected ?? 0),
        timeoutCount: Number(aggregate.timeoutCount ?? 0),
        errorCount: Number(aggregate.errorCount ?? 0),
        fallbackCount: Number(aggregate.fallbackCount ?? 0),
        successRate,
        avgLatencyMs:
          Number(aggregate.latencyCount ?? 0) > 0
            ? Math.round(
                Number(aggregate.latencySum ?? 0) /
                  Number(aggregate.latencyCount),
              )
            : 0,
        p95DurationMs:
          aggregate.p95DurationMs === null
            ? null
            : Number(aggregate.p95DurationMs),
        totalTokens: Number(aggregate.totalTokens ?? 0),
        totalCostAmount:
          Math.round(totalCostAmount * 1_000_000) / 1_000_000,
      },
      reconciliation: {
        matchedCount: Number(reconciliation.matchedCount ?? 0),
        failedWithCostOrUsageCount,
        succeededMissingLedgerCount,
        statusMismatchCount:
          failedWithCostOrUsageCount + succeededMissingLedgerCount,
        totalDiscrepancyCost:
          Math.round(totalDiscrepancyCost * 1_000_000) / 1_000_000,
        anomalies,
      },
      recentFailures: recentFailures.map((failure) => ({
        ...failure,
        errorMessage: redactSensitiveText(failure.errorMessage),
        createdAt: failure.createdAt.toISOString(),
      })),
    };
  }

  private async monitorSummaryCompatibility(
    scope: { appId?: string; tenantId?: string },
    query: AiMonitorSummaryDto,
  ) {
    const createdAt = this.createdAtRange(query);

    const [logs, ledgers, routesWithFallback] = await Promise.all([
      this.prisma.aiCallLog.findMany({
        where: this.aiCallLogWhere(scope, query, createdAt),
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: {
          id: true,
          appId: true,
          tenantId: true,
          providerKey: true,
          modelKey: true,
          routeKey: true,
          promptKey: true,
          totalTokens: true,
          costAmount: true,
          latencyMs: true,
          status: true,
          errorMessage: true,
          createdAt: true,
        },
      }),
      this.prisma.usageLedger?.findMany
        ? this.prisma.usageLedger.findMany({
            where: {
              ...scope,
              sourceType: "ai_call",
              ...(createdAt ? { occurredAt: createdAt } : {}),
            },
            select: {
              id: true,
              sourceId: true,
              quantity: true,
              costAmount: true,
              chargeAmount: true,
              occurredAt: true,
            },
          })
        : Promise.resolve([]),
      this.prisma.aiModelRoute?.findMany
        ? this.prisma.aiModelRoute.findMany({
            where: {
              ...scope,
              fallbackModelId: { not: null },
            },
            select: {
              routeKey: true,
              fallbackModelId: true,
            },
          })
        : Promise.resolve([]),
    ]);

    const fallbackModelIds = [
      ...new Set(
        routesWithFallback
          .map((route) => route.fallbackModelId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const fallbackModels =
      fallbackModelIds.length && this.prisma.aiModel?.findMany
        ? await this.prisma.aiModel.findMany({
            where: { id: { in: fallbackModelIds } },
            select: { id: true, modelKey: true },
          })
        : [];
    const fallbackModelKeyById = new Map(
      fallbackModels.map((model) => [model.id, model.modelKey]),
    );
    const fallbackKeysByRoute = new Map<string, Set<string>>();
    for (const route of routesWithFallback) {
      if (!route.fallbackModelId) continue;
      const modelKey = fallbackModelKeyById.get(route.fallbackModelId);
      if (!modelKey) continue;
      const set = fallbackKeysByRoute.get(route.routeKey) ?? new Set<string>();
      set.add(modelKey);
      fallbackKeysByRoute.set(route.routeKey, set);
    }

    const ledgerBySourceId = new Map<
      string,
      {
        id: string;
        quantity: number;
        costAmount: number;
        chargeAmount: number;
      }
    >();
    for (const entry of ledgers) {
      if (!entry.sourceId) continue;
      const current = ledgerBySourceId.get(entry.sourceId) ?? {
        id: entry.id,
        quantity: 0,
        costAmount: 0,
        chargeAmount: 0,
      };
      current.quantity += Number(entry.quantity ?? 0);
      current.costAmount += Number(entry.costAmount ?? 0);
      current.chargeAmount += Number(entry.chargeAmount ?? 0);
      ledgerBySourceId.set(entry.sourceId, current);
    }

    let success = 0;
    let failed = 0;
    let rejected = 0;
    let timeoutCount = 0;
    let errorCount = 0;
    let fallbackCount = 0;
    let latencySum = 0;
    let latencyCount = 0;
    let totalTokens = 0;
    let totalCostAmount = 0;
    const latencies: number[] = [];

    let matchedCount = 0;
    let failedWithCostOrUsageCount = 0;
    let succeededMissingLedgerCount = 0;
    let totalDiscrepancyCost = 0;
    const anomalies: Array<{
      aiCallLogId: string;
      usageLedgerId: string | null;
      issueType: "failed_call_charged" | "succeeded_missing_ledger";
      callStatus: string;
      providerKey: string | null;
      modelKey: string | null;
      routeKey: string | null;
      callCostAmount: number;
      ledgerQuantity: number;
      ledgerChargeAmount: number;
      createdAt: string;
      message: string;
    }> = [];

    const recentFailures: Array<{
      id: string;
      providerKey: string | null;
      modelKey: string | null;
      routeKey: string | null;
      promptKey: string | null;
      status: string;
      latencyMs: number | null;
      totalTokens: number | null;
      errorMessage: string | null;
      createdAt: string;
    }> = [];

    for (const log of logs) {
      const status = log.status ?? "unknown";
      const isSuccess = status === "succeeded";
      const isRejected = status === "rejected";
      const isTimeout =
        !isSuccess &&
        (status === "timeout" ||
          /timeout|timed out|etimedout|504/i.test(log.errorMessage ?? ""));
      const isFallback =
        status === "fallback" ||
        Boolean(
          log.routeKey &&
          log.modelKey &&
          fallbackKeysByRoute.get(log.routeKey)?.has(log.modelKey),
        ) ||
        /fallback/i.test(log.errorMessage ?? "");

      if (isSuccess) {
        success += 1;
      } else {
        failed += 1;
        if (isRejected) {
          rejected += 1;
        } else if (isTimeout) {
          timeoutCount += 1;
        } else {
          errorCount += 1;
        }
        if (recentFailures.length < 10) {
          recentFailures.push({
            id: log.id,
            providerKey: log.providerKey ?? null,
            modelKey: log.modelKey ?? null,
            routeKey: log.routeKey ?? null,
            promptKey: log.promptKey ?? null,
            status,
            latencyMs: log.latencyMs ?? null,
            totalTokens: log.totalTokens ?? null,
            errorMessage: redactSensitiveText(log.errorMessage),
            createdAt: log.createdAt.toISOString(),
          });
        }
      }

      if (isFallback) fallbackCount += 1;
      if (typeof log.latencyMs === "number" && Number.isFinite(log.latencyMs)) {
        latencySum += log.latencyMs;
        latencyCount += 1;
        latencies.push(log.latencyMs);
      }
      totalTokens += Number(log.totalTokens ?? 0);
      const callCost = Number(log.costAmount ?? 0);
      totalCostAmount += callCost;

      const ledger = ledgerBySourceId.get(log.id);
      if (isSuccess) {
        if (ledger) {
          matchedCount += 1;
        } else {
          succeededMissingLedgerCount += 1;
          anomalies.push({
            aiCallLogId: log.id,
            usageLedgerId: null,
            issueType: "succeeded_missing_ledger",
            callStatus: status,
            providerKey: log.providerKey ?? null,
            modelKey: log.modelKey ?? null,
            routeKey: log.routeKey ?? null,
            callCostAmount: callCost,
            ledgerQuantity: 0,
            ledgerChargeAmount: 0,
            createdAt: log.createdAt.toISOString(),
            message: "Succeeded AI call has no matching usage_ledger record",
          });
        }
      } else {
        const hasLedgerCharge = Boolean(
          ledger &&
          (ledger.quantity > 0 ||
            ledger.costAmount > 0 ||
            ledger.chargeAmount > 0),
        );
        if (callCost > 0 || hasLedgerCharge) {
          failedWithCostOrUsageCount += 1;
          const discrepancy = Math.max(
            callCost,
            ledger?.chargeAmount ?? 0,
            ledger?.costAmount ?? 0,
          );
          totalDiscrepancyCost += discrepancy;
          anomalies.push({
            aiCallLogId: log.id,
            usageLedgerId: ledger?.id ?? null,
            issueType: "failed_call_charged",
            callStatus: status,
            providerKey: log.providerKey ?? null,
            modelKey: log.modelKey ?? null,
            routeKey: log.routeKey ?? null,
            callCostAmount: callCost,
            ledgerQuantity: ledger?.quantity ?? 0,
            ledgerChargeAmount: ledger?.chargeAmount ?? 0,
            createdAt: log.createdAt.toISOString(),
            message: "Non-succeeded AI call still recorded cost or usage",
          });
        }
      }
    }

    const total = logs.length;
    const successRate =
      total > 0 ? Math.round((success / total) * 10000) / 100 : 0;
    latencies.sort((left, right) => left - right);
    const p95Index =
      latencies.length > 0
        ? Math.min(latencies.length - 1, Math.ceil(latencies.length * 0.95) - 1)
        : -1;
    const p95DurationMs = p95Index >= 0 ? latencies[p95Index] : null;

    return {
      windowDays: query.days ?? null,
      successRate,
      failures: failed,
      p95DurationMs,
      cost: Math.round(totalCostAmount * 1_000_000) / 1_000_000,
      reconciliationAnomalies:
        failedWithCostOrUsageCount + succeededMissingLedgerCount,
      metrics: {
        total,
        success,
        failed,
        rejected,
        timeoutCount,
        errorCount,
        fallbackCount,
        successRate,
        avgLatencyMs:
          latencyCount > 0 ? Math.round(latencySum / latencyCount) : 0,
        p95DurationMs,
        totalTokens,
        totalCostAmount: Math.round(totalCostAmount * 1_000_000) / 1_000_000,
      },
      reconciliation: {
        matchedCount,
        failedWithCostOrUsageCount,
        succeededMissingLedgerCount,
        statusMismatchCount:
          failedWithCostOrUsageCount + succeededMissingLedgerCount,
        totalDiscrepancyCost:
          Math.round(totalDiscrepancyCost * 1_000_000) / 1_000_000,
        anomalies: anomalies.slice(0, 20),
      },
      recentFailures,
    };
  }

  private normalizedFilter(value?: string | null) {
    const normalized = value?.trim();
    return normalized || undefined;
  }

  private aiCallScope(
    query: AiCallFilterQuery & { tenantId?: string },
    tenantContext?: TenantContext,
  ): { appId?: string; tenantId?: string } {
    const rawScope = tenantScopedQuery(query, tenantContext);
    const scope = {
      ...(rawScope.appId ? { appId: rawScope.appId } : {}),
      ...(rawScope.tenantId ? { tenantId: rawScope.tenantId } : {}),
    };
    if (!tenantContext?.isPlatform || tenantContext.isSuperAdmin) {
      return scope;
    }
    const requestedTenantId = this.normalizedFilter(query.tenantId);
    if (!requestedTenantId) return scope;
    if (scope.tenantId && scope.tenantId !== requestedTenantId) {
      throw new ForbiddenException(
        "Tenant filter is outside the current tenant context",
      );
    }
    return {
      ...scope,
      tenantId: scope.tenantId ?? requestedTenantId,
    };
  }

  private redactCallError<
    T extends { errorMessage?: string | null },
  >(item: T): T {
    if (!item.errorMessage) return item;
    const errorMessage = redactSensitiveText(item.errorMessage);
    return errorMessage === item.errorMessage
      ? item
      : ({ ...item, errorMessage } as T);
  }

  private aiCallLogWhere(
    scope: { appId?: string; tenantId?: string },
    query: AiCallFilterQuery,
    createdAt?: { gte?: Date; lt?: Date },
  ): Prisma.AiCallLogWhereInput {
    return omitUndefined({
      appId: scope.appId,
      tenantId: scope.tenantId,
      status: this.normalizedFilter(query.status),
      providerKey: this.normalizedFilter(query.providerKey),
      modelKey: this.normalizedFilter(query.modelKey),
      routeKey: this.normalizedFilter(query.routeKey),
      promptKey: this.normalizedFilter(query.promptKey),
      sourceType: this.normalizedFilter(query.sourceType),
      sourceId: this.normalizedFilter(query.sourceId),
      ...(createdAt ? { createdAt } : {}),
    });
  }

  private appendAiCallSqlFilters(
    conditions: Prisma.Sql[],
    query: AiCallFilterQuery,
  ) {
    const status = this.normalizedFilter(query.status);
    if (status) conditions.push(Prisma.sql`"status" = ${status}`);
    const providerKey = this.normalizedFilter(query.providerKey);
    if (providerKey) {
      conditions.push(Prisma.sql`"provider_key" = ${providerKey}`);
    }
    const modelKey = this.normalizedFilter(query.modelKey);
    if (modelKey) {
      conditions.push(Prisma.sql`"model_key" = ${modelKey}`);
    }
    const routeKey = this.normalizedFilter(query.routeKey);
    if (routeKey) {
      conditions.push(Prisma.sql`"route_key" = ${routeKey}`);
    }
    const promptKey = this.normalizedFilter(query.promptKey);
    if (promptKey) {
      conditions.push(Prisma.sql`"prompt_key" = ${promptKey}`);
    }
    const sourceType = this.normalizedFilter(query.sourceType);
    if (sourceType) {
      conditions.push(Prisma.sql`"source_type" = ${sourceType}`);
    }
    const sourceId = this.normalizedFilter(query.sourceId);
    if (sourceId) {
      conditions.push(Prisma.sql`"source_id" = ${sourceId}`);
    }
  }

  private isoDateValue(value: unknown): string | null {
    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? null : value.toISOString();
    }
    if (typeof value === "string" && value.trim()) {
      const parsed = new Date(value);
      return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
    }
    return null;
  }

  private aiCallOperationLabel(type: unknown) {
    switch (String(type ?? "").toLowerCase()) {
      case "retry":
        return "重试原工作流";
      case "refund":
        return "积分退款";
      case "write_off":
        return "异常写平";
      case "review":
        return "对账复核";
      case "note":
        return "运营备注";
      default:
        return "运营处置";
    }
  }

  private classifyAiCallError(
    status?: string | null,
    errorMessage?: string | null,
  ) {
    const normalizedStatus = String(status ?? "").toLowerCase();
    const message = String(errorMessage ?? "").toLowerCase();
    if (normalizedStatus === "succeeded") return "none";
    if (normalizedStatus === "rejected") return "policy_rejected";
    if (
      normalizedStatus === "timeout" ||
      /timeout|timed out|etimedout|\b504\b/.test(message)
    ) {
      return "timeout";
    }
    if (
      /unauthorized|forbidden|authentication|invalid api key|credential|\b401\b|\b403\b/.test(
        message,
      )
    ) {
      return "provider_auth";
    }
    if (/rate limit|too many requests|throttl|\b429\b/.test(message)) {
      return "rate_limit";
    }
    if (
      /unavailable|overloaded|bad gateway|service unavailable|\b502\b|\b503\b/.test(
        message,
      )
    ) {
      return "provider_unavailable";
    }
    if (/invalid response|invalid json|parse.*response|malformed/.test(message)) {
      return "invalid_response";
    }
    if (/secret|configuration|not configured/.test(message)) {
      return "provider_configuration";
    }
    return "provider_error";
  }

  private dateRangeWhere(from?: string, to?: string) {
    const range = this.createdAtRange({ from, to });
    return range ? { createdAt: range } : {};
  }

  private createdAtRange(query: { days?: number; from?: string; to?: string }) {
    const from = query.from
      ? new Date(query.from)
      : query.days
        ? new Date(Date.now() - query.days * 24 * 60 * 60 * 1000)
        : undefined;
    const to = query.to ? new Date(query.to) : undefined;
    if (to) {
      to.setUTCDate(to.getUTCDate() + 1);
    }
    if (!from && !to) return undefined;
    return {
      ...(from ? { gte: from } : {}),
      ...(to ? { lt: to } : {}),
    };
  }

  async testProvider(
    id: string,
    body?: TestAiProviderDto,
    tenantContext?: TenantContext,
  ) {
    const provider = await this.prisma.aiProvider.findUnique({ where: { id } });
    if (!provider) throw new NotFoundException("AI provider not found");
    assertTenantScopedAccess(
      provider as { appId?: string | null; tenantId?: string | null },
      tenantContext,
      "AI provider is outside tenant context",
    );

    const testResult = await this.adapter.testConnection(provider, {
      timeoutMs: body?.timeoutMs,
    });

    return {
      providerId: provider.id,
      providerKey: provider.providerKey,
      name: provider.name,
      status: provider.status,
      baseUrl: provider.baseUrl ?? null,
      secretRef: provider.secretRef ? "[CONFIGURED_REF]" : null,
      ...testResult,
    };
  }

  async testRunPrompt(
    promptId: string,
    body: TestRunPromptDto,
    tenantContext?: TenantContext,
  ) {
    const startedAt = Date.now();
    const prompt = await this.findPromptForAdmin(promptId, tenantContext);
    const variables = body.variables ?? {};
    const validation = this.validatePromptVariables(body.content, variables);
    const renderedPrompt = this.renderPrompt(body.content, variables);
    const routeKey = body.routeKey?.trim() || null;
    const wantsLive = body.dryRun === false && Boolean(routeKey);

    let mode: "dry_run" | "live" = "dry_run";
    let ok = true;
    let providerKey: string | null = null;
    let modelKey: string | null = null;
    let output: unknown = { preview: renderedPrompt };
    let usage:
      | {
          requestTokens?: number;
          responseTokens?: number;
          totalTokens?: number;
        }
      | undefined;
    let diagnostic: string | undefined = wantsLive
      ? undefined
      : body.dryRun === false && !routeKey
        ? "No routeKey specified; returned deterministic dry-run preview"
        : "Dry-run preview rendered without calling external provider";
    let errorMessage: string | null = null;
    let errorCode: string | null = null;
    let modelAttempts: AiModelSelectionAttempt[] = [];
    let reservation: UsageReservation | undefined;

    if (wantsLive && routeKey) {
      const appId = prompt.appId ?? tenantContext?.appId ?? null;
      const tenantId = prompt.tenantId ?? tenantContext?.tenantId ?? null;
      if (!appId || !tenantId) {
        diagnostic =
          "Live Prompt testing requires an App and Tenant scope; returned deterministic dry-run preview";
      } else {
        const entitlement = await this.usage.reserveEntitlement({
          tenantId,
          featureKey: "ai_text_generate",
          metric: "count",
          quantity: 1,
        });
        reservation =
          "reservation" in entitlement ? entitlement.reservation : undefined;
        if (!entitlement.allowed) {
          mode = "live";
          ok = false;
          output = null;
          errorMessage = `quota_${entitlement.reason}`;
          diagnostic = `Prompt live test was rejected by quota policy: ${entitlement.reason}`;
          await this.writeAiCallLog({
            appId,
            tenantId,
            routeKey,
            promptKey: prompt.promptKey,
            status: "rejected",
            latencyMs: Date.now() - startedAt,
            errorMessage,
            tokenEstimate: Math.max(1, Math.ceil(renderedPrompt.length / 4)),
          });
        } else {
          const route = await this.resolveRouteForScope(
            appId,
            tenantId,
            routeKey,
          );
          if (!route) {
            if (reservation) {
              await this.usage.releaseReservation(reservation);
              reservation = undefined;
            }
            diagnostic = `Route "${routeKey}" not found; returned deterministic dry-run preview`;
          } else {
            const liveInput = body.input
              ? `${renderedPrompt}\n\n${body.input}`
              : renderedPrompt;
            const execution = await this.executeWithModelFallback(
              route,
              async (modelInfo) => {
                const secretStatus = this.adapter.resolveSecretStatus(
                  modelInfo.provider.secretRef,
                );
                if (!secretStatus.secretConfigured) {
                  throw new AiProviderRequestError(
                    "AI_PROVIDER_CONFIG_INVALID",
                    false,
                  );
                }
                return this.adapter.callOpenAiCompatible({
                  kind: "generate",
                  provider: modelInfo.provider,
                  model: modelInfo.model,
                  body: {
                    routeKey,
                    input: liveInput,
                  },
                });
              },
            );
            modelAttempts = execution.attempts;
            providerKey =
              execution.attempts.findLast((attempt) => attempt.providerKey)
                ?.providerKey ??
              null;
            modelKey =
              execution.attempts.findLast((attempt) => attempt.modelKey)
                ?.modelKey ??
              null;
            if (!execution.ok) {
              if (reservation) {
                await this.usage.releaseReservation(reservation);
                reservation = undefined;
              }
              const details = this.aiProviderErrorDetails(execution.error);
              const allConfigurationFailures =
                execution.attempts.length > 0 &&
                execution.attempts.every(
                  (attempt) =>
                    attempt.errorCode === "AI_PROVIDER_CONFIG_INVALID",
                );
              if (allConfigurationFailures) {
                diagnostic =
                  "Provider secret is not configured for any route model; returned deterministic dry-run preview";
              } else {
                mode = "live";
                ok = false;
                output = null;
                errorCode = details.classification;
                const rawMessage =
                  execution.error instanceof Error
                    ? execution.error.message
                    : "Prompt test-run failed";
                errorMessage = redactSensitiveText(
                  `${details.classification}: ${rawMessage}`,
                );
                diagnostic = errorMessage ?? "Prompt test-run failed";
                await this.writeAiCallLog({
                  appId,
                  tenantId,
                  routeKey,
                  promptKey: prompt.promptKey,
                  providerKey,
                  modelKey,
                  status: "failed",
                  latencyMs: Date.now() - startedAt,
                  errorMessage,
                  tokenEstimate: Math.max(
                    1,
                    Math.ceil(renderedPrompt.length / 4),
                  ),
                });
              }
            } else {
              mode = "live";
              const result = execution.value;
              const modelInfo = execution.modelInfo;
              providerKey = modelInfo.provider.providerKey;
              modelKey = modelInfo.model.modelKey;
              output = result.output;
              usage = {
                requestTokens: result.requestTokens,
                responseTokens: result.responseTokens,
                totalTokens: result.totalTokens,
              };
              const totalTokens =
                result.totalTokens ??
                (result.requestTokens ?? 0) + (result.responseTokens ?? 0);
              const costAmount = this.calculateModelCost(
                modelInfo.model,
                result.requestTokens ?? 0,
                result.responseTokens ?? 0,
              );
              const log = await this.writeAiCallLog({
                appId,
                tenantId,
                routeKey,
                promptKey: prompt.promptKey,
                providerKey: modelInfo.provider.providerKey,
                modelKey: modelInfo.model.modelKey,
                status: "succeeded",
                latencyMs: Date.now() - startedAt,
                requestTokens: result.requestTokens,
                responseTokens: result.responseTokens,
                totalTokens,
                costAmount,
              });
              const usageBody = {
                appId,
                tenantId,
                featureKey: "ai_text_generate",
                metric: "count",
                quantity: 1,
                sourceType: "ai_call",
                sourceId: log.id,
                costAmount,
              };
              if (reservation) {
                await this.usage.recordReserved(usageBody, reservation);
                reservation = undefined;
              } else {
                await this.usage.record(usageBody);
              }
              diagnostic = "Live test-run completed";
            }
            if (!execution.ok && !errorMessage && reservation) {
              await this.usage.releaseReservation(reservation);
              reservation = undefined;
            }
          }
        }
      }
    }

    const latencyMs = Date.now() - startedAt;
    if (this.prisma.promptTestRun?.create) {
      await this.prisma.promptTestRun.create({
        data: {
          promptId: prompt.id,
          promptVersionId: body.promptVersionId ?? null,
          input: {
            routeKey,
            dryRun: mode === "dry_run",
            extractedVariables: validation.extracted,
            fallbackUsed: modelAttempts.length > 1,
          } as never,
          output: (ok
            ? {
                mode,
                previewLength: renderedPrompt.length,
                fallbackUsed: modelAttempts.length > 1,
              }
            : null) as never,
          latencyMs,
          errorMessage,
          createdBy: tenantContext?.userId ?? null,
        },
      });
    }

    return {
      promptId: prompt.id,
      promptKey: prompt.promptKey,
      mode,
      ok,
      routeKey,
      providerKey,
      modelKey,
      extractedVariables: validation.extracted,
      missingVariables: validation.missing,
      unusedVariables: validation.unused,
      validation,
      renderedPrompt,
      output,
      ...(usage ? { usage } : {}),
      latencyMs,
      fallbackUsed: modelAttempts.length > 1,
      modelAttempts,
      ...(diagnostic ? { diagnostic } : {}),
      ...(errorCode ? { errorCode } : {}),
      ...(errorMessage ? { errorMessage } : {}),
    };
  }

  async openAiCall(
    kind: "chat" | "generate",
    body: OpenAiRequestDto,
    request: AuthenticatedRequest,
  ) {
    const startedAt = Date.now();
    const apiKey = await authenticateOpenApiKey(
      this.prisma,
      this.moduleRegistry,
      request,
      {
        moduleId: "ai-center",
        requiredScope: `ai:${kind}`,
        acceptedScopes: ["ai:*", "*"],
      },
    );
    const tenantId = apiKey.tenantId;
    if (!tenantId) {
      throw new ForbiddenException(
        "AI open API requires a tenant-bound API key",
      );
    }

    const idempotencyKey = this.requireIdempotencyKey(request);
    const quantity = body.quantity ?? 1;
    const routeKey = body.routeKey ?? kind;
    const effectiveBody = body.promptKey
      ? await this.applyPromptTemplate(body, apiKey, kind)
      : body;
    const operation = await this.usage.beginOperation({
      appId: apiKey.appId,
      tenantId,
      idempotencyKey,
      requestHash: this.hashOpenAiRequest(
        kind,
        body,
        routeKey,
        apiKey.appId,
        tenantId,
      ),
      featureKey: "ai_text_generate",
      metric: "count",
      quantity,
      ttlSeconds: 15 * 60,
    });
    if (operation.replay) {
      if (
        operation.httpStatus &&
        operation.httpStatus >= 400
      ) {
        throw new HttpException(
          operation.response as object,
          operation.httpStatus,
        );
      }
      return operation.response;
    }
    const operationId = operation.operation.operationId;
    const entitlement = operation.operation.entitlement;

    if (!entitlement.allowed) {
      const log = await this.writeAiCallLog({
        apiKey,
        routeKey,
        promptKey: body.promptKey,
        status: "rejected",
        latencyMs: Date.now() - startedAt,
        errorMessage: String(entitlement.reason),
        tokenEstimate: this.estimateTokens(effectiveBody),
      });
      await this.webhookDelivery.dispatch({
        appId: apiKey.appId,
        tenantId,
        eventType:
          entitlement.reason === "insufficient_wallet_points"
            ? "wallet.points.insufficient"
            : "usage.quota.exceeded",
        payload: {
          aiCallLogId: log.id,
          routeKey,
          featureKey: "ai_text_generate",
          reason: entitlement.reason,
          requested: quantity,
          remaining: entitlement.remaining,
        },
      });
      throw new ForbiddenException(entitlement.reason);
    }

    const route = await this.resolveRoute(
      apiKey.appId,
      tenantId,
      routeKey,
    );
    if (!route) {
      await this.prisma.$transaction(async (tx) => {
        await this.writeAiCallLog(
          {
            apiKey,
            routeKey,
            promptKey: body.promptKey,
            status: "failed",
            latencyMs: Date.now() - startedAt,
            errorMessage: "ai_route_not_configured",
            tokenEstimate: this.estimateTokens(effectiveBody),
          },
          tx,
        );
        await this.usage.failOperationInTransaction(
          tx,
          operationId,
          "AI_ROUTE_NOT_CONFIGURED",
          {
            httpStatus: 400,
            response: {
              status: "failed",
              errorCode: "AI_ROUTE_NOT_CONFIGURED",
            },
          },
        );
      });
      throw new BadRequestException("AI route is not configured");
    }

    const execution = await this.executeWithModelFallback(
      route,
      (modelInfo) =>
        this.adapter.callOpenAiCompatible({
          kind,
          provider: modelInfo.provider,
          model: modelInfo.model,
          body: effectiveBody,
        }),
    );
    if (!execution.ok) {
      const details = this.aiProviderErrorDetails(execution.error);
      const rawMessage =
        execution.error instanceof Error
          ? execution.error.message
          : "AI provider failed";
      const message =
        redactSensitiveText(
          `${details.classification}: ${rawMessage}`,
        ) ?? "AI provider failed";
      const providerKey =
        execution.attempts.findLast((attempt) => attempt.providerKey)
          ?.providerKey ??
        null;
      const modelKey =
        execution.attempts.findLast((attempt) => attempt.modelKey)
          ?.modelKey ??
        null;
      const failedLog = await this.prisma.$transaction(async (tx) => {
        const log = await this.writeAiCallLog(
          {
            apiKey,
            routeKey,
            promptKey: body.promptKey,
            providerKey,
            modelKey,
            status: "failed",
            latencyMs: Date.now() - startedAt,
            errorMessage: message,
            tokenEstimate: this.estimateTokens(effectiveBody),
          },
          tx,
        );
        await this.usage.failOperationInTransaction(
          tx,
          operationId,
          details.classification,
          {
            httpStatus: 502,
            response: {
              status: "failed",
              errorCode: details.classification,
              retryable: details.retryable,
              modelAttempts: execution.attempts,
            },
          },
        );
        return log;
      });
      await this.webhookDelivery.dispatch({
        appId: apiKey.appId,
        tenantId,
        eventType: "ai.call.failed",
        payload: {
          aiCallLogId: failedLog.id,
          routeKey,
          providerKey,
          modelKey,
          errorMessage: message,
          fallbackUsed: execution.attempts.length > 1,
        },
      });
      throw new BadGatewayException({
        code: details.classification,
        message,
        details: {
          retryable: details.retryable,
          httpStatus: details.httpStatus,
          modelAttempts: execution.attempts,
        },
      });
    }

    const providerResult: AiProviderResult = execution.value;
    const modelInfo = execution.modelInfo;
    const fallbackUsed = execution.attempts.length > 1;
    const fallbackTokens = this.estimateTokens(effectiveBody);
    const requestTokens = providerResult.requestTokens ?? fallbackTokens;
    const responseTokens = providerResult.responseTokens ?? 0;
    const totalTokens =
      providerResult.totalTokens ?? requestTokens + responseTokens;
    const costAmount = this.calculateModelCost(
      modelInfo.model,
      requestTokens,
      responseTokens,
    );
    let completed: {
      log: { id: string; totalTokens?: number | null };
      usage: { ledger: { id: string } };
      response: Record<string, unknown>;
    };
    try {
      completed = await this.prisma.$transaction(async (tx) => {
        const log = await this.writeAiCallLog(
          {
            apiKey,
            routeKey,
            promptKey: body.promptKey,
            providerKey: modelInfo.provider.providerKey,
            modelKey: modelInfo.model.modelKey,
            status: "succeeded",
            latencyMs: Date.now() - startedAt,
            requestTokens,
            responseTokens,
            totalTokens,
            costAmount,
          },
          tx,
        );
        const usage = await this.usage.completeOperationInTransaction(
          tx,
          operationId,
          {
            appId: apiKey.appId,
            tenantId,
            featureKey: "ai_text_generate",
            metric: "count",
            quantity,
            sourceType: "ai_call",
            sourceId: log.id,
            costAmount,
          },
          {
            aiCallLogId: log.id,
            httpStatus: 201,
            response: (ledger) => ({
              id: log.id,
              operationId,
              status: "succeeded",
              routeKey,
              providerKey: modelInfo.provider.providerKey,
              modelKey: modelInfo.model.modelKey,
              usage: {
                ledgerId: ledger.id,
                quotaUpdated: 0,
              },
              entitlement: {
                remainingBeforeCall: entitlement.remaining,
              },
              fallbackUsed,
              modelAttempts: execution.attempts,
              output: providerResult.output,
            }),
          },
        );
        const response = usage.operation.response;
        if (!response || typeof response !== "object") {
          throw new ServiceUnavailableException(
            "Usage operation response was not persisted",
          );
        }
        return {
          log,
          usage: { ledger: usage.ledger! },
          response: response as Record<string, unknown>,
        };
      });
    } catch {
      await this.prisma.$transaction(async (tx) => {
        const failedLog = await this.writeAiCallLog(
          {
            apiKey,
            routeKey,
            promptKey: body.promptKey,
            providerKey: modelInfo.provider.providerKey,
            modelKey: modelInfo.model.modelKey,
            status: "failed",
            latencyMs: Date.now() - startedAt,
            errorMessage: "usage_accounting_failed",
            requestTokens,
            responseTokens,
            totalTokens,
          },
          tx,
        );
        await this.usage.failOperationInTransaction(
          tx,
          operationId,
          "USAGE_ACCOUNTING_FAILED",
          {
            httpStatus: 503,
            response: {
              status: "failed",
              errorCode: "USAGE_ACCOUNTING_FAILED",
              aiCallLogId: failedLog.id,
            },
          },
        );
      });
      throw new ServiceUnavailableException(
        "AI usage accounting could not be completed",
      );
    }
    try {
      await this.webhookDelivery.dispatch({
        appId: apiKey.appId,
        tenantId,
        eventType: "ai.call.succeeded",
        payload: {
          aiCallLogId: completed.log.id,
          routeKey,
          providerKey: modelInfo.provider.providerKey,
          modelKey: modelInfo.model.modelKey,
          usageLedgerId: completed.usage.ledger.id,
          totalTokens: completed.log.totalTokens,
          fallbackUsed,
        },
      });
    } catch {
      // Accounting is already committed. Delivery retries are persisted by the webhook service.
    }
    return completed.response;
  }

  private async resolveAdminScope(
    body: { appId?: string; tenantId?: string },
    tenantContext?: TenantContext,
  ) {
    if (tenantContext?.isSuperAdmin) {
      const appId = body.appId ?? null;
      const tenantId = body.tenantId ?? null;
      if (tenantId && !appId) {
        const tenant = await this.prisma.tenant.findUnique({
          where: { id: tenantId },
        });
        if (!tenant) throw new BadRequestException("Tenant not found");
        return { appId: tenant.appId, tenantId };
      }
      return { appId, tenantId };
    }
    if (
      !tenantContext?.appId ||
      (!tenantContext.isAppScope && !tenantContext.tenantId)
    ) {
      throw new ForbiddenException("Tenant context is required");
    }
    return {
      appId: tenantContext.appId,
      tenantId: tenantContext.isAppScope
        ? (body.tenantId ?? null)
        : (tenantContext.tenantId ?? null),
    };
  }

  private async ensureAppTenant(appId: string | null, tenantId: string | null) {
    if (appId) {
      const app = await this.prisma.app.findUnique({ where: { id: appId } });
      if (!app) throw new BadRequestException("App not found");
    }
    if (!tenantId) return;
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
    });
    if (!tenant) throw new BadRequestException("Tenant not found");
    if (appId && tenant.appId !== appId) {
      throw new BadRequestException("Tenant belongs to another app");
    }
  }

  private async ensureProvider(id: string) {
    const provider = await this.prisma.aiProvider.findUnique({ where: { id } });
    if (!provider) throw new BadRequestException("AI provider not found");
    return provider;
  }

  private async ensureModel(id: string) {
    const model = await this.prisma.aiModel.findUnique({ where: { id } });
    if (!model) throw new BadRequestException("AI model not found");
    return model;
  }

  private async assertRouteModelsActive(
    primaryModelId: string,
    fallbackModelIds: string[],
  ) {
    const primaryModel = await this.ensureModel(primaryModelId);
    if (primaryModel.status !== "active") {
      throw new BadRequestException("Primary AI model is not active");
    }
    for (const fallbackModelId of fallbackModelIds) {
      const fallbackModel = await this.ensureModel(fallbackModelId);
      if (fallbackModel.status !== "active") {
        throw new BadRequestException(
          `Fallback AI model "${fallbackModelId}" is not active`,
        );
      }
    }
  }

  private routeView<T extends AiModelRoute>(route: T) {
    return {
      ...route,
      fallbackModelIds: getAiRouteFallbackModelIds(route),
    };
  }

  private async assertProviderCanBeDisabled(providerId: string) {
    const activeModelCount = await this.prisma.aiModel.count({
      where: {
        providerId,
        status: { in: ["active", "inactive"] },
      },
    });
    if (activeModelCount > 0) {
      throw new BadRequestException(
        "AI provider is still referenced by models",
      );
    }
  }

  private async assertModelCanBeDisabled(modelId: string) {
    const activeRoutes = await this.prisma.aiModelRoute.findMany({
      where: {
        status: "active",
        OR: [
          { primaryModelId: modelId },
          { fallbackModelId: modelId },
        ],
      },
      select: {
        primaryModelId: true,
        fallbackModelId: true,
        config: true,
      },
    });
    const referenced = activeRoutes.some((route) =>
      buildAiRouteModelCandidates(route).includes(modelId),
    );
    if (referenced) {
      throw new BadRequestException(
        "AI model is still referenced by active routes",
      );
    }
  }

  private assertRouteAccess(
    route: { appId: string | null; tenantId: string | null },
    tenantContext?: TenantContext,
  ) {
    if (tenantContext?.isSuperAdmin) return;
    if (!tenantContext) {
      throw new ForbiddenException("Tenant context is required");
    }
    if (
      route.appId !== tenantContext.appId ||
      route.tenantId !== tenantContext.tenantId
    ) {
      throw new ForbiddenException("AI route is outside tenant context");
    }
  }

  private async findPromptForAdmin(
    promptId: string,
    tenantContext?: TenantContext,
  ) {
    const prompt = await this.prisma.prompt.findUnique({
      where: { id: promptId },
    });
    if (!prompt) throw new NotFoundException("Prompt not found");
    assertTenantScopedAccess(
      prompt,
      tenantContext,
      "Prompt is outside tenant context",
    );
    return prompt;
  }

  private promptView<T extends PromptMetadataFields>(prompt: T) {
    return {
      ...prompt,
      ...presentPromptMetadata(prompt),
    };
  }

  private async applyPromptTemplate(
    body: OpenAiRequestDto,
    apiKey: ApiKey,
    kind: "chat" | "generate",
  ): Promise<OpenAiRequestDto> {
    const prompt = await this.resolvePrompt(apiKey, body.promptKey as string);
    if (!prompt) throw new BadRequestException("Prompt is not configured");
    const promptVersion = await this.resolvePromptVersion(prompt);
    if (!promptVersion)
      throw new BadRequestException("Published prompt version not found");
    const rendered = this.renderPrompt(
      promptVersion.content,
      body.variables ?? {},
    );
    if (kind === "chat") {
      return {
        ...body,
        messages: [
          { role: "system", content: rendered },
          ...(body.messages?.length
            ? body.messages
            : [{ role: "user", content: body.input ?? "" }]),
        ],
      };
    }
    return {
      ...body,
      input: body.input ? `${rendered}\n\n${body.input}` : rendered,
    };
  }

  private async resolvePrompt(apiKey: ApiKey, promptKey: string) {
    const prompts = await this.prisma.prompt.findMany({
      where: {
        promptKey,
        status: "active",
        OR: [
          { appId: apiKey.appId, tenantId: apiKey.tenantId },
          { appId: apiKey.appId, tenantId: null },
          { appId: null, tenantId: null },
        ],
      },
    });
    return (
      prompts.find(
        (prompt) =>
          prompt.appId === apiKey.appId && prompt.tenantId === apiKey.tenantId,
      ) ??
      prompts.find(
        (prompt) => prompt.appId === apiKey.appId && prompt.tenantId === null,
      ) ??
      prompts.find(
        (prompt) => prompt.appId === null && prompt.tenantId === null,
      ) ??
      null
    );
  }

  private async resolvePromptVersion(prompt: {
    id: string;
    currentVersion: number | null;
  }) {
    if (prompt.currentVersion) {
      return this.prisma.promptVersion.findFirst({
        where: {
          promptId: prompt.id,
          version: prompt.currentVersion,
          status: "published",
        },
      });
    }
    return this.prisma.promptVersion.findFirst({
      where: { promptId: prompt.id, status: "published" },
      orderBy: { version: "desc" },
    });
  }

  private validatePromptVariables(
    content: string,
    variables: Record<string, unknown>,
  ) {
    const extracted: string[] = [];
    const seen = new Set<string>();
    const matches = content.matchAll(/\{\{\s*([\w.-]+)\s*\}\}/g);
    for (const match of matches) {
      const key = match[1];
      if (!seen.has(key)) {
        seen.add(key);
        extracted.push(key);
      }
    }

    const missing: string[] = [];
    for (const key of extracted) {
      const value = this.resolveVariableValue(variables, key);
      if (
        value === undefined ||
        value === null ||
        (typeof value === "string" && value.trim() === "")
      ) {
        missing.push(key);
      }
    }

    const unused = Object.keys(variables).filter(
      (varKey) =>
        !extracted.some(
          (placeholder) =>
            placeholder === varKey || placeholder.startsWith(`${varKey}.`),
        ),
    );

    return {
      valid: missing.length === 0,
      extracted,
      missing,
      unused,
    };
  }

  private resolveVariableValue(
    variables: Record<string, unknown>,
    key: string,
  ): unknown {
    return key.split(".").reduce<unknown>((current, segment) => {
      if (
        current &&
        typeof current === "object" &&
        !Array.isArray(current) &&
        Object.prototype.hasOwnProperty.call(current, segment)
      ) {
        return (current as Record<string, unknown>)[segment];
      }
      return undefined;
    }, variables);
  }

  private renderPrompt(content: string, variables: Record<string, unknown>) {
    return content.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, key: string) => {
      const value = this.resolveVariableValue(variables, key);
      if (value === undefined || value === null) return "";
      return typeof value === "string" ? value : JSON.stringify(value);
    });
  }

  private async resolveRouteForScope(
    appId: string | null,
    tenantId: string | null,
    routeKey: string,
  ): Promise<AiModelRoute | null> {
    const scopes: Array<{ appId: string | null; tenantId: string | null }> = [];
    if (appId && tenantId) scopes.push({ appId, tenantId });
    if (appId) scopes.push({ appId, tenantId: null });
    scopes.push({ appId: null, tenantId: null });

    const routes = await this.prisma.aiModelRoute.findMany({
      where: {
        routeKey,
        status: "active",
        OR: scopes,
      },
    });
    return (
      (appId && tenantId
        ? routes.find(
            (route) => route.appId === appId && route.tenantId === tenantId,
          )
        : undefined) ??
      (appId
        ? routes.find(
            (route) => route.appId === appId && route.tenantId === null,
          )
        : undefined) ??
      routes.find((route) => route.appId === null && route.tenantId === null) ??
      null
    );
  }

  private async resolveRoute(
    appId: string,
    tenantId: string,
    routeKey: string,
  ): Promise<AiModelRoute | null> {
    const routes = await this.prisma.aiModelRoute.findMany({
      where: {
        routeKey,
        status: "active",
        OR: [
          { appId, tenantId },
          { appId, tenantId: null },
          { appId: null, tenantId: null },
        ],
      },
    });
    return (
      routes.find(
        (route) => route.appId === appId && route.tenantId === tenantId,
      ) ??
      routes.find(
        (route) => route.appId === appId && route.tenantId === null,
      ) ??
      routes.find((route) => route.appId === null && route.tenantId === null) ??
      null
    );
  }

  private async executeWithModelFallback<T>(
    route: AiRouteModelSource,
    operation: (modelInfo: {
      model: AiModel;
      provider: AiProvider;
    }) => Promise<T>,
  ): Promise<AiModelSelectionExecution<T>> {
    const candidates = buildAiRouteModelCandidates(route);
    const attempts: AiModelSelectionAttempt[] = [];
    let lastError: unknown;
    let lastModelInfo: { model: AiModel; provider: AiProvider } | null = null;

    for (const modelId of candidates) {
      let modelInfo: { model: AiModel; provider: AiProvider };
      try {
        modelInfo = await this.resolveModel(modelId);
      } catch (error) {
        lastError = error;
        attempts.push({
          modelId,
          providerKey: null,
          modelKey: null,
          status: "failed",
          errorCode: "AI_MODEL_UNAVAILABLE",
          retryable: false,
          httpStatus: null,
        });
        continue;
      }

      lastModelInfo = modelInfo;
      try {
        const value = await operation(modelInfo);
        attempts.push({
          modelId,
          providerKey: modelInfo.provider.providerKey,
          modelKey: modelInfo.model.modelKey,
          status: "succeeded",
          errorCode: null,
          retryable: false,
          httpStatus: null,
        });
        return {
          ok: true,
          value,
          modelInfo,
          attempts,
        };
      } catch (error) {
        const details = this.aiProviderErrorDetails(error);
        attempts.push({
          modelId,
          providerKey: modelInfo.provider.providerKey,
          modelKey: modelInfo.model.modelKey,
          status: "failed",
          errorCode: details.classification,
          retryable: details.retryable,
          httpStatus: details.httpStatus,
        });
        lastError = error;
      }
    }

    return {
      ok: false,
      error:
        lastError ??
        new BadRequestException("AI route has no usable model candidate"),
      lastModelInfo,
      attempts,
    };
  }

  private aiProviderErrorDetails(error: unknown): {
    classification: AiProviderErrorClassification | "AI_PROVIDER_FAILED";
    retryable: boolean;
    httpStatus: number | null;
  } {
    if (error instanceof AiProviderRequestError) {
      return {
        classification: error.classification,
        retryable: error.retryable,
        httpStatus: error.httpStatus,
      };
    }
    return {
      classification: "AI_PROVIDER_FAILED",
      retryable: false,
      httpStatus: null,
    };
  }

  private async resolveModel(
    modelId: string,
  ): Promise<{ model: AiModel; provider: AiProvider }> {
    const model = await this.prisma.aiModel.findUnique({
      where: { id: modelId },
    });
    if (!model)
      throw new BadRequestException("AI model candidate not found");
    const provider = await this.prisma.aiProvider.findUnique({
      where: { id: model.providerId },
    });
    if (!provider) throw new BadRequestException("AI model provider not found");
    if (provider.status !== "active" || model.status !== "active") {
      throw new BadRequestException("AI provider or model is inactive");
    }
    return { model, provider };
  }

  private estimateTokens(body: OpenAiRequestDto) {
    const content = JSON.stringify({
      input: body.input,
      messages: body.messages,
      variables: body.variables,
      promptKey: body.promptKey,
    });
    return Math.max(1, Math.ceil(content.length / 4));
  }

  private requireIdempotencyKey(request: AuthenticatedRequest) {
    const headerValue =
      request.get?.("Idempotency-Key") ??
      request.headers["idempotency-key"] ??
      request.headers["Idempotency-Key"];
    const key = Array.isArray(headerValue) ? headerValue[0] : headerValue;
    const normalized = key?.trim();
    if (!normalized) {
      throw new BadRequestException({
        code: "IDEMPOTENCY_KEY_REQUIRED",
        message:
          "Idempotency-Key is required for AI chat and generation requests",
      });
    }
    if (normalized.length < 8 || normalized.length > 128) {
      throw new BadRequestException({
        code: "IDEMPOTENCY_KEY_INVALID",
        message: "Idempotency-Key must contain 8 to 128 characters",
      });
    }
    return normalized;
  }

  private hashOpenAiRequest(
    kind: "chat" | "generate",
    body: OpenAiRequestDto,
    routeKey: string,
    appId: string,
    tenantId: string,
  ) {
    const normalizedBody = {
      ...body,
      routeKey,
      quantity: body.quantity ?? 1,
    };
    // This deterministic digest identifies an authenticated idempotency
    // request. It is not password storage or credential verification.
    // codeql[js/insufficient-password-hash]
    return createHash("sha256")
      .update(
        this.stableStringify({
          appId,
          tenantId,
          kind,
          routeKey,
          body: normalizedBody,
        }),
      )
      .digest("hex");
  }

  private stableStringify(value: unknown): string {
    if (value === null || typeof value !== "object") {
      return JSON.stringify(value) ?? "undefined";
    }
    if (Array.isArray(value)) {
      return `[${value.map((item) => this.stableStringify(item)).join(",")}]`;
    }
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, child]) => child !== undefined)
      .sort(([left], [right]) => left.localeCompare(right));
    return `{${entries
      .map(
        ([key, child]) =>
          `${JSON.stringify(key)}:${this.stableStringify(child)}`,
      )
      .join(",")}}`;
  }

  private calculateModelCost(
    model: Pick<AiModel, "inputTokenPrice" | "outputTokenPrice">,
    requestTokens: number,
    responseTokens: number,
  ) {
    const inputPrice = Number(model.inputTokenPrice ?? 0);
    const outputPrice = Number(model.outputTokenPrice ?? 0);
    return (
      Math.round(
        ((requestTokens * inputPrice + responseTokens * outputPrice) /
          1_000_000) *
          1_000_000,
      ) / 1_000_000
    );
  }

  private writeAiCallLog(
    input: {
      apiKey?: ApiKey;
      appId?: string;
      tenantId?: string | null;
      routeKey?: string;
      promptKey?: string;
      providerKey?: string | null;
      modelKey?: string | null;
      status: string;
      latencyMs: number;
      errorMessage?: string | null;
      tokenEstimate?: number;
      requestTokens?: number;
      responseTokens?: number;
      totalTokens?: number;
      costAmount?: number;
    },
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const appId = input.apiKey?.appId ?? input.appId;
    if (!appId) {
      throw new BadRequestException("AI call log requires an app scope");
    }
    return client.aiCallLog.create({
      data: {
        appId,
        tenantId: input.apiKey?.tenantId ?? input.tenantId,
        routeKey: input.routeKey,
        promptKey: input.promptKey,
        providerKey: input.providerKey,
        modelKey: input.modelKey,
        requestTokens: input.requestTokens ?? input.tokenEstimate,
        responseTokens: input.responseTokens,
        totalTokens: input.totalTokens ?? input.tokenEstimate,
        costAmount: input.costAmount,
        latencyMs: input.latencyMs,
        status: input.status,
        errorMessage: input.errorMessage,
      },
    });
  }
}
