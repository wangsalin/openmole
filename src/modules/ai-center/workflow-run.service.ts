import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import {
  Prisma,
  Workflow,
  WorkflowTestRun,
} from '@prisma/client';
import { Queue } from 'bullmq';
import { createHash } from 'crypto';
import { buildPagination, omitUndefined } from '../../common/prisma-list';
import {
  assertTenantScopedAccess,
} from '../../common/tenant-scope';
import { TenantContext } from '../../common/types/authenticated-request';
import { PrismaService } from '../prisma/prisma.service';
import { UsageService } from '../usage/usage.service';
import {
  ListWorkflowRunsDto,
  SubmitWorkflowRunDto,
} from './dto/workflow.dto';
import {
  normalizeWorkflowGraph,
  validateWorkflowGraph,
  WorkflowGraph,
  WorkflowValidationResult,
} from './workflow-graph';
import {
  isWorkflowRunTerminalStatus,
  WORKFLOW_RUN_HEARTBEAT_TIMEOUT_MS,
  WORKFLOW_RUN_JOB_EXECUTE,
  WORKFLOW_RUN_QUEUE,
  WORKFLOW_RUN_QUEUE_TIMEOUT_MS,
} from './workflow-run.constants';
import { presentWorkflowRun } from './workflow-run.presenter';
import { WorkflowRuntimeService } from './workflow-runtime.service';
import { WorkflowService } from './workflow.service';

const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;
const FEATURE_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/;
const DEFAULT_FEATURE_KEY = 'ai_text_generate';
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_ATTEMPTS = 1;
const MAX_MAX_ATTEMPTS = 3;
const MAX_RUN_BUDGET_MS = 55 * 60 * 1000;

interface WorkflowRunRequestSnapshot {
  versionId: string;
  version: number;
  graph: WorkflowGraph;
  validation: WorkflowValidationResult;
  input: Record<string, unknown>;
  tenantId: string;
  featureKey: string;
  maxAttempts: number;
  timeoutMs: number;
}

function record(value: unknown): Record<string, unknown> {
  return value &&
    typeof value === 'object' &&
    !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

@Injectable()
export class WorkflowRunService {
  private readonly logger = new Logger(WorkflowRunService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly workflows: WorkflowService,
    private readonly runtime: WorkflowRuntimeService,
    private readonly usage: UsageService,
    @InjectQueue(WORKFLOW_RUN_QUEUE)
    private readonly queue: Queue,
  ) {}

  async submit(
    workflowId: string,
    body: SubmitWorkflowRunDto,
    tenantContext?: TenantContext,
    headerIdempotencyKey?: string,
  ) {
    const idempotencyKey = this.resolveIdempotencyKey(
      headerIdempotencyKey,
      body.idempotencyKey,
    );
    const prepared = await this.workflows.prepareLiveRun(
      workflowId,
      body,
      tenantContext,
    );
    const featureKey = this.resolveFeatureKey(body.featureKey);
    const maxAttempts = this.resolveMaxAttempts(body.maxAttempts);
    const timeoutMs = this.resolveTimeoutMs(body.timeoutMs);
    const enabledNodeCount = prepared.graph.nodes.filter(
      (node) => node.enabled !== false,
    ).length;
    const maximumRunMs = Math.max(1, enabledNodeCount) * timeoutMs;
    if (maximumRunMs > MAX_RUN_BUDGET_MS) {
      throw new BadRequestException({
        code: 'WORKFLOW_TIMEOUT_BUDGET_EXCEEDED',
        message:
          'The graph and per-node timeout exceed the maximum live execution budget',
      });
    }

    const request: WorkflowRunRequestSnapshot = {
      versionId: prepared.version.id,
      version: prepared.version.version,
      graph: prepared.graph,
      validation: prepared.validation,
      input: body.input ?? {},
      tenantId: prepared.tenantId,
      featureKey,
      maxAttempts,
      timeoutMs,
    };
    const requestHash = this.hashRequest(
      prepared.workflow,
      request,
    );
    const idempotencyWhere = {
      appId_tenantId_idempotencyKey: {
        appId: prepared.workflow.appId,
        tenantId: prepared.tenantId,
        idempotencyKey,
      },
    };
    const existing = await this.prisma.workflowTestRun.findUnique({
      where: idempotencyWhere,
    });
    if (existing) {
      return this.resolveExistingIdempotentRun(existing, requestHash);
    }

    const now = new Date();
    if (!prepared.validation.valid) {
      const blockedOutput = {
        runId: '',
        mode: 'live',
        status: 'blocked',
        version: prepared.version.version,
        validation: prepared.validation,
        nodeResults: [],
        finalOutput: null,
        providerCalls: [],
        totalCostAmount: 0,
        latencyMs: 0,
        errorCode: 'WORKFLOW_VALIDATION_FAILED',
        retryable: false,
      };
      const created = await this.createRunIdempotently(
        {
          workflowId: prepared.workflow.id,
          workflowVersionId: prepared.version.id,
          appId: prepared.workflow.appId,
          tenantId: prepared.tenantId,
          mode: 'live',
          input: request.input as never,
          request: request as never,
          output: blockedOutput as never,
          status: 'blocked',
          progress: 0,
          idempotencyKey,
          requestHash,
          errorCode: 'WORKFLOW_VALIDATION_FAILED',
          errorMessage: 'Workflow has blocking validation errors',
          completedAt: now,
          createdBy: tenantContext?.userId ?? null,
        },
        requestHash,
      );
      if (created.created) {
        await this.writeAuditSafe(
          prepared.workflow,
          prepared.tenantId,
          tenantContext?.userId,
          'ai.workflow.run.blocked',
          created.run.id,
          { status: 'blocked' },
        );
      }
      return presentWorkflowRun(created.run);
    }

    const deadlineAt = new Date(
      now.getTime() + maximumRunMs + WORKFLOW_RUN_QUEUE_TIMEOUT_MS,
    );
    const created = await this.createRunIdempotently(
      {
        workflowId: prepared.workflow.id,
        workflowVersionId: prepared.version.id,
        appId: prepared.workflow.appId,
        tenantId: prepared.tenantId,
        mode: 'live',
        input: request.input as never,
        request: request as never,
        output: {
          runId: '',
          mode: 'live',
          status: 'queued',
          version: prepared.version.version,
          validation: prepared.validation,
          nodeResults: [],
          finalOutput: null,
          providerCalls: [],
          totalCostAmount: 0,
          latencyMs: 0,
        } as never,
        status: 'queued',
        progress: 0,
        idempotencyKey,
        requestHash,
        queuedAt: now,
        deadlineAt,
        createdBy: tenantContext?.userId ?? null,
      },
      requestHash,
    );
    if (!created.created) {
      return presentWorkflowRun(created.run);
    }

    let run = created.run;
    const jobId = this.jobIdForRun(run.id);
    try {
      const job = await this.queue.add(
        WORKFLOW_RUN_JOB_EXECUTE,
        { runId: run.id },
        {
          jobId,
          attempts: 1,
          removeOnComplete: { age: 24 * 60 * 60, count: 1_000 },
          removeOnFail: { age: 7 * 24 * 60 * 60, count: 1_000 },
        },
      );
      const persistedJobId =
        typeof job.id === 'string' || typeof job.id === 'number'
          ? String(job.id)
          : jobId;
      run = await this.prisma.workflowTestRun.update({
        where: { id: run.id },
        data: { jobId: persistedJobId },
      });
      await this.writeAuditSafe(
        prepared.workflow,
        prepared.tenantId,
        tenantContext?.userId,
        'ai.workflow.run.submit',
        run.id,
        {
          status: 'queued',
          version: prepared.version.version,
          jobId: persistedJobId,
        },
      );
      return presentWorkflowRun(run);
    } catch (error) {
      this.logger.error(
        `Workflow run ${run.id} could not be enqueued`,
        error instanceof Error ? error.stack : undefined,
      );
      const failedOutput = {
        ...record(run.output),
        runId: run.id,
        status: 'failed',
        errorCode: 'WORKFLOW_RUN_ENQUEUE_FAILED',
      };
      await this.prisma.workflowTestRun
        .update({
          where: { id: run.id },
          data: {
            status: 'failed',
            errorCode: 'WORKFLOW_RUN_ENQUEUE_FAILED',
            errorMessage: 'Workflow run could not be queued',
            completedAt: new Date(),
            output: failedOutput as never,
          },
        })
        .catch(() => undefined);
      throw new ServiceUnavailableException({
        code: 'WORKFLOW_RUN_ENQUEUE_FAILED',
        message: 'Workflow run could not be queued',
        runId: run.id,
      });
    }
  }

  async list(
    workflowId: string,
    query: ListWorkflowRunsDto,
    tenantContext?: TenantContext,
  ) {
    const workflow = await this.findScopedWorkflow(
      workflowId,
      tenantContext,
    );
    const { skip, take } = buildPagination(query);
    const scope = this.runListScope(workflow, tenantContext);
    const where: Prisma.WorkflowTestRunWhereInput = omitUndefined({
      workflowId: workflow.id,
      appId: workflow.appId,
      ...scope,
      status: query.status,
      mode: query.mode,
    });
    const [items, total] = await Promise.all([
      this.prisma.workflowTestRun.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.workflowTestRun.count({ where }),
    ]);
    return {
      items: items.map(presentWorkflowRun),
      total,
      page: Number(query.page ?? 1),
      pageSize: Number(query.pageSize ?? 20),
      hasMore: skip + items.length < total,
    };
  }

  async detail(
    workflowId: string,
    runId: string,
    tenantContext?: TenantContext,
  ) {
    const run = await this.findScopedRun(
      workflowId,
      runId,
      tenantContext,
    );
    return presentWorkflowRun(run);
  }

  async cancel(
    workflowId: string,
    runId: string,
    tenantContext?: TenantContext,
  ) {
    const workflow = await this.findScopedWorkflow(
      workflowId,
      tenantContext,
    );
    let run = await this.findScopedRun(
      workflowId,
      runId,
      tenantContext,
    );
    if (isWorkflowRunTerminalStatus(run.status)) {
      return presentWorkflowRun(run);
    }
    const now = new Date();
    if (run.status === 'queued') {
      const cancelledOutput = {
        ...record(run.output),
        runId: run.id,
        status: 'cancelled',
        errorCode: 'WORKFLOW_CANCELLED',
        retryable: false,
      };
      const claimed = await this.prisma.workflowTestRun.updateMany({
        where: { id: run.id, status: 'queued' },
        data: {
          status: 'cancelled',
          cancelRequestedAt: now,
          completedAt: now,
          errorCode: 'WORKFLOW_CANCELLED',
          errorMessage: 'Cancelled before execution',
          output: cancelledOutput as never,
        },
      });
      if (claimed.count === 1) {
        await this.removeQueuedJob(run);
        await this.writeAuditSafe(
          workflow,
          run.tenantId,
          tenantContext?.userId,
          'ai.workflow.run.cancel',
          run.id,
          { status: 'cancelled', phase: 'queued' },
        );
        run = await this.reloadRun(run.id);
        return presentWorkflowRun(run);
      }
      run = await this.reloadRun(run.id);
      if (isWorkflowRunTerminalStatus(run.status)) {
        return presentWorkflowRun(run);
      }
    }
    if (run.status === 'running' && !run.cancelRequestedAt) {
      const claimed = await this.prisma.workflowTestRun.updateMany({
        where: {
          id: run.id,
          status: 'running',
          cancelRequestedAt: null,
        },
        data: { cancelRequestedAt: now },
      });
      if (claimed.count === 1) {
        await this.writeAuditSafe(
          workflow,
          run.tenantId,
          tenantContext?.userId,
          'ai.workflow.run.cancel.request',
          run.id,
          { status: 'running', phase: 'running' },
        );
      }
      run = await this.reloadRun(run.id);
    }
    return presentWorkflowRun(run);
  }

  async retryFailedRun(
    runId: string,
    tenantContext?: TenantContext,
    idempotencyKey?: string,
  ) {
    const previous = await this.prisma.workflowTestRun.findUnique({
      where: { id: runId },
    });
    if (!previous) throw new NotFoundException('Workflow run not found');
    assertTenantScopedAccess(
      previous,
      tenantContext,
      'Workflow run is outside tenant context',
    );
    if (!['failed', 'timed_out'].includes(previous.status)) {
      throw new BadRequestException({
        code: 'WORKFLOW_RUN_NOT_RETRYABLE',
        message: 'Only failed or timed out workflow runs can be retried',
      });
    }
    const request = this.parseRequestSnapshot(previous.request);
    if (!request) {
      throw new BadRequestException({
        code: 'WORKFLOW_RUN_REQUEST_NOT_RETAINED',
        message: 'The original workflow request snapshot is unavailable',
      });
    }
    await this.findScopedWorkflow(previous.workflowId, tenantContext);
    return this.submit(
      previous.workflowId,
      {
        input: request.input,
        tenantId: previous.tenantId ?? undefined,
        featureKey: request.featureKey,
        maxAttempts: request.maxAttempts,
        timeoutMs: request.timeoutMs,
      },
      tenantContext,
      idempotencyKey,
    );
  }

  async processQueuedRun(runId: string) {
    let run = await this.prisma.workflowTestRun.findUnique({
      where: { id: runId },
    });
    if (!run) {
      this.logger.warn(`Workflow run ${runId} was not found`);
      return undefined;
    }
    if (run.status !== 'queued' || run.cancelRequestedAt) {
      return presentWorkflowRun(run);
    }
    const now = new Date();
    if (run.deadlineAt && run.deadlineAt.getTime() <= now.getTime()) {
      run = await this.markTimedOut(run, now);
      return presentWorkflowRun(run);
    }
    const claimed = await this.prisma.workflowTestRun.updateMany({
      where: {
        id: run.id,
        status: 'queued',
        cancelRequestedAt: null,
      },
      data: {
        status: 'running',
        startedAt: now,
        heartbeatAt: now,
      },
    });
    if (claimed.count !== 1) {
      run = await this.reloadRun(run.id);
      return presentWorkflowRun(run);
    }
    run = await this.reloadRun(run.id);

    try {
      const request = this.parseRequestSnapshot(run.request);
      if (!request || !run.tenantId) {
        throw new Error('Workflow run snapshot is invalid');
      }
      const [workflow, version] = await Promise.all([
        this.prisma.workflow.findFirst({
          where: { id: run.workflowId, appId: run.appId },
        }),
        run.workflowVersionId
          ? this.prisma.workflowVersion.findFirst({
              where: {
                id: run.workflowVersionId,
                workflowId: run.workflowId,
              },
            })
          : Promise.resolve(null),
      ]);
      if (!workflow || !version) {
        throw new Error('Workflow or version is no longer available');
      }
      if (
        workflow.status === 'archived' ||
        workflow.status === 'disabled'
      ) {
        throw new Error('Workflow is no longer runnable');
      }
      const graph = normalizeWorkflowGraph(request.graph);
      const structural = validateWorkflowGraph(graph);
      if (!structural.valid) {
        throw new Error('Workflow graph is invalid');
      }
      const validation: WorkflowValidationResult = {
        ...structural,
        errors: request.validation?.errors ?? structural.errors,
        warnings: request.validation?.warnings ?? structural.warnings,
        valid:
          request.validation?.valid === false
            ? false
            : structural.valid,
      };
      if (!validation.valid) {
        throw new Error('Workflow validation is no longer valid');
      }
      const tenantContext: TenantContext = {
        appId: run.appId,
        tenantId: run.tenantId,
        userId: run.createdBy ?? undefined,
        isPlatform: false,
        isSuperAdmin: false,
        isAppScope: false,
        roleIds: [],
      };
      return await this.runtime.execute({
        workflow,
        version,
        graph,
        validation,
        input: request.input,
        tenantContext,
        idempotencyKey: this.usageIdempotencyKey(run.id),
        tenantId: run.tenantId,
        featureKey: request.featureKey,
        maxAttempts: request.maxAttempts,
        timeoutMs: request.timeoutMs,
        runId: run.id,
      });
    } catch (error) {
      return this.failRunBeforeRuntime(run, error);
    }
  }

  async recoverStaleRuns(limit = 50) {
    const now = new Date();
    const staleBefore = new Date(
      now.getTime() - WORKFLOW_RUN_HEARTBEAT_TIMEOUT_MS,
    );
    const runs = await this.prisma.workflowTestRun.findMany({
      where: {
        status: { in: ['queued', 'running'] },
        OR: [
          { deadlineAt: { lte: now } },
          {
            status: 'running',
            heartbeatAt: { lt: staleBefore },
          },
          {
            status: 'running',
            heartbeatAt: null,
            startedAt: { lt: staleBefore },
          },
        ],
      },
      take: limit,
      orderBy: { createdAt: 'asc' },
    });
    let recovered = 0;
    for (const run of runs) {
      const recoveredRun = await this.markTimedOut(run, now, staleBefore);
      if (recoveredRun.status === 'timed_out') {
        recovered += 1;
      }
    }
    return { recovered };
  }

  private async createRunIdempotently(
    data: Prisma.WorkflowTestRunUncheckedCreateInput,
    requestHash: string,
  ) {
    try {
      const run = await this.prisma.workflowTestRun.create({ data });
      return { run, created: true };
    } catch (error) {
      if (!this.isUniqueConstraintError(error)) throw error;
      const idempotencyKey = data.idempotencyKey;
      const tenantId = data.tenantId ?? null;
      if (!idempotencyKey) throw error;
      const existing = tenantId
        ? await this.prisma.workflowTestRun.findUnique({
            where: {
              appId_tenantId_idempotencyKey: {
                appId: data.appId,
                tenantId,
                idempotencyKey,
              },
            },
          })
        : await this.prisma.workflowTestRun.findFirst({
            where: {
              appId: data.appId,
              tenantId: null,
              idempotencyKey,
            },
          });
      if (!existing) throw error;
      this.resolveExistingIdempotentRun(existing, requestHash);
      return { run: existing, created: false };
    }
  }

  private resolveExistingIdempotentRun(
    run: WorkflowTestRun,
    requestHash: string,
  ) {
    if (run.requestHash && run.requestHash !== requestHash) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_KEY_REUSED',
        message:
          'Idempotency-Key was already used with a different workflow run request',
      });
    }
    return presentWorkflowRun(run);
  }

  private async failRunBeforeRuntime(
    run: WorkflowTestRun,
    error: unknown,
  ) {
    this.logger.warn(
      `Workflow run ${run.id} failed before runtime: ${
        error instanceof Error ? error.message : 'unknown error'
      }`,
    );
    const current = await this.prisma.workflowTestRun.findUnique({
      where: { id: run.id },
    });
    if (!current) {
      throw new NotFoundException('Workflow run not found');
    }
    if (isWorkflowRunTerminalStatus(current.status)) {
      return presentWorkflowRun(current);
    }
    const now = new Date();
    const errorCode = 'WORKFLOW_RUN_EXECUTION_FAILED';
    const output = {
      ...record(current.output),
      runId: current.id,
      mode: current.mode,
      status: 'failed',
      errorCode,
      retryable: false,
    };
    const claimed = await this.prisma.workflowTestRun.updateMany({
      where: {
        id: current.id,
        status: { in: ['queued', 'running'] },
      },
      data: {
        status: 'failed',
        errorCode,
        errorMessage: 'Workflow execution could not be completed',
        completedAt: now,
        heartbeatAt: now,
        output: output as never,
      },
    });
    await this.releaseUsageForRun(current, errorCode, output);
    if (claimed.count === 1) {
      await this.writeAuditSafe(
        { appId: current.appId, tenantId: current.tenantId },
        current.tenantId,
        current.createdBy ?? undefined,
        'ai.workflow.run.failed',
        current.id,
        { status: 'failed', errorCode },
      );
    }
    const latest = await this.reloadRun(current.id);
    return presentWorkflowRun(latest);
  }

  private async markTimedOut(
    run: WorkflowTestRun,
    now: Date,
    staleBefore = new Date(
      now.getTime() - WORKFLOW_RUN_HEARTBEAT_TIMEOUT_MS,
    ),
  ) {
    const request = record(run.request);
    const output = {
      ...record(run.output),
      runId: run.id,
      mode: run.mode,
      status: 'timed_out',
      version:
        typeof request.version === 'number'
          ? request.version
          : record(run.output).version ?? null,
      errorCode: 'WORKFLOW_RUN_TIMED_OUT',
      retryable: false,
    };
    const staleCondition: Prisma.WorkflowTestRunWhereInput =
      run.status === 'queued'
        ? { deadlineAt: { lte: now } }
        : {
            OR: [
              { deadlineAt: { lte: now } },
              { heartbeatAt: { lt: staleBefore } },
              {
                heartbeatAt: null,
                startedAt: { lt: staleBefore },
              },
            ],
          };
    const claimed = await this.prisma.workflowTestRun.updateMany({
      where: {
        id: run.id,
        status: run.status,
        ...staleCondition,
      },
      data: {
        status: 'timed_out',
        errorCode: 'WORKFLOW_RUN_TIMED_OUT',
        errorMessage: 'Workflow run exceeded its execution deadline',
        completedAt: now,
        output: output as never,
      },
    });
    if (claimed.count !== 1) {
      return this.reloadRun(run.id);
    }
    await this.releaseUsageForRun(
      run,
      'WORKFLOW_RUN_TIMED_OUT',
      output,
    );
    await this.writeAuditSafe(
      { appId: run.appId, tenantId: run.tenantId },
      run.tenantId,
      run.createdBy ?? undefined,
      'ai.workflow.run.timeout',
      run.id,
      { status: 'timed_out' },
    );
    return this.reloadRun(run.id);
  }

  private async releaseUsageForRun(
    run: Pick<
      WorkflowTestRun,
      'id' | 'appId' | 'tenantId' | 'operationId'
    >,
    errorCode: string,
    response: Record<string, unknown>,
  ) {
    try {
      let operation = run.operationId
        ? await this.prisma.usageOperation.findUnique({
            where: { id: run.operationId },
          })
        : null;
      if (!operation && run.tenantId) {
        operation = await this.prisma.usageOperation.findUnique({
          where: {
            appId_tenantId_idempotencyKey: {
              appId: run.appId,
              tenantId: run.tenantId,
              idempotencyKey: this.usageIdempotencyKey(run.id),
            },
          },
        });
      }
      if (operation?.status === 'pending') {
        await this.usage.failOperation(
          operation.id,
          errorCode,
          response,
        );
      }
    } catch (error) {
      this.logger.warn(
        `Usage reservation for workflow run ${run.id} could not be released: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }

  private async removeQueuedJob(run: WorkflowTestRun) {
    const jobId = run.jobId ?? this.jobIdForRun(run.id);
    try {
      const job = await this.queue.getJob(jobId);
      if (job && typeof job.remove === 'function') {
        await job.remove();
      }
    } catch (error) {
      this.logger.warn(
        `Queued workflow job ${jobId} could not be removed: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }

  private async findScopedWorkflow(
    workflowId: string,
    tenantContext?: TenantContext,
  ) {
    const workflow = await this.prisma.workflow.findUnique({
      where: { id: workflowId },
    });
    if (!workflow) throw new NotFoundException('Workflow not found');
    assertTenantScopedAccess(workflow, tenantContext);
    return workflow;
  }

  private async findScopedRun(
    workflowId: string,
    runId: string,
    tenantContext?: TenantContext,
  ) {
    const workflow = await this.findScopedWorkflow(
      workflowId,
      tenantContext,
    );
    const run = await this.prisma.workflowTestRun.findFirst({
      where: {
        id: runId,
        workflowId: workflow.id,
        appId: workflow.appId,
      },
    });
    if (!run) throw new NotFoundException('Workflow run not found');
    if (!tenantContext?.isSuperAdmin) {
      if (!tenantContext?.appId || tenantContext.appId !== run.appId) {
        throw new ForbiddenException(
          'Workflow run is outside current app context',
        );
      }
      if (tenantContext.isPlatform) {
        if (
          tenantContext.tenantId &&
          tenantContext.tenantId !== run.tenantId
        ) {
          throw new ForbiddenException(
            'Workflow run is outside current tenant context',
          );
        }
      } else if (
        !tenantContext.isAppScope &&
        tenantContext.tenantId !== run.tenantId
      ) {
        throw new ForbiddenException(
          'Workflow run is outside current tenant context',
        );
      }
    }
    return run;
  }

  private runListScope(
    workflow: Workflow,
    tenantContext?: TenantContext,
  ): Prisma.WorkflowTestRunWhereInput {
    if (tenantContext?.isSuperAdmin) return {};
    if (!tenantContext?.appId || tenantContext.appId !== workflow.appId) {
      throw new ForbiddenException(
        'Workflow runs are outside current app context',
      );
    }
    if (tenantContext.isPlatform) {
      return tenantContext.tenantId
        ? { tenantId: tenantContext.tenantId }
        : {};
    }
    if (tenantContext.isAppScope) return {};
    return { tenantId: tenantContext.tenantId ?? null };
  }

  private parseRequestSnapshot(
    value: unknown,
  ): WorkflowRunRequestSnapshot | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }
    const snapshot = value as Partial<WorkflowRunRequestSnapshot>;
    if (
      typeof snapshot.versionId !== 'string' ||
      typeof snapshot.version !== 'number' ||
      !snapshot.graph ||
      typeof snapshot.graph !== 'object' ||
      !snapshot.input ||
      typeof snapshot.input !== 'object' ||
      Array.isArray(snapshot.input) ||
      typeof snapshot.tenantId !== 'string' ||
      typeof snapshot.featureKey !== 'string' ||
      typeof snapshot.maxAttempts !== 'number' ||
      typeof snapshot.timeoutMs !== 'number'
    ) {
      return null;
    }
    return snapshot as WorkflowRunRequestSnapshot;
  }

  private resolveIdempotencyKey(
    headerKey?: string,
    bodyKey?: string,
  ) {
    const header = headerKey?.trim() ?? '';
    const body = bodyKey?.trim() ?? '';
    if (header && body && header !== body) {
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_MISMATCH',
        message:
          'Idempotency-Key header and body idempotencyKey must match',
      });
    }
    const key = header || body;
    if (!key) {
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'Idempotency-Key is required for live workflow runs',
      });
    }
    if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_INVALID',
        message:
          'Idempotency-Key must contain 8 to 128 URL-safe characters',
      });
    }
    return key;
  }

  private resolveFeatureKey(value?: string) {
    const normalized = value?.trim() || DEFAULT_FEATURE_KEY;
    if (!FEATURE_KEY_PATTERN.test(normalized)) {
      throw new BadRequestException('Workflow featureKey is invalid');
    }
    return normalized;
  }

  private resolveMaxAttempts(value?: number) {
    return Math.min(
      Math.max(value ?? DEFAULT_MAX_ATTEMPTS, 1),
      MAX_MAX_ATTEMPTS,
    );
  }

  private resolveTimeoutMs(value?: number) {
    return Math.min(
      Math.max(value ?? DEFAULT_TIMEOUT_MS, 1_000),
      MAX_TIMEOUT_MS,
    );
  }

  private hashRequest(
    workflow: Workflow,
    request: WorkflowRunRequestSnapshot,
  ) {
    return createHash('sha256')
      .update(
        this.stableStringify({
          appId: workflow.appId,
          workflowId: workflow.id,
          versionId: request.versionId,
          version: request.version,
          graph: request.graph,
          input: request.input,
          tenantId: request.tenantId,
          featureKey: request.featureKey,
          maxAttempts: request.maxAttempts,
          timeoutMs: request.timeoutMs,
          mode: 'live',
        }),
      )
      .digest('hex');
  }

  private stableStringify(value: unknown): string {
    if (value === null || typeof value !== 'object') {
      return JSON.stringify(value) ?? 'undefined';
    }
    if (Array.isArray(value)) {
      return `[${value
        .map((item) => this.stableStringify(item))
        .join(',')}]`;
    }
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, child]) => child !== undefined)
      .sort(([left], [right]) => left.localeCompare(right));
    return `{${entries
      .map(
        ([key, child]) =>
          `${JSON.stringify(key)}:${this.stableStringify(child)}`,
      )
      .join(',')}}`;
  }

  private usageIdempotencyKey(runId: string) {
    return `workflow-run:${runId}`;
  }

  private jobIdForRun(runId: string) {
    return `workflow-run-${runId}`;
  }

  private isUniqueConstraintError(error: unknown) {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === 'P2002'
    );
  }

  private async reloadRun(runId: string) {
    const run = await this.prisma.workflowTestRun.findUnique({
      where: { id: runId },
    });
    if (!run) throw new NotFoundException('Workflow run not found');
    return run;
  }

  private async writeAuditSafe(
    workflow: { appId: string; tenantId?: string | null },
    tenantId: string | null,
    userId: string | undefined,
    action: string,
    runId: string,
    after: Record<string, unknown>,
  ) {
    try {
      await this.prisma.auditLog.create({
        data: {
          appId: workflow.appId,
          tenantId,
          userId: userId ?? null,
          action,
          resource: 'workflow_run',
          resourceId: runId,
          after: after as never,
        },
      });
    } catch {
      this.logger.warn(
        `Workflow run ${runId} audit record could not be written`,
      );
    }
  }
}
