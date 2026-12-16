import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { buildPagination, omitUndefined } from '../../common/prisma-list';
import { tenantScopedQuery } from '../../common/tenant-scope';
import {
  RequestUser,
  TenantContext,
} from '../../common/types/authenticated-request';
import { AuditService } from '../audit/audit.service';
import { AiCenterService } from '../ai-center/ai-center.service';
import { WorkflowRunService } from '../ai-center/workflow-run.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateScenarioDto,
  DuplicateScenarioDto,
  ListScenariosDto,
  TestRunScenarioDto,
  UpdateScenarioDto,
} from './dto/scenario.dto';

export interface ScenarioRecord {
  id: string;
  appId: string;
  tenantId: string | null;
  scopeKey: string;
  scenarioKey: string;
  name: string;
  description: string | null;
  icon: string | null;
  groupKey: string;
  driverMode: string;
  targetKey: string | null;
  targetVersion: number | null;
  outputType: string;
  status: string;
  sortOrder: number;
  guards: unknown;
  subFeatures: unknown;
  createdBy: string;
  updatedBy: string | null;
  publishedAt: Date | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface ScenarioScope {
  appId: string;
  tenantId: string | null;
  scopeKey: string;
}

@Injectable()
export class ScenarioService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() private readonly ai?: AiCenterService,
    @Optional() private readonly workflowRuns?: WorkflowRunService,
  ) {}

  async list(query: ListScenariosDto, context?: TenantContext) {
    const { skip, take } = buildPagination(query);
    const scope = tenantScopedQuery(query, context);
    const appId = scope.appId;
    if (!appId) {
      throw new ForbiddenException('An active App context is required');
    }

    const filters: Record<string, unknown>[] = [];
    if (query.search?.trim()) {
      const search = query.search.trim();
      filters.push({
        OR: [
          { scenarioKey: { contains: search, mode: 'insensitive' } },
          { name: { contains: search, mode: 'insensitive' } },
          { description: { contains: search, mode: 'insensitive' } },
          { groupKey: { contains: search, mode: 'insensitive' } },
          { targetKey: { contains: search, mode: 'insensitive' } },
        ],
      });
    }
    if (scope.tenantId) {
      filters.push({
        OR: [{ tenantId: scope.tenantId }, { tenantId: null }],
      });
    }
    if (query.status) {
      filters.push({ status: query.status });
    } else {
      filters.push({ status: { not: 'archived' } });
    }

    const where = omitUndefined({
      appId,
      tenantId: query.tenantId && !scope.tenantId ? query.tenantId : undefined,
      driverMode: query.driverMode,
      outputType: query.outputType,
      groupKey: query.groupKey?.trim() || undefined,
      AND: filters,
    });
    const countWhere = omitUndefined({
      appId,
      tenantId: where.tenantId,
      AND: filters.filter((item) => !Object.hasOwn(item, 'status')),
    });

    const rows = await this.prisma.aiScenario.findMany({
      where: where as never,
      skip,
      take,
      orderBy: [
        { sortOrder: 'asc' },
        { updatedAt: 'desc' },
        { id: 'asc' },
      ],
    });
    const [total, groups, tenants] = await Promise.all([
      this.prisma.aiScenario.count({ where: where as never }),
      this.prisma.aiScenario.groupBy({
        by: ['status'],
        where: countWhere as never,
        _count: { _all: true },
      }),
      this.prisma.tenant.findMany({
        where: {
          appId,
          id: {
            in: Array.from(
              new Set(
                rows
                  .map((row) => row.tenantId)
                  .filter((id): id is string => Boolean(id)),
              ),
            ),
          },
        },
        select: { id: true, name: true, status: true, deletedAt: true },
      }),
    ]);
    const tenantById = new Map(tenants.map((tenant) => [tenant.id, tenant]));
    const counts = Object.fromEntries(
      groups.map((group) => [group.status, group._count._all]),
    );
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    return {
      items: rows.map((row) =>
        this.view(row as ScenarioRecord, tenantById.get(row.tenantId ?? '')),
      ),
      page,
      pageSize,
      total,
      hasMore: page * pageSize < total,
      counts: {
        draft: counts.draft ?? 0,
        published: counts.published ?? 0,
        offline: counts.offline ?? 0,
        archived: counts.archived ?? 0,
      },
    };
  }

  async get(id: string, context?: TenantContext) {
    const row = await this.findReadable(id, context);
    return this.view(row);
  }

  async create(
    body: CreateScenarioDto,
    user: RequestUser,
    context?: TenantContext,
  ) {
    const scope = await this.resolveWriteScope(body, context);
    const scenarioKey = body.scenarioKey.trim();
    const existing = await this.prisma.aiScenario.findFirst({
      where: {
        appId: scope.appId,
        scopeKey: scope.scopeKey,
        scenarioKey,
      },
    });
    if (existing) {
      throw new ConflictException(
        'Scenario key already exists in the selected scope',
      );
    }
    this.assertTarget(body.driverMode, body.targetKey);

    const row = await this.prisma.aiScenario.create({
      data: {
        ...scope,
        scenarioKey,
        name: body.name.trim(),
        description: body.description?.trim() || null,
        icon: body.icon?.trim() || null,
        groupKey: body.groupKey?.trim() || 'general',
        driverMode: body.driverMode,
        targetKey: body.targetKey?.trim() || null,
        targetVersion: body.targetVersion,
        outputType: body.outputType ?? 'text',
        status: 'draft',
        sortOrder: body.sortOrder ?? 0,
        guards: body.guards as never,
        subFeatures: body.subFeatures as never,
        createdBy: user.sub,
      },
    });
    await this.writeAudit(
      user,
      row as ScenarioRecord,
      'ai.scenario.create',
      undefined,
      this.auditSummary(row as ScenarioRecord),
    );
    return this.view(row as ScenarioRecord);
  }

  async update(
    id: string,
    body: UpdateScenarioDto,
    user: RequestUser,
    context?: TenantContext,
  ) {
    const current = await this.findManageable(id, context);
    if (current.status === 'published') {
      throw new BadRequestException(
        'Take the scenario offline before editing it',
      );
    }
    if (current.status === 'archived') {
      throw new BadRequestException('Archived scenarios cannot be edited');
    }
    const driverMode = body.driverMode ?? current.driverMode;
    const targetKey =
      body.targetKey === undefined ? current.targetKey : body.targetKey;
    this.assertTarget(driverMode, targetKey ?? undefined);

    const row = await this.prisma.aiScenario.update({
      where: { id },
      data: omitUndefined({
        name: body.name?.trim(),
        description:
          body.description === undefined
            ? undefined
            : body.description.trim() || null,
        icon:
          body.icon === undefined ? undefined : body.icon.trim() || null,
        groupKey: body.groupKey?.trim(),
        driverMode: body.driverMode,
        targetKey:
          body.targetKey === undefined
            ? undefined
            : body.targetKey.trim() || null,
        targetVersion: body.targetVersion,
        outputType: body.outputType,
        sortOrder: body.sortOrder,
        guards: body.guards as never,
        subFeatures: body.subFeatures as never,
        updatedBy: user.sub,
      }) as never,
    });
    await this.writeAudit(
      user,
      row as ScenarioRecord,
      'ai.scenario.update',
      this.auditSummary(current),
      this.auditSummary(row as ScenarioRecord),
    );
    return this.view(row as ScenarioRecord);
  }

  async publish(id: string, user: RequestUser, context?: TenantContext) {
    const current = await this.findManageable(id, context);
    if (current.status === 'published') return this.view(current);
    if (current.status === 'archived') {
      throw new BadRequestException('Archived scenarios cannot be published');
    }
    this.assertTarget(current.driverMode, current.targetKey ?? undefined);
    const row = await this.prisma.aiScenario.update({
      where: { id },
      data: {
        status: 'published',
        publishedAt: new Date(),
        archivedAt: null,
        updatedBy: user.sub,
      },
    });
    await this.writeAudit(
      user,
      row as ScenarioRecord,
      'ai.scenario.publish',
      this.auditSummary(current),
      this.auditSummary(row as ScenarioRecord),
    );
    return this.view(row as ScenarioRecord);
  }

  async offline(id: string, user: RequestUser, context?: TenantContext) {
    const current = await this.findManageable(id, context);
    if (current.status !== 'published') {
      throw new BadRequestException('Only published scenarios can be taken offline');
    }
    const row = await this.prisma.aiScenario.update({
      where: { id },
      data: { status: 'offline', updatedBy: user.sub },
    });
    await this.writeAudit(
      user,
      row as ScenarioRecord,
      'ai.scenario.offline',
      this.auditSummary(current),
      this.auditSummary(row as ScenarioRecord),
    );
    return this.view(row as ScenarioRecord);
  }

  async archive(id: string, user: RequestUser, context?: TenantContext) {
    const current = await this.findManageable(id, context);
    if (current.status === 'published') {
      throw new BadRequestException(
        'Take the scenario offline before archiving it',
      );
    }
    if (current.status === 'archived') return this.view(current);
    const row = await this.prisma.aiScenario.update({
      where: { id },
      data: {
        status: 'archived',
        archivedAt: new Date(),
        updatedBy: user.sub,
      },
    });
    await this.writeAudit(
      user,
      row as ScenarioRecord,
      'ai.scenario.archive',
      this.auditSummary(current),
      this.auditSummary(row as ScenarioRecord),
    );
    return this.view(row as ScenarioRecord);
  }

  async duplicate(
    id: string,
    body: DuplicateScenarioDto,
    user: RequestUser,
    context?: TenantContext,
  ) {
    const source = await this.findManageable(id, context);
    const copySuffix = `-copy-${Date.now().toString(36)}`;
    const scenarioKey =
      body.scenarioKey?.trim() ||
      `${source.scenarioKey.slice(0, 120 - copySuffix.length)}${copySuffix}`;
    const existing = await this.prisma.aiScenario.findFirst({
      where: {
        appId: source.appId,
        scopeKey: source.scopeKey,
        scenarioKey,
      },
    });
    if (existing) {
      throw new ConflictException(
        'Scenario key already exists in the selected scope',
      );
    }
    const row = await this.prisma.aiScenario.create({
      data: {
        appId: source.appId,
        tenantId: source.tenantId,
        scopeKey: source.scopeKey,
        scenarioKey,
        name: (body.name?.trim() || `${source.name} Copy`).slice(0, 120),
        description: source.description,
        icon: source.icon,
        groupKey: source.groupKey,
        driverMode: source.driverMode,
        targetKey: source.targetKey,
        targetVersion: source.targetVersion,
        outputType: source.outputType,
        status: 'draft',
        sortOrder: source.sortOrder,
        guards: source.guards as never,
        subFeatures: source.subFeatures as never,
        createdBy: user.sub,
      },
    });
    await this.writeAudit(
      user,
      row as ScenarioRecord,
      'ai.scenario.duplicate',
      this.auditSummary(source),
      this.auditSummary(row as ScenarioRecord),
    );
    return this.view(row as ScenarioRecord);
  }

  async testRun(
    id: string,
    body: TestRunScenarioDto,
    user: RequestUser,
    context?: TenantContext,
  ) {
    const scenario = await this.findManageable(id, context);
    if (scenario.status === 'archived') {
      throw new BadRequestException({
        code: 'SCENARIO_ARCHIVED',
        message: 'Archived scenarios cannot be tested',
      });
    }
    if (scenario.driverMode === 'workflow') {
      return this.testRunWorkflowScenario(scenario, body, user, context);
    }
    if (scenario.driverMode === 'prompt') {
      return this.testRunPromptScenario(scenario, body, user, context);
    }
    throw new BadRequestException({
      code: 'NATIVE_RUNNER_NOT_CONFIGURED',
      message:
        'Native scenarios require a registered runner and cannot be executed by the built-in runtime',
    });
  }

  private async testRunWorkflowScenario(
    scenario: ScenarioRecord,
    body: TestRunScenarioDto,
    user: RequestUser,
    context?: TenantContext,
  ) {
    if (!this.workflowRuns) {
      throw new ServiceUnavailableException({
        code: 'WORKFLOW_RUNTIME_UNAVAILABLE',
        message: 'Workflow runtime is unavailable',
      });
    }
    const workflows = await this.prisma.workflow.findMany({
      where: {
        appId: scenario.appId,
        workflowKey: scenario.targetKey ?? '',
        OR: [
          { tenantId: scenario.tenantId },
          { tenantId: null },
        ],
        status: { notIn: ['archived', 'disabled'] },
      },
    });
    const workflow =
      workflows.find(
        (item) => item.tenantId === scenario.tenantId,
      ) ?? workflows.find((item) => item.tenantId === null);
    if (!workflow) {
      throw new NotFoundException({
        code: 'SCENARIO_TARGET_NOT_FOUND',
        message: `Workflow "${scenario.targetKey ?? ''}" is not available`,
      });
    }
    const idempotencyKey =
      body.idempotencyKey ?? `scenario-${randomUUID()}`;
    const result = await this.workflowRuns.submit(
      workflow.id,
      {
        mode: 'live',
        input: body.input ?? {},
        version: body.version ?? scenario.targetVersion ?? undefined,
        tenantId:
          body.tenantId ?? scenario.tenantId ?? context?.tenantId ?? undefined,
        featureKey: body.featureKey,
        maxAttempts: body.maxAttempts,
        timeoutMs: body.timeoutMs,
        idempotencyKey,
      },
      context,
      idempotencyKey,
    );
    await this.writeAudit(
      user,
      scenario,
      'ai.scenario.test-run',
      undefined,
      {
        driverMode: scenario.driverMode,
        targetKey: scenario.targetKey,
        targetVersion: scenario.targetVersion,
        workflowId: workflow.id,
        runId: String(
          (result as { runId?: unknown; id?: unknown }).runId ??
            (result as { id?: unknown }).id ??
            '',
        ),
        status: String((result as { status?: unknown }).status ?? 'queued'),
      },
    );
    return {
      scenarioId: scenario.id,
      scenarioKey: scenario.scenarioKey,
      driverMode: scenario.driverMode,
      targetKey: scenario.targetKey,
      targetVersion: scenario.targetVersion,
      workflowId: workflow.id,
      status: String((result as { status?: unknown }).status ?? 'queued'),
      result,
    };
  }

  private async testRunPromptScenario(
    scenario: ScenarioRecord,
    body: TestRunScenarioDto,
    user: RequestUser,
    context?: TenantContext,
  ) {
    if (!this.ai) {
      throw new ServiceUnavailableException({
        code: 'AI_RUNTIME_UNAVAILABLE',
        message: 'AI runtime is unavailable',
      });
    }
    const requestedTenantId = body.tenantId?.trim() || null;
    if (
      requestedTenantId &&
      context &&
      !context.isSuperAdmin &&
      !context.isPlatform &&
      !context.isAppScope &&
      requestedTenantId !== context.tenantId
    ) {
      throw new ForbiddenException(
        'Tenant roles can only test scenarios in their own Tenant',
      );
    }
    const tenantId =
      scenario.tenantId ??
      requestedTenantId ??
      context?.tenantId ??
      null;
    if (tenantId) {
      const tenant = await this.prisma.tenant.findFirst({
        where: {
          id: tenantId,
          appId: scenario.appId,
          status: 'active',
          deletedAt: null,
        },
        select: { id: true },
      });
      if (!tenant) {
        throw new BadRequestException(
          'The selected Tenant is not active in this App',
        );
      }
    }
    const scopes: Array<{ appId: string | null; tenantId: string | null }> = [];
    if (tenantId) {
      scopes.push({ appId: scenario.appId, tenantId });
    }
    scopes.push({ appId: scenario.appId, tenantId: null });
    scopes.push({ appId: null, tenantId: null });
    const prompts = await this.prisma.prompt.findMany({
      where: {
        promptKey: scenario.targetKey ?? '',
        status: 'active',
        OR: scopes,
      },
    });
    const prompt =
      (tenantId
        ? prompts.find(
            (item) =>
              item.appId === scenario.appId && item.tenantId === tenantId,
          )
        : undefined) ??
      prompts.find(
        (item) =>
          item.appId === scenario.appId && item.tenantId === null,
      ) ??
      prompts.find(
        (item) => item.appId === null && item.tenantId === null,
      );
    if (!prompt) {
      throw new NotFoundException({
        code: 'SCENARIO_TARGET_NOT_FOUND',
        message: `Prompt "${scenario.targetKey ?? ''}" is not available`,
      });
    }

    const requestedVersion = body.version ?? scenario.targetVersion ?? null;
    const version = requestedVersion
      ? await this.prisma.promptVersion.findFirst({
          where: {
            promptId: prompt.id,
            version: requestedVersion,
            status: 'published',
          },
        })
      : prompt.currentVersion
        ? await this.prisma.promptVersion.findFirst({
            where: {
              promptId: prompt.id,
              version: prompt.currentVersion,
              status: 'published',
            },
          })
        : await this.prisma.promptVersion.findFirst({
            where: { promptId: prompt.id, status: 'published' },
            orderBy: { version: 'desc' },
          });
    if (!version) {
      throw new NotFoundException({
        code: 'SCENARIO_PROMPT_VERSION_NOT_FOUND',
        message: 'A published Prompt version is required for scenario testing',
      });
    }

    const routeKey =
      body.routeKey?.trim() ||
      this.scenarioGuardString(scenario, 'routeKey');
    if (!routeKey) {
      throw new BadRequestException({
        code: 'SCENARIO_ROUTE_KEY_REQUIRED',
        message:
          'Prompt scenario testing requires a routeKey in the request or scenario guards',
      });
    }
    const result = await this.ai.testRunPrompt(
      prompt.id,
      {
        content: version.content,
        variables: body.variables ?? body.input ?? {},
        routeKey,
        dryRun: false,
        promptVersionId: version.id,
        input: body.text,
      },
      context ? { ...context, tenantId } : undefined,
    );
    const status =
      result.ok && result.mode === 'live'
        ? 'succeeded'
        : result.ok
          ? 'blocked'
          : 'failed';
    await this.writeAudit(
      user,
      scenario,
      'ai.scenario.test-run',
      undefined,
      {
        driverMode: scenario.driverMode,
        targetKey: scenario.targetKey,
        targetVersion: version.version,
        promptId: prompt.id,
        routeKey,
        status,
        fallbackUsed: result.fallbackUsed,
      },
    );
    return {
      scenarioId: scenario.id,
      scenarioKey: scenario.scenarioKey,
      driverMode: scenario.driverMode,
      targetKey: scenario.targetKey,
      targetVersion: version.version,
      promptId: prompt.id,
      routeKey,
      status,
      result,
    };
  }

  private async resolveWriteScope(
    body: { appId?: string; tenantId?: string },
    context?: TenantContext,
  ): Promise<ScenarioScope> {
    const appId =
      context?.isSuperAdmin && body.appId
        ? body.appId
        : context?.appId ?? body.appId;
    if (!appId) {
      throw new ForbiddenException('An active App context is required');
    }
    if (!context?.isSuperAdmin && body.appId && body.appId !== context?.appId) {
      throw new ForbiddenException('Cannot write scenarios in another App');
    }

    let tenantId = body.tenantId ?? context?.tenantId ?? null;
    if (
      !context?.isSuperAdmin &&
      !context?.isPlatform &&
      !context?.isAppScope
    ) {
      if (!context?.tenantId) {
        throw new ForbiddenException('A Tenant context is required');
      }
      if (body.tenantId && body.tenantId !== context.tenantId) {
        throw new ForbiddenException(
          'Cannot write scenarios for another Tenant',
        );
      }
      tenantId = context.tenantId;
    }

    if (tenantId) {
      const tenant = await this.prisma.tenant.findFirst({
        where: {
          id: tenantId,
          appId,
          status: 'active',
          deletedAt: null,
        },
        select: { id: true },
      });
      if (!tenant) {
        throw new BadRequestException(
          'The selected Tenant is not active in this App',
        );
      }
    }
    return {
      appId,
      tenantId,
      scopeKey: tenantId ? `tenant:${tenantId}` : 'app',
    };
  }

  private async findReadable(id: string, context?: TenantContext) {
    const row = await this.prisma.aiScenario.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Scenario not found');
    this.assertReadable(row as ScenarioRecord, context);
    return row as ScenarioRecord;
  }

  private async findManageable(id: string, context?: TenantContext) {
    const row = await this.findReadable(id, context);
    if (
      !context?.isSuperAdmin &&
      !context?.isPlatform &&
      !context?.isAppScope
    ) {
      if (row.tenantId === null || row.tenantId !== context?.tenantId) {
        throw new ForbiddenException(
          'Tenant roles can only manage their own scenarios',
        );
      }
    }
    return row;
  }

  private assertReadable(row: ScenarioRecord, context?: TenantContext) {
    if (context?.isSuperAdmin) return;
    if (!context?.appId || row.appId !== context.appId) {
      throw new ForbiddenException('Scenario is outside the active App');
    }
    if (context.isPlatform || context.isAppScope) return;
    if (row.tenantId !== null && row.tenantId !== context.tenantId) {
      throw new ForbiddenException('Scenario is outside the active Tenant');
    }
  }

  private assertTarget(driverMode: string, targetKey?: string) {
    if (driverMode !== 'native' && !targetKey?.trim()) {
      throw new BadRequestException(
        'Prompt and workflow scenarios require a target key',
      );
    }
  }

  private scenarioGuardString(
    row: ScenarioRecord,
    key: string,
  ): string | null {
    if (!row.guards || typeof row.guards !== 'object') return null;
    const value = (row.guards as Record<string, unknown>)[key];
    return typeof value === 'string' && value.trim()
      ? value.trim()
      : null;
  }

  private auditSummary(row: ScenarioRecord) {
    return {
      scenarioKey: row.scenarioKey,
      name: row.name,
      status: row.status,
      driverMode: row.driverMode,
      targetKey: row.targetKey,
      tenantId: row.tenantId,
      sortOrder: row.sortOrder,
    };
  }

  private async writeAudit(
    user: RequestUser,
    row: ScenarioRecord,
    action: string,
    before?: Record<string, unknown>,
    after?: Record<string, unknown>,
  ) {
    await this.audit.write({
      appId: row.appId,
      tenantId: row.tenantId,
      userId: user.sub,
      action,
      resource: 'ai_scenario',
      resourceId: row.id,
      before,
      after,
    });
  }

  private view<T extends ScenarioRecord>(
    row: T,
    tenant?: { id: string; name: string; status: string; deletedAt: Date | null },
  ) {
    return {
      ...row,
      scope: row.tenantId ? 'tenant' : 'app',
      tenant: tenant
        ? {
            id: tenant.id,
            name: tenant.name,
            status: tenant.status,
            deleted: Boolean(tenant.deletedAt),
          }
        : null,
      guards:
        row.guards && typeof row.guards === 'object' ? row.guards : {},
      subFeatures: Array.isArray(row.subFeatures) ? row.subFeatures : [],
    };
  }
}
