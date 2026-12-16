import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import {
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import { hostname } from 'os';
import { PrismaService } from '../prisma/prisma.service';
import {
  WORKFLOW_RUN_JOB_EXECUTE,
  WORKFLOW_RUN_JOB_RECOVER,
  WORKFLOW_RUN_QUEUE,
  WORKFLOW_RUN_RECOVERY_INTERVAL_MS,
} from './workflow-run.constants';
import { WorkflowRunService } from './workflow-run.service';

@Processor(WORKFLOW_RUN_QUEUE)
export class WorkflowRunProcessor
  extends WorkerHost
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(WorkflowRunProcessor.name);
  private readonly workerId =
    process.env.WORKFLOW_WORKER_ID?.trim() ||
    `${hostname()}:${process.pid}:${randomUUID()}`;
  private readonly startedAt = new Date();
  private heartbeatTimer?: NodeJS.Timeout;

  constructor(
    private readonly runs: WorkflowRunService,
    private readonly prisma: PrismaService,
    @InjectQueue(WORKFLOW_RUN_QUEUE)
    private readonly queue: Queue,
  ) {
    super();
  }

  async onModuleInit() {
    await this.recordHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      void this.recordHeartbeat();
    }, 15_000);
    this.heartbeatTimer.unref();
    try {
      await this.queue.add(
        WORKFLOW_RUN_JOB_RECOVER,
        {},
        {
          repeat: { every: WORKFLOW_RUN_RECOVERY_INTERVAL_MS },
          removeOnComplete: { count: 10 },
          removeOnFail: { count: 10 },
        },
      );
    } catch (error) {
      this.logger.warn(
        `Workflow run recovery scheduler could not be registered: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }

  onModuleDestroy() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
  }

  async process(job: Job) {
    if (job.name === WORKFLOW_RUN_JOB_EXECUTE) {
      const runId = String(job.data?.runId ?? '').trim();
      if (!runId) {
        throw new Error('Workflow run job is missing runId');
      }
      return this.runs.processQueuedRun(runId);
    }
    if (job.name === WORKFLOW_RUN_JOB_RECOVER) {
      return this.runs.recoverStaleRuns();
    }
    return { ignored: true, jobName: job.name };
  }

  private async recordHeartbeat() {
    try {
      await this.prisma.aiWorkerHeartbeat.upsert({
        where: {
          queueName_workerId: {
            queueName: WORKFLOW_RUN_QUEUE,
            workerId: this.workerId,
          },
        },
        update: { heartbeatAt: new Date() },
        create: {
          queueName: WORKFLOW_RUN_QUEUE,
          workerId: this.workerId,
          hostname: hostname(),
          pid: process.pid,
          version: process.env.npm_package_version,
          startedAt: this.startedAt,
          heartbeatAt: new Date(),
        },
      });
    } catch (error) {
      this.logger.warn(
        `Workflow worker heartbeat could not be recorded: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }
}
