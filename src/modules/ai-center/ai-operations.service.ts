import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import {
  AiCallLog,
  AiCallOperation,
  AiCallOperationStatus,
  AiCallOperationType,
  Prisma,
} from '@prisma/client';
import { Queue } from 'bullmq';
import { hostname } from 'os';
import {
  assertTenantScopedAccess,
} from '../../common/tenant-scope';
import { TenantContext } from '../../common/types/authenticated-request';
import { PrismaService } from '../prisma/prisma.service';
import { WalletPointsService } from '../usage/wallet-points.service';
import { redactSensitiveText } from './ai-provider.adapter';
import {
  NoteAiCallDto,
  RefundAiCallDto,
  RetryAiCallDto,
  ReviewAiCallDto,
  WriteOffAiCallDto,
} from './dto/ai-operations.dto';
import {
  WORKFLOW_RUN_HEARTBEAT_TIMEOUT_MS,
  WORKFLOW_RUN_QUEUE,
} from './workflow-run.constants';
import { WorkflowRunService } from './workflow-run.service';

const WORKER_STALE_AFTER_MS = 45_000;
const WAITING_WARNING_AGE_MS = 60_000;
const WAITING_CRITICAL_AGE_MS = 5 * 60_000;
const WAITING_WARNING_COUNT = 100;
const FAILED_WARNING_COUNT = 20;

interface OperationDescriptor {
  type: AiCallOperationType;
  reviewStatus?: string | null;
  points?: number;
  note?: string | null;
}

interface PreparedOperation {
  operation: AiCallOperation;
  replay: boolean;
}

@Injectable()
export class AiOperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workflowRuns: WorkflowRunService,
    private readonly walletPoints: WalletPointsService,
    @InjectQueue(WORKFLOW_RUN_QUEUE)
    private readonly workflowQueue: Queue,
  ) {}

  async list(callLogId: string, tenantContext?: TenantContext) {
    const call = await this.loadCall(callLogId, tenantContext);
    const operations = await this.prisma.aiCallOperation.findMany({
      where: { aiCallLogId: call.id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
    return {
      items: operations.map((operation) => this.presentOperation(operation)),
      disposition: this.disposition(operations),
      retryable:
        call.status !== 'succeeded' &&
        call.sourceType === 'workflow_test_run' &&
        Boolean(call.sourceId),
    };
  }

  async retry(
    callLogId: string,
    body: RetryAiCallDto,
    tenantContext?: TenantContext,
  ) {
    const call = await this.loadCall(callLogId, tenantContext);
    if (call.status === 'succeeded') {
      throw new BadRequestException({
        code: 'AI_CALL_NOT_RETRYABLE',
        message: 'Succeeded AI calls cannot be retried',
      });
    }
    if (call.sourceType !== 'workflow_test_run' || !call.sourceId) {
      throw new BadRequestException({
        code: 'AI_CALL_REQUEST_NOT_RETAINED',
        message:
          'This call has no retained workflow request and cannot be retried automatically',
      });
    }
    const descriptor: OperationDescriptor = {
      type: AiCallOperationType.retry,
      reviewStatus: 'investigating',
      note: body.note?.trim() || null,
    };
    const prepared = await this.prepareOperation(
      call,
      body.idempotencyKey,
      descriptor,
      tenantContext?.userId,
    );
    if (prepared.replay) {
      return this.presentOperation(prepared.operation);
    }

    try {
      const run = await this.workflowRuns.retryFailedRun(
        call.sourceId,
        tenantContext,
        `ai-call-retry:${prepared.operation.id}`,
      );
      return await this.completeOperation(
        call,
        prepared.operation,
        {
          reviewStatus: descriptor.reviewStatus,
          workflowRunId: run.runId ?? run.id,
        },
        'AI_CALL_RETRY',
      );
    } catch (error) {
      await this.failOperation(prepared.operation, error);
      throw error;
    }
  }

  async refund(
    callLogId: string,
    body: RefundAiCallDto,
    tenantContext?: TenantContext,
  ) {
    const call = await this.loadCall(callLogId, tenantContext);
    if (!call.tenantId) {
      throw new BadRequestException({
        code: 'AI_CALL_REFUND_SCOPE_REQUIRED',
        message: 'Point refunds require a tenant-scoped AI call',
      });
    }
    const descriptor: OperationDescriptor = {
      type: AiCallOperationType.refund,
      reviewStatus: 'resolved',
      points: body.points,
      note: body.note.trim(),
    };
    const prepared = await this.prepareOperation(
      call,
      body.idempotencyKey,
      descriptor,
      tenantContext?.userId,
    );
    if (prepared.replay) {
      return this.presentOperation(prepared.operation);
    }

    try {
      const credit = await this.walletPoints.creditPoints({
        appId: call.appId,
        tenantId: call.tenantId,
        points: body.points,
        type: 'refund',
        idempotencyKey: `ai-call-refund:${prepared.operation.id}`,
        referenceType: 'ai_call',
        referenceId: call.id,
        note: descriptor.note ?? undefined,
        createdBy: tenantContext?.userId,
      });
      return await this.completeOperation(
        call,
        prepared.operation,
        {
          reviewStatus: descriptor.reviewStatus,
          walletTransactionId: credit.transaction.id,
        },
        'AI_CALL_REFUND',
        (tx) =>
          tx.usageLedger.create({
            data: {
              appId: call.appId,
              tenantId: call.tenantId!,
              featureKey: 'ai_call_refund',
              metric: 'points',
              quantity: body.points,
              sourceType: 'ai_call_refund',
              sourceId: call.id,
              costAmount: 0,
              chargeAmount: -body.points,
            },
          }),
      );
    } catch (error) {
      await this.failOperation(prepared.operation, error);
      throw error;
    }
  }

  async writeOff(
    callLogId: string,
    body: WriteOffAiCallDto,
    tenantContext?: TenantContext,
  ) {
    const call = await this.loadCall(callLogId, tenantContext);
    const descriptor: OperationDescriptor = {
      type: AiCallOperationType.write_off,
      reviewStatus: 'resolved',
      note: body.note.trim(),
    };
    const prepared = await this.prepareOperation(
      call,
      body.idempotencyKey,
      descriptor,
      tenantContext?.userId,
    );
    if (prepared.replay) {
      return this.presentOperation(prepared.operation);
    }
    return this.completeOperation(
      call,
      prepared.operation,
      { reviewStatus: descriptor.reviewStatus },
      'AI_CALL_WRITE_OFF',
    );
  }

  async review(
    callLogId: string,
    body: ReviewAiCallDto,
    tenantContext?: TenantContext,
  ) {
    const call = await this.loadCall(callLogId, tenantContext);
    const descriptor: OperationDescriptor = {
      type: AiCallOperationType.review,
      reviewStatus: body.status,
      note: body.note?.trim() || null,
    };
    const prepared = await this.prepareOperation(
      call,
      body.idempotencyKey,
      descriptor,
      tenantContext?.userId,
    );
    if (prepared.replay) {
      return this.presentOperation(prepared.operation);
    }
    return this.completeOperation(
      call,
      prepared.operation,
      { reviewStatus: descriptor.reviewStatus },
      'AI_CALL_REVIEW',
    );
  }

  async note(
    callLogId: string,
    body: NoteAiCallDto,
    tenantContext?: TenantContext,
  ) {
    const call = await this.loadCall(callLogId, tenantContext);
    const descriptor: OperationDescriptor = {
      type: AiCallOperationType.note,
      note: body.note.trim(),
    };
    const prepared = await this.prepareOperation(
      call,
      body.idempotencyKey,
      descriptor,
      tenantContext?.userId,
    );
    if (prepared.replay) {
      return this.presentOperation(prepared.operation);
    }
    return this.completeOperation(
      call,
      prepared.operation,
      {},
      'AI_CALL_NOTE',
    );
  }

  async queueHealth(tenantContext?: TenantContext) {
    if (!tenantContext?.isSuperAdmin) {
      throw new ForbiddenException(
        'Platform super administrator access is required',
      );
    }
    const now = new Date();
    const workerStaleBefore = new Date(now.getTime() - WORKER_STALE_AFTER_MS);
    const runStaleBefore = new Date(
      now.getTime() - WORKFLOW_RUN_HEARTBEAT_TIMEOUT_MS,
    );

    let queueError: string | null = null;
    let counts: Record<string, number> = {};
    let oldestWaitingAgeMs: number | null = null;
    let redisWorkers: Array<Record<string, string>> = [];
    const [countsResult, waitingResult, workersResult] =
      await Promise.allSettled([
        this.workflowQueue.getJobCounts(),
        this.workflowQueue.getJobs(['waiting'], 0, 0, true),
        this.workflowQueue.getWorkers(),
      ]);
    if (countsResult.status === 'fulfilled') {
      counts = Object.fromEntries(
        Object.entries(countsResult.value).map(([key, count]) => [
          key,
          Number(count ?? 0),
        ]),
      );
    }
    if (waitingResult.status === 'fulfilled') {
      const oldest = waitingResult.value[0];
      oldestWaitingAgeMs = oldest
        ? Math.max(0, now.getTime() - Number(oldest.timestamp ?? now))
        : null;
    }
    if (workersResult.status === 'fulfilled') {
      redisWorkers = workersResult.value.map((worker) =>
        Object.fromEntries(
          Object.entries(worker).map(([key, value]) => [key, String(value)]),
        ),
      );
    }
    const queueFailure = [countsResult, waitingResult, workersResult].find(
      (result): result is PromiseRejectedResult =>
        result.status === 'rejected',
    );
    queueError = queueFailure
      ? queueFailure.reason instanceof Error
        ? queueFailure.reason.message
        : 'Workflow queue metrics are partially unavailable'
      : null;

    const [heartbeats, staleRuns, oldestQueuedRun] = await Promise.all([
      this.prisma.aiWorkerHeartbeat.findMany({
        where: { queueName: WORKFLOW_RUN_QUEUE },
        orderBy: { heartbeatAt: 'desc' },
        take: 20,
      }),
      this.prisma.workflowTestRun.count({
        where: {
          status: 'running',
          OR: [
            { heartbeatAt: { lt: runStaleBefore } },
            {
              heartbeatAt: null,
              startedAt: { lt: runStaleBefore },
            },
          ],
        },
      }),
      this.prisma.workflowTestRun.findFirst({
        where: { status: 'queued' },
        orderBy: { queuedAt: 'asc' },
        select: { queuedAt: true, createdAt: true },
      }),
    ]);

    const latestHeartbeat = heartbeats[0]?.heartbeatAt ?? null;
    const liveHeartbeats = heartbeats.filter(
      (heartbeat) => heartbeat.heartbeatAt >= workerStaleBefore,
    );
    const oldestQueuedAgeMs = oldestQueuedRun
      ? Math.max(
          0,
          now.getTime() -
            (oldestQueuedRun.queuedAt ?? oldestQueuedRun.createdAt).getTime(),
        )
      : null;
    const waiting = counts.waiting ?? 0;
    const active = counts.active ?? 0;
    const failed = counts.failed ?? 0;
    const hasLiveWorker = liveHeartbeats.length > 0 || redisWorkers.length > 0;
    const critical =
      Boolean(queueError) ||
      staleRuns > 0 ||
      (!hasLiveWorker && waiting + active > 0) ||
      (oldestWaitingAgeMs ?? 0) >= WAITING_CRITICAL_AGE_MS;
    const degraded =
      !critical &&
      ((oldestWaitingAgeMs ?? 0) >= WAITING_WARNING_AGE_MS ||
        waiting >= WAITING_WARNING_COUNT ||
        failed >= FAILED_WARNING_COUNT);

    return {
      status: critical ? 'critical' : degraded ? 'degraded' : 'ok',
      timestamp: now.toISOString(),
      queue: {
        name: WORKFLOW_RUN_QUEUE,
        counts,
        waiting,
        active,
        delayed: counts.delayed ?? 0,
        failed,
        paused: counts.paused ?? 0,
        oldestWaitingAgeMs,
        error: queueError,
      },
      runs: {
        stale: staleRuns,
        oldestQueuedAgeMs,
        heartbeatTimeoutMs: WORKFLOW_RUN_HEARTBEAT_TIMEOUT_MS,
      },
      workers: {
        count: Math.max(redisWorkers.length, liveHeartbeats.length),
        liveCount: Math.max(redisWorkers.length, liveHeartbeats.length),
        staleCount: heartbeats.filter(
          (heartbeat) => heartbeat.heartbeatAt < workerStaleBefore,
        ).length,
        lastHeartbeatAt: latestHeartbeat?.toISOString() ?? null,
        staleAfterMs: WORKER_STALE_AFTER_MS,
        redisConnections: redisWorkers,
        heartbeats: heartbeats.map((heartbeat) => ({
          workerId: heartbeat.workerId,
          hostname: heartbeat.hostname,
          pid: heartbeat.pid,
          version: heartbeat.version,
          startedAt: heartbeat.startedAt.toISOString(),
          heartbeatAt: heartbeat.heartbeatAt.toISOString(),
          stale: heartbeat.heartbeatAt < workerStaleBefore,
        })),
      },
      thresholds: {
        waitingWarningAgeMs: WAITING_WARNING_AGE_MS,
        waitingCriticalAgeMs: WAITING_CRITICAL_AGE_MS,
        waitingWarningCount: WAITING_WARNING_COUNT,
        failedWarningCount: FAILED_WARNING_COUNT,
      },
      runtime: {
        hostname: hostname(),
        pid: process.pid,
      },
    };
  }

  private async loadCall(
    callLogId: string,
    tenantContext?: TenantContext,
  ) {
    const call = await this.prisma.aiCallLog.findUnique({
      where: { id: callLogId },
    });
    if (!call) throw new NotFoundException('AI call not found');
    assertTenantScopedAccess(
      call,
      tenantContext,
      'AI call is outside tenant context',
    );
    return call;
  }

  private async prepareOperation(
    call: AiCallLog,
    idempotencyKey: string,
    descriptor: OperationDescriptor,
    createdBy?: string,
  ): Promise<PreparedOperation> {
    const requestHash = this.requestHash(call.id, descriptor);
    const existing = await this.prisma.aiCallOperation.findUnique({
      where: {
        aiCallLogId_idempotencyKey: {
          aiCallLogId: call.id,
          idempotencyKey,
        },
      },
    });
    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new ConflictException({
          code: 'IDEMPOTENCY_KEY_REUSED',
          message:
            'Idempotency key was already used for a different AI call operation',
        });
      }
      return {
        operation: existing,
        replay: existing.status === AiCallOperationStatus.succeeded,
      };
    }

    try {
      const operation = await this.prisma.aiCallOperation.create({
        data: {
          aiCallLogId: call.id,
          appId: call.appId,
          tenantId: call.tenantId,
          type: descriptor.type,
          idempotencyKey,
          requestHash,
          reviewStatus: descriptor.reviewStatus,
          points: descriptor.points,
          note: descriptor.note,
          createdBy,
        },
      });
      return { operation, replay: false };
    } catch (error) {
      if (!this.isUniqueConstraintError(error)) throw error;
      const operation = await this.prisma.aiCallOperation.findUnique({
        where: {
          aiCallLogId_idempotencyKey: {
            aiCallLogId: call.id,
            idempotencyKey,
          },
        },
      });
      if (!operation || operation.requestHash !== requestHash) {
        throw new ConflictException({
          code: 'IDEMPOTENCY_KEY_REUSED',
          message:
            'Idempotency key was already used for a different AI call operation',
        });
      }
      return {
        operation,
        replay: operation.status === AiCallOperationStatus.succeeded,
      };
    }
  }

  private async completeOperation(
    call: AiCallLog,
    operation: AiCallOperation,
    data: {
      reviewStatus?: string | null;
      workflowRunId?: string;
      walletTransactionId?: string;
    },
    action: string,
    beforeComplete?: (
      tx: Prisma.TransactionClient,
    ) => Promise<{ id: string }>,
  ) {
    const completed = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.aiCallOperation.updateMany({
        where: {
          id: operation.id,
          status: {
            in: [
              AiCallOperationStatus.pending,
              AiCallOperationStatus.failed,
            ],
          },
        },
        data: { status: AiCallOperationStatus.succeeded },
      });
      if (claimed.count !== 1) {
        const existing = await tx.aiCallOperation.findUnique({
          where: { id: operation.id },
        });
        if (!existing) {
          throw new NotFoundException('AI call operation not found');
        }
        return existing;
      }
      const sideRecord = beforeComplete ? await beforeComplete(tx) : null;
      const updated = await tx.aiCallOperation.update({
        where: { id: operation.id },
        data: {
          status: AiCallOperationStatus.succeeded,
          reviewStatus: data.reviewStatus ?? operation.reviewStatus,
          workflowRunId: data.workflowRunId,
          walletTransactionId: data.walletTransactionId,
          usageLedgerId: sideRecord?.id,
          errorMessage: null,
          completedAt: new Date(),
        },
      });
      await tx.auditLog.create({
        data: {
          appId: call.appId,
          tenantId: call.tenantId,
          userId: operation.createdBy,
          action,
          resource: 'ai.call',
          resourceId: call.id,
          after: {
            operationId: operation.id,
            type: operation.type,
            status: updated.status,
            reviewStatus: updated.reviewStatus,
            points: updated.points,
            workflowRunId: updated.workflowRunId,
            walletTransactionId: updated.walletTransactionId,
            usageLedgerId: updated.usageLedgerId,
          } as never,
        },
      });
      return updated;
    });
    return this.presentOperation(completed);
  }

  private async failOperation(
    operation: AiCallOperation,
    error: unknown,
  ) {
    const message = redactSensitiveText(
      error instanceof Error ? error.message : String(error),
    )?.slice(0, 1000) ?? '';
    await this.prisma.aiCallOperation
      .update({
        where: { id: operation.id },
        data: {
          status: AiCallOperationStatus.failed,
          errorMessage: message,
          completedAt: new Date(),
        },
      })
      .catch(() => undefined);
  }

  private disposition(operations: AiCallOperation[]) {
    const latestReview = operations.find((operation) =>
      Boolean(operation.reviewStatus),
    );
    return {
      status: latestReview?.reviewStatus ?? 'open',
      reviewedBy: latestReview?.createdBy ?? null,
      reviewedAt: latestReview?.completedAt?.toISOString() ?? null,
    };
  }

  private presentOperation(operation: AiCallOperation) {
    return {
      id: operation.id,
      type: operation.type,
      status: operation.status,
      reviewStatus: operation.reviewStatus,
      points: operation.points,
      note: operation.note ? redactSensitiveText(operation.note) : null,
      workflowRunId: operation.workflowRunId,
      walletTransactionId: operation.walletTransactionId,
      usageLedgerId: operation.usageLedgerId,
      errorMessage: operation.errorMessage
        ? redactSensitiveText(operation.errorMessage)
        : null,
      createdAt: operation.createdAt.toISOString(),
      completedAt: operation.completedAt?.toISOString() ?? null,
    };
  }

  private requestHash(callLogId: string, descriptor: OperationDescriptor) {
    return JSON.stringify({
      callLogId,
      type: descriptor.type,
      reviewStatus: descriptor.reviewStatus ?? null,
      points: descriptor.points ?? null,
      note: descriptor.note ?? null,
    });
  }

  private isUniqueConstraintError(error: unknown) {
    return Boolean(
      error &&
        typeof error === 'object' &&
        'code' in error &&
        (error as { code?: string }).code === 'P2002',
    );
  }
}
