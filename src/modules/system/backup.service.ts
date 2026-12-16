import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { createReadStream } from 'node:fs';
import {
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import * as path from 'node:path';
import { buildPagination, omitUndefined } from '../../common/prisma-list';
import {
  AuthenticatedRequest,
  TenantContext,
} from '../../common/types/authenticated-request';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  BackupCommandRunner,
  normalizeBackupObjectPrefix,
  redactBackupError,
} from './backup-command.runner';
import {
  buildBackupRemoteObjectKey,
  BackupObjectStorageGateway,
} from './backup-object-storage.gateway';
import {
  ListBackupDrillsDto,
  ListBackupRunsDto,
  RecordBackupDrillDto,
  TriggerBackupDto,
  UpdateBackupPolicyDto,
} from './dto/backup.dto';

const DEFAULT_POLICY = {
  enabled: false,
  targetMode: 'local',
  intervalHours: 24,
  retentionCount: 7,
  includeDatabase: true,
  includeObjects: true,
  objectPrefix: null,
  lastScheduledAt: null,
  nextRunAt: null,
};

const REQUIRED_DRILL_STAGES = [
  'temporary_write',
  'read_back',
  'checksum',
  'target_database',
  'restore_data',
] as const;

interface BackupManifest {
  version: 1;
  createdAt: string;
  includeDatabase: boolean;
  includeObjects: boolean;
  database: { file: string; sha256: string } | null;
  objects: Array<{ path: string; sizeBytes: number; sha256: string }>;
}

@Injectable()
export class BackupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BackupService.name);
  private scheduler?: NodeJS.Timeout;
  private readonly processing = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly commands: BackupCommandRunner,
    private readonly remoteBackups: BackupObjectStorageGateway,
    private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    void this.recoverAndResumeRuns(false).catch((error) => {
      this.logger.error(`Backup recovery failed: ${redactBackupError(error)}`);
    });
    this.scheduler = setInterval(() => void this.scheduleTick(), 60_000);
    this.scheduler.unref?.();
  }

  onModuleDestroy() {
    if (this.scheduler) clearInterval(this.scheduler);
  }

  async policy() {
    const policy = await this.prisma.backupPolicy.findUnique({
      where: { singletonKey: 'global' },
    });
    return policy ?? DEFAULT_POLICY;
  }

  async updatePolicy(
    body: UpdateBackupPolicyDto,
    tenantContext: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    this.assertSuperAdmin(tenantContext);
    if (body.includeDatabase === false && body.includeObjects === false) {
      throw new BadRequestException(
        'At least one backup source must be enabled',
      );
    }
    const before = await this.policy();
    const includeDatabase = body.includeDatabase ?? before.includeDatabase;
    const includeObjects = body.includeObjects ?? before.includeObjects;
    const targetMode = body.targetMode ?? before.targetMode ?? 'local';
    if (!includeDatabase && !includeObjects) {
      throw new BadRequestException(
        'At least one backup source must be enabled',
      );
    }
    const intervalHours = body.intervalHours ?? before.intervalHours;
    if (targetMode === 'object-storage') {
      await this.remoteBackups.resolveTarget();
    }
    const objectPrefix =
      body.objectPrefix === undefined
        ? undefined
        : this.normalizedObjectPrefix(body.objectPrefix);
    const nextRunAt =
      body.enabled === false
        ? null
        : !before.enabled ||
            body.enabled === true ||
            body.intervalHours !== undefined
          ? new Date(Date.now() + intervalHours * 3_600_000)
          : (before.nextRunAt ??
            new Date(Date.now() + intervalHours * 3_600_000));
    const policy = await this.prisma.backupPolicy.upsert({
      where: { singletonKey: 'global' },
      update: omitUndefined({
        enabled: body.enabled,
        targetMode,
        intervalHours: body.intervalHours,
        retentionCount: body.retentionCount,
        includeDatabase,
        includeObjects,
        objectPrefix,
        nextRunAt,
        updatedBy: tenantContext.userId,
      }),
      create: {
        singletonKey: 'global',
        enabled: body.enabled ?? false,
        targetMode,
        intervalHours: body.intervalHours ?? 24,
        retentionCount: body.retentionCount ?? 7,
        includeDatabase,
        includeObjects,
        objectPrefix: objectPrefix || null,
        nextRunAt,
        updatedBy: tenantContext.userId,
      },
    });
    await this.audit.write({
      userId: tenantContext.userId,
      action: 'system.backup.policy.update',
      resource: 'backup-policy',
      resourceId: policy.id,
      ip: request?.ip,
      userAgent: request?.get?.('user-agent'),
      before: this.presentPolicy(before),
      after: this.presentPolicy(policy),
    });
    return this.presentPolicy(policy);
  }

  async list(query: ListBackupRunsDto) {
    const { skip, take } = buildPagination(query);
    const where = omitUndefined({
      status: query.status,
      trigger: query.trigger,
      ...(query.search
        ? {
            OR: [
              { id: { contains: query.search.trim(), mode: 'insensitive' } },
              {
                archiveFileName: {
                  contains: query.search.trim(),
                  mode: 'insensitive',
                },
              },
            ],
          }
        : {}),
    });
    const [items, total] = await Promise.all([
      this.prisma.backupRun.findMany({
        where,
        skip,
        take,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.backupRun.count({ where }),
    ]);
    return {
      items: items.map((item) => this.presentRun(item)),
      page: Number(query.page ?? 1),
      pageSize: Number(query.pageSize ?? 20),
      total,
      hasMore: skip + items.length < total,
    };
  }

  async detail(id: string) {
    const run = await this.prisma.backupRun.findUnique({ where: { id } });
    if (!run) throw new NotFoundException('Backup run not found');
    return this.presentRun(run);
  }

  async listDrills(query: ListBackupDrillsDto) {
    const { skip, take } = buildPagination(query);
    const where = omitUndefined({
      backupRunId: query.backupRunId,
      status: query.status,
    });
    const [items, total] = await Promise.all([
      this.prisma.backupDrill.findMany({
        where,
        skip,
        take,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.backupDrill.count({ where }),
    ]);
    return {
      items,
      page: Number(query.page ?? 1),
      pageSize: Number(query.pageSize ?? 20),
      total,
      hasMore: skip + items.length < total,
    };
  }

  async recordDrill(
    id: string,
    body: RecordBackupDrillDto,
    tenantContext: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    this.assertSuperAdmin(tenantContext);
    const run = await this.prisma.backupRun.findUnique({ where: { id } });
    if (!run) throw new NotFoundException('Backup run not found');
    if (run.status !== 'succeeded') {
      throw new BadRequestException(
        'Restore drills can only reference a completed backup',
      );
    }
    const startedAt = new Date(body.startedAt);
    const finishedAt = new Date(body.finishedAt);
    if (
      !Number.isFinite(startedAt.getTime()) ||
      !Number.isFinite(finishedAt.getTime()) ||
      finishedAt < startedAt
    ) {
      throw new BadRequestException('Restore drill time range is invalid');
    }
    const stageKeys = new Set(body.stages.map((stage) => stage.key));
    if (stageKeys.size !== body.stages.length) {
      throw new BadRequestException('Restore drill stages must be unique');
    }
    if (body.status === 'passed') {
      const complete = REQUIRED_DRILL_STAGES.every((key) =>
        body.stages.some(
          (stage) => stage.key === key && stage.status === 'passed',
        ),
      );
      if (!complete) {
        throw new BadRequestException(
          'A passed restore drill requires every recovery stage to pass',
        );
      }
    }
    const existing = await this.prisma.backupDrill.findFirst({
      where: {
        backupRunId: id,
        reportSha256: body.reportSha256.toLowerCase(),
      },
    });
    if (existing) return existing;
    const drill = await this.prisma.backupDrill.create({
      data: {
        backupRunId: id,
        status: body.status,
        target: body.target.trim(),
        reportSha256: body.reportSha256.toLowerCase(),
        startedAt,
        finishedAt,
        durationMs: finishedAt.getTime() - startedAt.getTime(),
        stages: body.stages.map((stage) =>
          omitUndefined({
            key: stage.key,
            status: stage.status,
            message: stage.message,
            durationMs: stage.durationMs,
          }),
        ) as unknown as Prisma.InputJsonValue,
        notes: body.notes?.trim() || null,
        performedBy: tenantContext.userId,
      },
    });
    await this.audit.write({
      userId: tenantContext.userId,
      action: 'system.backup.drill.record',
      resource: 'backup-drill',
      resourceId: drill.id,
      ip: request?.ip,
      userAgent: request?.get?.('user-agent'),
      after: {
        backupRunId: id,
        status: drill.status,
        target: drill.target,
        reportSha256: drill.reportSha256,
      },
    });
    return drill;
  }

  async trigger(
    body: TriggerBackupDto,
    tenantContext: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    this.assertSuperAdmin(tenantContext);
    const policy = await this.policy();
    const includeDatabase = body.includeDatabase ?? policy.includeDatabase;
    const includeObjects = body.includeObjects ?? policy.includeObjects;
    if (!includeDatabase && !includeObjects) {
      throw new BadRequestException(
        'At least one backup source must be enabled',
      );
    }
    const targetMode = policy.targetMode ?? 'local';
    const remoteTarget =
      targetMode === 'object-storage'
        ? await this.remoteBackups.resolveTarget()
        : undefined;
    const run = await this.createRunIfIdle({
      trigger: 'manual',
      status: 'queued',
      target:
        targetMode === 'object-storage'
          ? 'object-storage'
          : 'local-volume',
      remoteStorageSnapshot: remoteTarget?.snapshot as
        | Prisma.InputJsonValue
        | undefined,
      remoteUploadStatus: remoteTarget ? 'pending' : 'skipped',
      includeDatabase,
      includeObjects,
      objectPrefix: policy.objectPrefix,
      requestedBy: tenantContext.userId,
    });
    await this.audit.write({
      userId: tenantContext.userId,
      action: 'system.backup.run.request',
      resource: 'backup-run',
      resourceId: run.id,
      ip: request?.ip,
      userAgent: request?.get?.('user-agent'),
      after: { includeDatabase, includeObjects },
    });
    setImmediate(() => void this.processQueuedRun(run.id));
    return this.presentRun(run);
  }

  async verify(
    id: string,
    tenantContext: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    this.assertSuperAdmin(tenantContext);
    const run = await this.prisma.backupRun.findUnique({ where: { id } });
    if (!run) throw new NotFoundException('Backup run not found');
    const source = await this.materializeArchive(run);
    const extractionDirectory = await this.uniqueWorkDirectory('verify');
    try {
      const archiveSha256 = await this.commands.sha256File(source.path);
      if (run.sha256 && archiveSha256 !== run.sha256) {
        await this.prisma.backupRun.update({
          where: { id },
          data: {
            verificationStatus: 'failed',
            verificationMessage:
              'Archive checksum does not match the backup record',
            verificationDetails: {
              expectedSha256: run.sha256,
              actualSha256: archiveSha256,
            },
            verifiedAt: new Date(),
          },
        });
        throw new BadRequestException('Backup archive checksum mismatch');
      }
      await this.commands.extractArchive(source.path, extractionDirectory);
      const manifest = JSON.parse(
        await readFile(path.join(extractionDirectory, 'manifest.json'), 'utf8'),
      ) as BackupManifest;
      if (manifest.database) {
        const databasePath = this.safeChildPath(
          extractionDirectory,
          manifest.database.file,
        );
        const actualHash = await this.commands.sha256File(databasePath);
        if (actualHash !== manifest.database.sha256) {
          throw new Error('Database dump checksum mismatch');
        }
        await this.commands.verifyDatabaseDump(databasePath);
      }
      let verifiedObjects = 0;
      for (const object of manifest.objects) {
        const objectPath = this.safeChildPath(extractionDirectory, object.path);
        const actualHash = await this.commands.sha256File(objectPath);
        if (actualHash !== object.sha256) {
          throw new Error(`Object checksum mismatch: ${object.path}`);
        }
        verifiedObjects += 1;
      }
      const details = {
        archiveSha256,
        databaseVerified: Boolean(manifest.database),
        verifiedObjects,
      };
      const verified = await this.prisma.backupRun.update({
        where: { id },
        data: {
          verificationStatus: 'passed',
          verificationMessage:
            'Archive, database dump, and object checksums verified',
          verificationDetails: details,
          verifiedAt: new Date(),
        },
      });
      await this.audit.write({
        userId: tenantContext.userId,
        action: 'system.backup.verify',
        resource: 'backup-run',
        resourceId: id,
        ip: request?.ip,
        userAgent: request?.get?.('user-agent'),
        after: details,
      });
      return this.presentRun(verified);
    } catch (error) {
      const message = redactBackupError(error);
      await this.prisma.backupRun.update({
        where: { id },
        data: {
          verificationStatus: 'failed',
          verificationMessage: message,
          verifiedAt: new Date(),
        },
      });
      throw new BadRequestException(message);
    } finally {
      await rm(extractionDirectory, { recursive: true, force: true });
      await source.cleanup();
    }
  }

  async download(
    id: string,
    tenantContext: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    this.assertSuperAdmin(tenantContext);
    const run = await this.prisma.backupRun.findUnique({ where: { id } });
    if (!run) {
      throw new NotFoundException('Backup archive not found');
    }
    const source = await this.materializeArchive(run);
    await this.audit.write({
      userId: tenantContext.userId,
      action: 'system.backup.download',
      resource: 'backup-run',
      resourceId: id,
      ip: request?.ip,
      userAgent: request?.get?.('user-agent'),
    });
    const stream = createReadStream(source.path);
    stream.once('close', () => {
      void source.cleanup();
    });
    return {
      stream,
      fileName:
        run.archiveFileName ??
        path.basename(source.path),
      sizeBytes: source.sizeBytes,
    };
  }

  private async processQueuedRun(id: string) {
    if (this.processing.has(id)) return;
    this.processing.add(id);
    const startedAt = new Date();
    let workDirectory: string | undefined;
    let archivePath: string | undefined;
    let archiveFileName: string | undefined;
    let archiveSizeBytes: bigint | undefined;
    let archiveSha256: string | undefined;
    let objectCount = 0;
    let policy: Awaited<ReturnType<BackupService['policy']>> | undefined;
    let remoteObjectKey: string | undefined;
    let remoteUploadedAt: Date | undefined;
    let remoteUploadError: string | undefined;
    let remoteTarget:
      | Awaited<ReturnType<BackupObjectStorageGateway['resolveTarget']>>
      | undefined;
    let persisted = false;
    try {
      const claimed = await this.prisma.backupRun.updateMany({
        where: { id, status: 'queued' },
        data: { status: 'running', startedAt },
      });
      if (claimed.count !== 1) return;
      const run = await this.prisma.backupRun.findUnique({ where: { id } });
      if (!run) return;
      workDirectory = await this.uniqueWorkDirectory('run');
      const archiveDirectory = this.backupDirectory();
      await mkdir(archiveDirectory, { recursive: true });
      archiveFileName = `openmole-${new Date()
        .toISOString()
        .replace(/[:.]/g, '-')}-${id}.tar.gz`;
      archivePath = path.join(archiveDirectory, archiveFileName);
      try {
        const databaseFile = 'database.dump';
        let databaseManifest: BackupManifest['database'] = null;
        if (run.includeDatabase) {
          const databasePath = path.join(workDirectory, databaseFile);
          await this.commands.createDatabaseDump(databasePath);
          databaseManifest = {
            file: databaseFile,
            sha256: await this.commands.sha256File(databasePath),
          };
        }

        const objectsDirectory = path.join(workDirectory, 'objects');
        const objects: BackupManifest['objects'] = [];
        if (run.includeObjects) {
          await this.commands.mirrorObjects(
            objectsDirectory,
            run.objectPrefix ?? undefined,
          );
          objects.push(
            ...(await this.collectObjectManifest(
              workDirectory,
              objectsDirectory,
            )),
          );
        }

        const manifest: BackupManifest = {
          version: 1,
          createdAt: new Date().toISOString(),
          includeDatabase: run.includeDatabase,
          includeObjects: run.includeObjects,
          database: databaseManifest,
          objects,
        };
        await writeFile(
          path.join(workDirectory, 'manifest.json'),
          `${JSON.stringify(manifest, null, 2)}\n`,
        );
        await this.commands.createArchive(workDirectory, archivePath);
        const [archiveStat, sha256, currentPolicy] = await Promise.all([
          stat(archivePath),
          this.commands.sha256File(archivePath),
          this.policy(),
        ]);
        archiveSizeBytes = BigInt(archiveStat.size);
        archiveSha256 = sha256;
        objectCount = objects.length;
        policy = currentPolicy;

        if (run.target === 'object-storage') {
          remoteTarget = await this.remoteBackups.resolveTarget(
            run.remoteStorageSnapshot ?? undefined,
          );
          remoteObjectKey = buildBackupRemoteObjectKey(
            remoteTarget.snapshot.prefix,
            archiveFileName,
          );
          try {
            await this.remoteBackups.upload(
              remoteTarget,
              remoteObjectKey,
              archivePath,
              archiveStat.size,
              sha256,
              this.remoteTransferTimeoutMs(),
            );
            remoteUploadedAt = new Date();
          } catch (error) {
            remoteUploadError = redactBackupError(error);
            throw error;
          }
        }

        const finishedAt = new Date();
        const completed = await this.prisma.backupRun.update({
          where: { id },
          data: {
            status: 'succeeded',
            finishedAt,
            durationMs: finishedAt.getTime() - startedAt.getTime(),
            archiveFileName,
            archivePath: archiveFileName,
            sizeBytes: archiveSizeBytes,
            sha256,
            objectCount,
            remoteStorageSnapshot: remoteTarget?.snapshot as
              | Prisma.InputJsonValue
              | undefined,
            remoteObjectKey: remoteObjectKey ?? null,
            remoteUploadStatus: remoteTarget ? 'succeeded' : 'skipped',
            remoteUploadedAt: remoteUploadedAt ?? null,
            remoteUploadError: null,
            errorMessage: null,
            retentionExpiresAt: new Date(
              finishedAt.getTime() + policy.retentionCount * 24 * 3_600_000,
            ),
          },
        });
        persisted = true;
        await this.writeAuditSafely({
          userId: run.requestedBy ?? undefined,
          action: 'system.backup.run.succeed',
          resource: 'backup-run',
          resourceId: id,
          after: {
            target: completed.target,
            sizeBytes: Number(archiveStat.size),
            sha256,
            objectCount,
            remoteUploadStatus: completed.remoteUploadStatus,
            remoteObjectKey: completed.remoteObjectKey,
            durationMs: completed.durationMs,
          },
        });
        try {
          await this.applyRetention(policy.retentionCount);
        } catch (error) {
          this.logger.error(
            `Backup retention cleanup failed: ${redactBackupError(error)}`,
          );
        }
      } catch (error) {
        if (remoteObjectKey && !persisted) {
          try {
            const cleanupTarget =
              remoteTarget ??
              (await this.remoteBackups.resolveTarget(
                (
                  await this.prisma.backupRun.findUnique({
                    where: { id },
                    select: { remoteStorageSnapshot: true },
                  })
                )?.remoteStorageSnapshot ?? undefined,
              ));
            await this.remoteBackups.delete(
              cleanupTarget,
              remoteObjectKey,
              this.remoteTransferTimeoutMs(),
            );
            remoteObjectKey = undefined;
          } catch (cleanupError) {
            remoteUploadError = [
              remoteUploadError,
              `Remote cleanup failed: ${redactBackupError(cleanupError)}`,
            ]
              .filter(Boolean)
              .join('; ');
          }
        }
        if (!archiveSizeBytes) {
          await unlink(archivePath).catch(() => undefined);
        }
        const finishedAt = new Date();
        const message = remoteUploadError
          ? `Remote backup upload failed: ${remoteUploadError}`
          : redactBackupError(error);
        await this.prisma.backupRun.update({
          where: { id },
          data: {
            status: 'failed',
            finishedAt,
            durationMs: finishedAt.getTime() - startedAt.getTime(),
            errorMessage: message,
            archiveFileName:
              archiveSizeBytes && archiveFileName ? archiveFileName : null,
            archivePath:
              archiveSizeBytes && archiveFileName ? archiveFileName : null,
            sizeBytes: archiveSizeBytes ?? null,
            sha256: archiveSha256 ?? null,
            objectCount: archiveSizeBytes ? objectCount : null,
            remoteStorageSnapshot: remoteTarget?.snapshot as
              | Prisma.InputJsonValue
              | undefined,
            remoteObjectKey: remoteObjectKey ?? null,
            remoteUploadStatus:
              run.target === 'object-storage' ? 'failed' : 'skipped',
            remoteUploadedAt: remoteUploadedAt ?? null,
            remoteUploadError: remoteUploadError ?? null,
            retentionExpiresAt:
              archiveSizeBytes && policy
                ? new Date(
                    finishedAt.getTime() +
                      policy.retentionCount * 24 * 3_600_000,
                  )
                : null,
          },
        });
        await this.writeAuditSafely({
          userId: run.requestedBy ?? undefined,
          action: 'system.backup.run.fail',
          resource: 'backup-run',
          resourceId: id,
          after: { errorMessage: message },
        });
      } finally {
        if (workDirectory) {
          await rm(workDirectory, { recursive: true, force: true });
        }
      }
    } finally {
      this.processing.delete(id);
    }
  }

  private async recoverAndResumeRuns(recoverAllRunning = false) {
    await this.recoverStaleRunningRuns(recoverAllRunning);
    await this.resumeQueuedRuns();
  }

  private async recoverStaleRunningRuns(recoverAllRunning = false) {
    const staleBefore = new Date(Date.now() - 2 * 60 * 60_000);
    const staleRuns = await this.prisma.backupRun.findMany({
      where: recoverAllRunning
        ? { status: 'running' }
        : {
            status: 'running',
            OR: [{ startedAt: { lt: staleBefore } }, { startedAt: null }],
          },
      select: { id: true, requestedBy: true },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });
    if (staleRuns.length === 0) return;
    await this.prisma.backupRun.updateMany({
      where: {
        id: { in: staleRuns.map((run) => run.id) },
      },
      data: {
        status: 'failed',
        finishedAt: new Date(),
        errorMessage: 'Backup process was interrupted before completion',
      },
    });
    for (const run of staleRuns) {
      await this.writeAuditSafely({
        userId: run.requestedBy ?? undefined,
        action: 'system.backup.run.interrupted',
        resource: 'backup-run',
        resourceId: run.id,
        after: {
          errorMessage: 'Backup process was interrupted before completion',
        },
      });
    }
  }

  private async resumeQueuedRuns() {
    const runs = await this.prisma.backupRun.findMany({
      where: { status: 'queued' },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
      take: 5,
    });
    for (const run of runs) {
      setImmediate(() => void this.processQueuedRun(run.id));
    }
  }

  private async scheduleTick() {
    try {
      await this.recoverStaleRunningRuns();
      await this.resumeQueuedRuns();
      const policy = await this.prisma.backupPolicy.findUnique({
        where: { singletonKey: 'global' },
      });
      if (!policy?.enabled) return;
      const now = new Date();
      if (!policy.nextRunAt) {
        await this.prisma.backupPolicy.update({
          where: { id: policy.id },
          data: {
            nextRunAt: new Date(
              now.getTime() + policy.intervalHours * 3_600_000,
            ),
          },
        });
        return;
      }
      if (policy.nextRunAt > now) return;
      const targetMode = policy.targetMode ?? 'local';
      const remoteTarget =
        targetMode === 'object-storage'
          ? await this.remoteBackups.resolveTarget()
          : undefined;
      const run = await this.prisma.$transaction(async (transaction) => {
        await this.lockBackupCreation(transaction);
        const active = await transaction.backupRun.findFirst({
          where: { status: { in: ['queued', 'running'] } },
          select: { id: true },
        });
        if (active) return null;
        const claimed = await transaction.backupPolicy.updateMany({
          where: { id: policy.id, nextRunAt: { lte: now } },
          data: {
            lastScheduledAt: now,
            nextRunAt: new Date(
              now.getTime() + policy.intervalHours * 3_600_000,
            ),
          },
        });
        if (claimed.count !== 1) return null;
        return transaction.backupRun.create({
          data: {
            trigger: 'schedule',
            status: 'queued',
            target:
              targetMode === 'object-storage'
                ? 'object-storage'
                : 'local-volume',
            remoteStorageSnapshot: remoteTarget?.snapshot as
              | Prisma.InputJsonValue
              | undefined,
            remoteUploadStatus: remoteTarget ? 'pending' : 'skipped',
            includeDatabase: policy.includeDatabase,
            includeObjects: policy.includeObjects,
            objectPrefix: policy.objectPrefix,
          },
        });
      });
      if (!run) return;
      await this.audit.write({
        action: 'system.backup.run.schedule',
        resource: 'backup-run',
        resourceId: run.id,
        after: {
          includeDatabase: run.includeDatabase,
          includeObjects: run.includeObjects,
        },
      });
      setImmediate(() => void this.processQueuedRun(run.id));
    } catch (error) {
      this.logger.warn(
        `Backup scheduler tick failed: ${redactBackupError(error)}`,
      );
    }
  }

  private async collectObjectManifest(
    root: string,
    objectsDirectory: string,
  ): Promise<BackupManifest['objects']> {
    const files = await this.walkFiles(objectsDirectory);
    const result: BackupManifest['objects'] = [];
    for (const absolutePath of files) {
      const relativePath = path
        .relative(root, absolutePath)
        .split(path.sep)
        .join('/');
      const fileStat = await stat(absolutePath);
      result.push({
        path: relativePath,
        sizeBytes: fileStat.size,
        sha256: await this.commands.sha256File(absolutePath),
      });
    }
    return result.sort((left, right) => left.path.localeCompare(right.path));
  }

  private createRunIfIdle(data: Prisma.BackupRunUncheckedCreateInput) {
    return this.prisma.$transaction(async (transaction) => {
      await this.lockBackupCreation(transaction);
      const active = await transaction.backupRun.findFirst({
        where: { status: { in: ['queued', 'running'] } },
        select: { id: true },
      });
      if (active) {
        throw new BadRequestException(
          `Backup run ${active.id} is already queued or running`,
        );
      }
      return transaction.backupRun.create({ data });
    });
  }

  private lockBackupCreation(transaction: Prisma.TransactionClient) {
    return transaction.$queryRaw`
      SELECT pg_advisory_xact_lock(
        hashtext('openmole:backup:global')
      )::text AS lock_acquired
    `;
  }

  private async walkFiles(directory: string): Promise<string[]> {
    const entries = await readdir(directory, { withFileTypes: true });
    const files: string[] = [];
    for (const entry of entries) {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        files.push(...(await this.walkFiles(entryPath)));
      } else if (entry.isFile()) {
        files.push(entryPath);
      }
    }
    return files;
  }

  private async applyRetention(retentionCount: number) {
    const expired = await this.prisma.backupRun.findMany({
      where: {
        status: { in: ['succeeded', 'failed'] },
        OR: [
          { archivePath: { not: null } },
          {
            remoteObjectKey: { not: null },
            remoteUploadStatus: 'succeeded',
          },
        ],
        AND: [
          {
            OR: [
              { archiveDeletedAt: null },
              { remoteDeletedAt: null },
            ],
          },
        ],
      },
      orderBy: [{ finishedAt: 'desc' }, { id: 'desc' }],
      skip: retentionCount,
    });
    for (const run of expired) {
      const deletedAt = new Date();
      let localDeleted = false;
      let remoteDeleted = false;
      if (
        run.remoteObjectKey &&
        run.remoteUploadStatus === 'succeeded' &&
        !run.remoteDeletedAt
      ) {
        try {
          const target = await this.remoteBackups.resolveTarget(
            run.remoteStorageSnapshot ?? undefined,
          );
          await this.remoteBackups.delete(
            target,
            run.remoteObjectKey,
            this.remoteTransferTimeoutMs(),
          );
          remoteDeleted = true;
        } catch (error) {
          await this.writeAuditSafely({
            userId: run.requestedBy ?? undefined,
            action: 'system.backup.retention.remote-delete.fail',
            resource: 'backup-run',
            resourceId: run.id,
            after: { errorMessage: redactBackupError(error) },
          });
          continue;
        }
      }
      if (run.archivePath && !run.archiveDeletedAt) {
        try {
          await unlink(this.resolveArchivePath(run.archivePath));
          localDeleted = true;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
            await this.writeAuditSafely({
              userId: run.requestedBy ?? undefined,
              action: 'system.backup.retention.local-delete.fail',
              resource: 'backup-run',
              resourceId: run.id,
              after: { errorMessage: redactBackupError(error) },
            });
          } else {
            localDeleted = true;
          }
        }
      }
      await this.prisma.backupRun.update({
        where: { id: run.id },
        data: omitUndefined({
          archivePath: localDeleted ? null : undefined,
          archiveDeletedAt:
            localDeleted && !run.archiveDeletedAt ? deletedAt : undefined,
          remoteDeletedAt:
            remoteDeleted && !run.remoteDeletedAt ? deletedAt : undefined,
        }),
      });
      await this.writeAuditSafely({
        userId: run.requestedBy ?? undefined,
        action: 'system.backup.retention.delete',
        resource: 'backup-run',
        resourceId: run.id,
        before: {
          archiveFileName: run.archiveFileName,
          remoteObjectKey: run.remoteObjectKey,
        },
        after: {
          localArchiveDeleted: localDeleted,
          remoteObjectDeleted: remoteDeleted,
        },
      });
    }
  }

  private async materializeArchive(run: {
    id: string;
    archivePath: string | null;
    archiveFileName: string | null;
    archiveDeletedAt: Date | null;
    remoteObjectKey: string | null;
    remoteUploadStatus: string;
    remoteDeletedAt: Date | null;
    remoteStorageSnapshot: Prisma.JsonValue | null;
    sha256: string | null;
    sizeBytes: bigint | null;
  }) {
    if (run.archivePath && !run.archiveDeletedAt) {
      const localPath = this.resolveArchivePath(run.archivePath);
      try {
        const local = await stat(localPath);
        return {
          path: localPath,
          sizeBytes: Number(local.size),
          cleanup: async () => undefined,
        };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          throw new BadRequestException(
            `Backup archive cannot be read: ${redactBackupError(error)}`,
          );
        }
      }
    }
    if (
      run.remoteObjectKey &&
      run.remoteUploadStatus === 'succeeded' &&
      !run.remoteDeletedAt
    ) {
      const target = await this.remoteBackups.resolveTarget(
        run.remoteStorageSnapshot ?? undefined,
      );
      const directory = await this.uniqueWorkDirectory('remote-download');
      const destination = path.join(
        directory,
        path.basename(run.archiveFileName ?? run.remoteObjectKey),
      );
      try {
        const expectedSize =
          run.sizeBytes !== null && Number.isSafeInteger(Number(run.sizeBytes))
            ? Number(run.sizeBytes)
            : null;
        const downloaded = await this.remoteBackups.download(
          target,
          run.remoteObjectKey,
          destination,
          expectedSize,
          this.remoteTransferTimeoutMs(),
        );
        const actualSha256 = await this.commands.sha256File(destination);
        if (run.sha256 && actualSha256 !== run.sha256) {
          throw new BadRequestException(
            'Downloaded remote backup checksum does not match the backup record',
          );
        }
        return {
          path: destination,
          sizeBytes: downloaded.sizeBytes,
          cleanup: async () => {
            await rm(directory, { recursive: true, force: true });
          },
        };
      } catch (error) {
        await rm(directory, { recursive: true, force: true });
        throw error;
      }
    }
    throw new NotFoundException('Backup archive not found');
  }

  private presentRun<
    T extends {
      sizeBytes: bigint | null;
      archivePath?: string | null;
      archiveDeletedAt?: Date | null;
      remoteObjectKey?: string | null;
      remoteUploadStatus?: string;
      remoteDeletedAt?: Date | null;
    },
  >(run: T) {
    const localAvailable =
      Boolean(run.archivePath) && !run.archiveDeletedAt;
    const remoteAvailable =
      run.remoteUploadStatus === 'succeeded' &&
      Boolean(run.remoteObjectKey) &&
      !run.remoteDeletedAt;
    return {
      ...run,
      sizeBytes: run.sizeBytes === null ? null : Number(run.sizeBytes),
      downloadAvailable: localAvailable || remoteAvailable,
    };
  }

  private presentPolicy(policy: object) {
    return {
      ...DEFAULT_POLICY,
      ...policy,
    };
  }

  private assertSuperAdmin(tenantContext: TenantContext) {
    if (!tenantContext?.isSuperAdmin) {
      throw new ForbiddenException(
        'Only platform super administrators can run or manage backups',
      );
    }
  }

  private normalizedObjectPrefix(prefix: string) {
    try {
      return normalizeBackupObjectPrefix(prefix) || null;
    } catch {
      throw new BadRequestException('Backup object prefix is invalid');
    }
  }

  private async writeAuditSafely(data: Record<string, unknown>) {
    try {
      await this.audit.write(data);
    } catch (error) {
      this.logger.error(
        `Backup audit write failed: ${redactBackupError(error)}`,
      );
    }
  }

  private backupDirectory() {
    return path.resolve(
      this.config.get<string>('BACKUP_DIR')?.trim() ||
        path.join(process.cwd(), 'backups'),
    );
  }

  private remoteTransferTimeoutMs() {
    const configured = Number(
      this.config.get<string>('BACKUP_REMOTE_TIMEOUT_MS') ?? '',
    );
    if (
      Number.isFinite(configured) &&
      configured >= 5_000 &&
      configured <= 86_400_000
    ) {
      return Math.trunc(configured);
    }
    return 30 * 60_000;
  }

  private async uniqueWorkDirectory(kind: string) {
    const root = this.backupDirectory();
    await mkdir(root, { recursive: true });
    const directory = path.join(
      root,
      `.${kind}-${process.pid}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2)}`,
    );
    await mkdir(directory, { recursive: true });
    return directory;
  }

  private resolveArchivePath(fileName: string) {
    const root = this.backupDirectory();
    const resolved = path.resolve(root, path.basename(fileName));
    if (!resolved.startsWith(`${root}${path.sep}`)) {
      throw new BadRequestException('Invalid backup archive path');
    }
    return resolved;
  }

  private safeChildPath(root: string, relativePath: string) {
    const resolved = path.resolve(root, relativePath);
    if (!resolved.startsWith(`${path.resolve(root)}${path.sep}`)) {
      throw new Error('Backup manifest contains an unsafe path');
    }
    return resolved;
  }
}
