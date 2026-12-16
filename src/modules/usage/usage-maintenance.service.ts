import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { omitUndefined } from '../../common/prisma-list';
import { assertTenantScopedAccess } from '../../common/tenant-scope';
import {
  AuthenticatedRequest,
  TenantContext,
} from '../../common/types/authenticated-request';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { UsageMaintenanceQueryDto } from './dto/usage.dto';
import { UsageService } from './usage.service';
import {
  UsageMaintenanceRun,
  UsageMaintenanceScope,
  UsageMaintenanceSkipped,
} from './usage.types';

type MaintenanceRunResult = UsageMaintenanceRun | UsageMaintenanceSkipped;

@Injectable()
export class UsageMaintenanceService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(UsageMaintenanceService.name);
  private readonly enabled: boolean;
  private readonly intervalMs: number;
  private readonly startupDelayMs: number;
  private readonly batchSize: number;
  private startupTimer?: NodeJS.Timeout;
  private scheduler?: NodeJS.Timeout;
  private runningSince?: Date;
  private lastRun?: UsageMaintenanceRun;
  private lastFailureAt?: Date;

  constructor(
    private readonly prisma: PrismaService,
    private readonly usage: UsageService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {
    this.enabled = this.readBoolean('USAGE_CLEANUP_ENABLED', true);
    this.intervalMs = this.readInteger(
      'USAGE_CLEANUP_INTERVAL_MS',
      60_000,
      5_000,
      86_400_000,
    );
    this.startupDelayMs = this.readInteger(
      'USAGE_CLEANUP_STARTUP_DELAY_MS',
      5_000,
      0,
      300_000,
    );
    this.batchSize = this.readInteger(
      'USAGE_CLEANUP_BATCH_SIZE',
      100,
      1,
      200,
    );
  }

  onModuleInit() {
    if (!this.enabled) return;
    this.startupTimer = setTimeout(() => {
      void this.runScheduledCleanup();
      this.scheduler = setInterval(
        () => void this.runScheduledCleanup(),
        this.intervalMs,
      );
      this.scheduler.unref?.();
    }, this.startupDelayMs);
    this.startupTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.startupTimer) clearTimeout(this.startupTimer);
    if (this.scheduler) clearInterval(this.scheduler);
  }

  async health(
    query: UsageMaintenanceQueryDto,
    tenantContext: TenantContext,
  ) {
    const scope = this.resolveScope(query, tenantContext);
    const operationWhere = this.operationScopeWhere(scope);
    const reservationWhere = this.reservationScopeWhere(scope);
    const now = new Date();
    const [operationGroups, staleOperations, reservationGroups, expiredReservations] =
      await Promise.all([
        this.prisma.usageOperation.groupBy({
          by: ['status'],
          where: operationWhere,
          _count: { _all: true },
        }),
        this.prisma.usageOperation.count({
          where: {
            ...operationWhere,
            status: 'pending',
            expiresAt: { lte: now },
          },
        }),
        this.prisma.walletReservation.groupBy({
          by: ['status'],
          where: reservationWhere,
          _count: { _all: true },
        }),
        this.prisma.walletReservation.count({
          where: {
            ...reservationWhere,
            status: 'reserved',
            expiresAt: { lte: now },
          },
        }),
      ]);

    const operationsByStatus = {
      pending: 0,
      succeeded: 0,
      failed: 0,
      expired: 0,
    };
    for (const group of operationGroups) {
      operationsByStatus[group.status] = group._count._all;
    }
    const reservationsByStatus = {
      reserved: 0,
      confirmed: 0,
      released: 0,
    };
    for (const group of reservationGroups) {
      reservationsByStatus[group.status] = group._count._all;
    }

    return {
      checkedAt: now,
      scope,
      scheduler: {
        enabled: this.enabled,
        intervalMs: this.intervalMs,
        startupDelayMs: this.startupDelayMs,
        batchSize: this.batchSize,
        running: Boolean(this.runningSince),
        runningSince: this.runningSince,
        lastRun: this.lastRun,
        lastFailureAt: this.lastFailureAt,
      },
      operations: {
        total: Object.values(operationsByStatus).reduce(
          (sum, count) => sum + count,
          0,
        ),
        byStatus: operationsByStatus,
        stalePending: staleOperations,
      },
      walletReservations: {
        total: Object.values(reservationsByStatus).reduce(
          (sum, count) => sum + count,
          0,
        ),
        byStatus: reservationsByStatus,
        expiredReserved: expiredReservations,
      },
      walletAccounting: {
        inconsistentWallets: await this.countInconsistentWallets(scope),
      },
    };
  }

  async runManual(
    query: UsageMaintenanceQueryDto & { limit?: number },
    tenantContext: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    const scope = this.resolveScope(query, tenantContext);
    const result = await this.runCleanup(
      'manual',
      scope,
      query.limit ?? this.batchSize,
    );
    const auditRecorded = await this.writeAudit(
      result,
      tenantContext,
      request,
    );
    if (result.status === 'completed') {
      result.auditRecorded = auditRecorded;
    }
    return result;
  }

  private async runScheduledCleanup() {
    try {
      const result = await this.runCleanup(
        'scheduler',
        {},
        this.batchSize,
      );
      if (
        result.status === 'completed' &&
        (result.expired > 0 ||
          result.failed > 0 ||
          result.walletReservations.released > 0 ||
          result.walletReservations.failed > 0)
      ) {
        result.auditRecorded = await this.writeAudit(
          result,
          undefined,
          undefined,
        );
      }
    } catch (error) {
      this.logger.error(
        `Scheduled usage cleanup failed: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }

  private async runCleanup(
    trigger: 'scheduler' | 'manual',
    scope: UsageMaintenanceScope,
    limit: number,
  ): Promise<MaintenanceRunResult> {
    const startedAt = new Date();
    if (this.runningSince) {
      return {
        status: 'skipped',
        reason: 'already_running',
        startedAt,
        runningSince: this.runningSince,
      };
    }

    this.runningSince = startedAt;
    try {
      const result = await this.usage.cleanupExpiredOperations(limit, scope);
      const completedAt = new Date();
      const run: UsageMaintenanceRun = {
        status: 'completed',
        trigger,
        startedAt,
        completedAt,
        durationMs: completedAt.getTime() - startedAt.getTime(),
        scope,
        ...result,
      };
      this.lastRun = run;
      return run;
    } catch (error) {
      this.lastFailureAt = new Date();
      throw error;
    } finally {
      this.runningSince = undefined;
    }
  }

  private resolveScope(
    query: UsageMaintenanceQueryDto,
    tenantContext: TenantContext,
  ): UsageMaintenanceScope {
    const appId = query.appId ?? tenantContext.appId;
    const tenantId =
      query.tenantId ??
      (query.appId && query.appId !== tenantContext.appId
        ? undefined
        : tenantContext.tenantId ?? undefined);
    if (tenantId && !appId) {
      throw new BadRequestException(
        'tenantId requires an appId maintenance scope',
      );
    }
    const scope = {
      ...(appId ? { appId } : {}),
      ...(tenantId ? { tenantId } : {}),
    };
    assertTenantScopedAccess(scope, tenantContext);
    return scope;
  }

  private operationScopeWhere(
    scope: UsageMaintenanceScope,
  ): Prisma.UsageOperationWhereInput {
    return {
      ...(scope.appId ? { appId: scope.appId } : {}),
      ...(scope.tenantId ? { tenantId: scope.tenantId } : {}),
    };
  }

  private reservationScopeWhere(
    scope: UsageMaintenanceScope,
  ): Prisma.WalletReservationWhereInput {
    return {
      ...(scope.appId ? { appId: scope.appId } : {}),
      ...(scope.tenantId ? { tenantId: scope.tenantId } : {}),
    };
  }

  private async countInconsistentWallets(scope: UsageMaintenanceScope) {
    const [row] = await this.prisma.$queryRaw<Array<{ count: bigint }>>(
      Prisma.sql`
        SELECT COUNT(*)::bigint AS "count"
        FROM "tenant_wallets"
        WHERE (
          ${scope.appId
            ? Prisma.sql`"app_id" = ${scope.appId}`
            : Prisma.sql`TRUE`}
        )
          AND (
            ${scope.tenantId
              ? Prisma.sql`"tenant_id" = ${scope.tenantId}`
              : Prisma.sql`TRUE`}
          )
          AND (
            "balance" < 0
            OR "reserved_balance" < 0
            OR "reserved_balance" > "balance"
          )
      `,
    );
    return Number(row?.count ?? 0);
  }

  private async writeAudit(
    result: MaintenanceRunResult,
    tenantContext?: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    try {
      await this.audit.write({
        appId: result.status === 'completed' ? result.scope.appId : undefined,
        tenantId:
          result.status === 'completed' ? result.scope.tenantId : undefined,
        userId: tenantContext?.userId,
        action:
          result.status === 'completed' && result.trigger === 'manual'
            ? 'USAGE_OPERATIONS_CLEANUP'
            : 'USAGE_OPERATIONS_CLEANUP_SCHEDULED',
        resource: 'billing.usage_operations',
        ip: request?.ip,
        userAgent: request?.get?.('user-agent'),
        after: omitUndefined({
          status: result.status,
          reason: result.status === 'skipped' ? result.reason : undefined,
          trigger:
            result.status === 'completed' ? result.trigger : 'manual',
          scope: result.status === 'completed' ? result.scope : undefined,
          scanned: result.status === 'completed' ? result.scanned : undefined,
          expired: result.status === 'completed' ? result.expired : undefined,
          failed: result.status === 'completed' ? result.failed : undefined,
          walletReservations:
            result.status === 'completed'
              ? result.walletReservations
              : undefined,
          durationMs:
            result.status === 'completed' ? result.durationMs : undefined,
        }) as never,
      });
      return true;
    } catch {
      this.logger.warn('Usage cleanup audit write failed');
      return false;
    }
  }

  private readBoolean(key: string, fallback: boolean) {
    const value = this.config.get<string>(key)?.trim().toLowerCase();
    if (!value) return fallback;
    if (['1', 'true', 'yes', 'on'].includes(value)) return true;
    if (['0', 'false', 'no', 'off'].includes(value)) return false;
    return fallback;
  }

  private readInteger(
    key: string,
    fallback: number,
    minimum: number,
    maximum: number,
  ) {
    const parsed = Number(this.config.get<string>(key));
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(Math.max(Math.trunc(parsed), minimum), maximum);
  }
}
