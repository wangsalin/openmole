import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma, UsageOperation } from '@prisma/client';
import { randomUUID } from 'crypto';
import {
  buildPaginatedResponse,
  buildPagination,
  omitUndefined,
} from '../../common/prisma-list';
import {
  assertTenantScopedAccess,
  tenantScopedQuery,
} from '../../common/tenant-scope';
import { TenantContext } from '../../common/types/authenticated-request';
import { PrismaService } from '../prisma/prisma.service';
import {
  CheckEntitlementDto,
  CreateUsageLedgerDto,
  ListUsageLedgerDto,
  UsageQuotaSummaryQueryDto,
} from './dto/usage.dto';
import {
  BeginUsageOperationInput,
  BeginUsageOperationResult,
  QuotaMetricSummary,
  UsageEntitlementSnapshot,
  UsageMaintenanceScope,
  UsageOperationCleanupResult,
  UsageQuotaSummary,
  UsageReservation,
} from './usage.types';
import { WalletPointsService } from './wallet-points.service';

@Injectable()
export class UsageService {
  private readonly logger = new Logger(UsageService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly walletPoints?: WalletPointsService,
  ) {}

  async ledger(query: ListUsageLedgerDto, tenantContext?: TenantContext) {
    const { skip, take } = buildPagination(query);
    const scope = tenantScopedQuery(query, tenantContext);
    const where = omitUndefined({
      appId: scope.appId,
      tenantId: scope.tenantId,
      featureKey: query.featureKey,
    });
    const [items, total] = await Promise.all([
      this.prisma.usageLedger.findMany({
        where,
        skip,
        take,
        orderBy: { occurredAt: 'desc' },
      }),
      this.prisma.usageLedger.count({ where }),
    ]);
    return buildPaginatedResponse(items, query, total);
  }

  async record(body: CreateUsageLedgerDto, tenantContext?: TenantContext) {
    if (tenantContext) {
      assertTenantScopedAccess(body, tenantContext);
    }
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const ledger = await tx.usageLedger.create({ data: body as never });
      const quotaUpdate = await tx.quotaBucket.updateMany({
        where: {
          appId: body.appId,
          tenantId: body.tenantId,
          featureKey: body.featureKey,
          metric: body.metric,
          periodStart: { lte: now },
          periodEnd: { gte: now },
        },
        data: {
          used: { increment: body.quantity },
        },
      });
      return { ledger, quotaUpdated: quotaUpdate.count };
    });
  }

  async recordReserved(
    body: CreateUsageLedgerDto,
    reservation: UsageReservation,
    tenantContext?: TenantContext,
  ) {
    if (tenantContext) {
      assertTenantScopedAccess(body, tenantContext);
    }
    if (
      body.appId !== reservation.appId ||
      body.tenantId !== reservation.tenantId ||
      body.featureKey !== reservation.featureKey ||
      body.metric !== reservation.metric ||
      body.quantity !== reservation.quantity
    ) {
      throw new ForbiddenException('Usage does not match its quota reservation');
    }
    if (
      reservation.walletReservation &&
      (reservation.walletReservation.appId !== body.appId ||
        reservation.walletReservation.tenantId !== body.tenantId)
    ) {
      throw new ForbiddenException(
        'Wallet reservation does not match the usage scope',
      );
    }
    if (reservation.walletReservation) {
      if (!this.walletPoints) {
        throw new ServiceUnavailableException(
          'Wallet point service is unavailable',
        );
      }
      return this.prisma.$transaction(async (tx) => {
        const ledger = await tx.usageLedger.create({ data: body as never });
        await this.walletPoints!.confirmReservationInTransaction(
          tx,
          reservation.walletReservation!.reservationId,
        );
        return { ledger, quotaUpdated: 0 };
      });
    }
    const ledger = await this.prisma.usageLedger.create({ data: body as never });
    return { ledger, quotaUpdated: 0 };
  }

  async releaseReservation(reservation: UsageReservation) {
    return this.prisma.$transaction(async (tx) => {
      let walletReleased = false;
      if (reservation.walletReservation) {
        if (!this.walletPoints) {
          throw new ServiceUnavailableException(
            'Wallet point service is unavailable',
          );
        }
        await this.walletPoints.releaseReservationInTransaction(
          tx,
          reservation.walletReservation.reservationId,
        );
        walletReleased = true;
      }
      const quotaResult = reservation.quotaId
        ? await this.releaseQuotaInTransaction(
            tx,
            reservation.quotaId,
            reservation.quantity,
          )
        : { count: 0 };
      return {
        quotaUpdated: quotaResult.count,
        walletReleased,
      };
    });
  }

  async quotas(query: ListUsageLedgerDto, tenantContext?: TenantContext) {
    const { skip, take } = buildPagination(query);
    const scope = tenantScopedQuery(query, tenantContext);
    const where = omitUndefined({
      appId: scope.appId,
      tenantId: scope.tenantId,
      featureKey: query.featureKey,
    });
    const [items, total] = await Promise.all([
      this.prisma.quotaBucket.findMany({
        where,
        skip,
        take,
        orderBy: { periodStart: 'desc' },
      }),
      this.prisma.quotaBucket.count({ where }),
    ]);
    return buildPaginatedResponse(items, query, total);
  }

  /**
   * Aggregates metered quota bucket utilization within the caller's tenant/app scope.
   */
  async quotaSummary(
    query: UsageQuotaSummaryQueryDto,
    tenantContext?: TenantContext,
  ): Promise<UsageQuotaSummary> {
    const scope = tenantScopedQuery(query, tenantContext);
    const buckets = await this.prisma.quotaBucket.findMany({
      where: omitUndefined({
        appId: scope.appId,
        tenantId: scope.tenantId,
        featureKey: query.featureKey,
      }),
      select: {
        metric: true,
        limit: true,
        used: true,
        periodStart: true,
        periodEnd: true,
      },
    });

    const now = new Date();
    let totalLimit = 0;
    let totalUsed = 0;
    let activeBucketCount = 0;
    const metricBuckets = new Map<
      string,
      { buckets: number; totalLimit: number; totalUsed: number }
    >();

    for (const bucket of buckets) {
      const limit = Number(bucket.limit ?? 0);
      const used = Number(bucket.used ?? 0);
      totalLimit += limit;
      totalUsed += used;

      const start = bucket.periodStart ? new Date(bucket.periodStart) : null;
      const end = bucket.periodEnd ? new Date(bucket.periodEnd) : null;
      if (start && end && start <= now && end >= now) {
        activeBucketCount += 1;
      }

      const metric = bucket.metric || 'count';
      const current = metricBuckets.get(metric) ?? {
        buckets: 0,
        totalLimit: 0,
        totalUsed: 0,
      };
      current.buckets += 1;
      current.totalLimit += limit;
      current.totalUsed += used;
      metricBuckets.set(metric, current);
    }

    const byMetric: QuotaMetricSummary[] = [...metricBuckets.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([metric, entry]) => ({
        metric,
        buckets: entry.buckets,
        totalLimit: entry.totalLimit,
        totalUsed: entry.totalUsed,
        remaining: Math.max(entry.totalLimit - entry.totalUsed, 0),
        utilizationPercent:
          entry.totalLimit > 0
            ? Math.round((entry.totalUsed / entry.totalLimit) * 10000) / 100
            : 0,
      }));

    return {
      unit: 'quota_units',
      bucketCount: buckets.length,
      activeBucketCount,
      totalLimit,
      totalUsed,
      remaining: Math.max(totalLimit - totalUsed, 0),
      utilizationPercent:
        totalLimit > 0
          ? Math.round((totalUsed / totalLimit) * 10000) / 100
          : 0,
      byMetric,
    };
  }

  async checkEntitlement(
    body: CheckEntitlementDto,
    tenantContext?: TenantContext,
  ): Promise<UsageEntitlementSnapshot> {
    const now = new Date();
    const quantity = body.quantity ?? 1;
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: body.tenantId },
    });
    if (!tenant) throw new NotFoundException('Tenant not found');
    if (tenantContext && !tenantContext.isSuperAdmin) {
      if (
        !tenantContext?.appId ||
        tenant.appId !== tenantContext.appId ||
        (!tenantContext.isAppScope && body.tenantId !== tenantContext.tenantId) ||
        (tenantContext.tenantId && body.tenantId !== tenantContext.tenantId) ||
        (tenantContext.isPlatform && body.tenantId !== tenantContext.tenantId)
      ) {
        throw new ForbiddenException('Tenant is outside current context');
      }
    }

    const subscription = await this.prisma.subscription.findFirst({
      where: {
        appId: tenant.appId,
        tenantId: tenant.id,
        status: { in: ['active', 'trialing'] },
        startAt: { lte: now },
        endAt: { gte: now },
      },
      orderBy: { endAt: 'desc' },
    });
    if (!subscription) {
      return {
        allowed: false,
        reason: 'no_active_subscription',
        appId: tenant.appId,
      };
    }

    const feature = await this.prisma.feature.findUnique({
      where: { featureKey: body.featureKey },
    });
    if (!feature || feature.status !== 'active') {
      return {
        allowed: false,
        reason: 'feature_not_found',
        appId: tenant.appId,
      };
    }

    const planFeature = await this.prisma.planFeature.findUnique({
      where: {
        planId_featureId: {
          planId: subscription.planId,
          featureId: feature.id,
        },
      },
    });
    if (!planFeature?.enabled) {
      return {
        allowed: false,
        reason: 'feature_not_enabled',
        appId: tenant.appId,
      };
    }
    if (!feature.isMetered || planFeature.quotaLimit === null) {
      return {
        allowed: true,
        reason: 'feature_enabled',
        appId: tenant.appId,
        subscriptionId: subscription.id,
        planId: subscription.planId,
        unitPricePoints: Number(planFeature.unitPricePoints ?? 0),
      };
    }

    const metric = body.metric ?? planFeature.quotaType ?? 'count';
    const quota = await this.prisma.quotaBucket.findFirst({
      where: {
        appId: tenant.appId,
        tenantId: tenant.id,
        featureKey: feature.featureKey,
        metric,
        periodStart: { lte: now },
        periodEnd: { gte: now },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!quota) {
      return {
        allowed: false,
        reason: 'quota_bucket_not_found',
        subscriptionId: subscription.id,
        planId: subscription.planId,
        appId: tenant.appId,
        featureKey: feature.featureKey,
        metric,
      };
    }

    const remaining = Math.max(quota.limit - quota.used, 0);
    const allowed = quantity <= remaining;
    return {
      allowed,
      reason: allowed ? 'within_quota' : 'quota_exceeded',
      requested: quantity,
      remaining,
      appId: tenant.appId,
      subscriptionId: subscription.id,
      planId: subscription.planId,
      quota,
      unitPricePoints: Number(planFeature.unitPricePoints ?? 0),
    };
  }

  async reserveEntitlement(
    body: CheckEntitlementDto,
    tenantContext?: TenantContext,
    idempotencyKey = `usage:${randomUUID()}`,
  ) {
    const entitlement = await this.checkEntitlement(body, tenantContext);
    if (!entitlement.allowed) return entitlement;
    return this.prisma.$transaction(async (tx) => {
      const result = await this.reserveEntitlementInTransaction(
        tx,
        entitlement,
        body,
        tenantContext,
        {
          idempotencyKey,
          expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        },
      );
      return result.reservation
        ? {
            ...result.entitlement,
            reservation: result.reservation,
          }
        : result.entitlement;
    });
  }

  async beginOperation(
    input: BeginUsageOperationInput,
    tenantContext?: TenantContext,
  ): Promise<BeginUsageOperationResult> {
    this.assertOperationInput(input);
    const existing = await this.prisma.usageOperation.findUnique({
      where: {
        appId_tenantId_idempotencyKey: {
          appId: input.appId,
          tenantId: input.tenantId,
          idempotencyKey: input.idempotencyKey,
        },
      },
    });
    if (existing) {
      return this.resolveExistingOperation(existing, input);
    }

    const entitlement = await this.checkEntitlement(
      {
        tenantId: input.tenantId,
        featureKey: input.featureKey,
        metric: input.metric,
        quantity: input.quantity,
      },
      tenantContext,
    );
    if (entitlement.appId && entitlement.appId !== input.appId) {
      throw new ForbiddenException(
        'Tenant is outside the operation app scope',
      );
    }
    const ttlSeconds = Math.min(
      Math.max(input.ttlSeconds ?? 600, 60),
      60 * 60,
    );
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);

    if (!entitlement.allowed) {
      return this.createFailedOperation(input, entitlement, expiresAt);
    }
    const pointCost =
      Number(
        (entitlement as { unitPricePoints?: number }).unitPricePoints ?? 0,
      ) * input.quantity;
    if (pointCost > 0 && !this.walletPoints) {
      return this.createFailedOperation(
        input,
        {
          ...entitlement,
          allowed: false,
          reason: 'wallet_points_unavailable',
        },
        expiresAt,
      );
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const operation = await tx.usageOperation.create({
          data: {
            appId: input.appId,
            tenantId: input.tenantId,
            idempotencyKey: input.idempotencyKey,
            requestHash: input.requestHash,
            featureKey: input.featureKey,
            metric: input.metric,
            quantity: input.quantity,
            status: 'pending',
            expiresAt,
          },
        });
        const reserved = await this.reserveEntitlementInTransaction(
          tx,
          entitlement,
          {
            tenantId: input.tenantId,
            featureKey: input.featureKey,
            metric: input.metric,
            quantity: input.quantity,
          },
          tenantContext,
          {
            operationId: operation.id,
            idempotencyKey: `usage-operation:${operation.id}`,
            expiresAt,
          },
        );
        if (!reserved.reservation) {
          await tx.usageOperation.update({
            where: { id: operation.id },
            data: {
              status: 'failed',
              errorCode: reserved.entitlement.reason,
              completedAt: new Date(),
              response: {
                allowed: false,
                reason: reserved.entitlement.reason,
              },
            },
          });
        } else {
          await tx.usageOperation.update({
            where: { id: operation.id },
            data: {
              quotaBucketId: reserved.reservation.quotaId,
              walletReservationId:
                reserved.reservation.walletReservation?.reservationId,
            },
          });
        }
        return {
          replay: false,
          operation: {
            operationId: operation.id,
            requestHash: input.requestHash,
            entitlement: reserved.entitlement,
            ...(reserved.reservation
              ? { reservation: reserved.reservation }
              : {}),
          },
        } satisfies BeginUsageOperationResult;
      });
    } catch (error) {
      if (!this.isUniqueConstraintError(error)) throw error;
      const raced = await this.prisma.usageOperation.findUnique({
        where: {
          appId_tenantId_idempotencyKey: {
            appId: input.appId,
            tenantId: input.tenantId,
            idempotencyKey: input.idempotencyKey,
          },
        },
      });
      if (!raced) throw error;
      return this.resolveExistingOperation(raced, input);
    }
  }

  async completeOperationInTransaction(
    tx: Prisma.TransactionClient,
    operationId: string,
    body: CreateUsageLedgerDto,
    options: {
      aiCallLogId?: string;
      httpStatus?: number;
      response?: unknown | ((ledger: { id: string }) => unknown);
    } = {},
  ) {
    const operation = await tx.usageOperation.findUnique({
      where: { id: operationId },
    });
    if (!operation) {
      throw new NotFoundException('Usage operation not found');
    }
    this.assertOperationUsage(operation, body);
    if (operation.status === 'succeeded') {
      const ledger = operation.usageLedgerId
        ? await tx.usageLedger.findUnique({
            where: { id: operation.usageLedgerId },
          })
        : null;
      if (!ledger) {
        throw new ServiceUnavailableException(
          'Usage operation ledger is missing',
        );
      }
      return {
        ledger,
        operation,
        idempotent: true,
      };
    }
    if (operation.status !== 'pending') {
      throw new ConflictException({
        code: 'USAGE_OPERATION_NOT_PENDING',
        message: `Usage operation is already ${operation.status}`,
      });
    }
    if (operation.expiresAt.getTime() <= Date.now()) {
      throw new ConflictException({
        code: 'USAGE_OPERATION_EXPIRED',
        message: 'The usage operation expired before completion',
      });
    }
    const claimed = await tx.usageOperation.updateMany({
      where: { id: operation.id, status: 'pending' },
      data: {
        status: 'succeeded',
        aiCallLogId: options.aiCallLogId,
        httpStatus: options.httpStatus,
        completedAt: new Date(),
      },
    });
    if (claimed.count !== 1) {
      const current = await tx.usageOperation.findUnique({
        where: { id: operation.id },
      });
      if (current?.status === 'succeeded' && current.usageLedgerId) {
        const ledger = await tx.usageLedger.findUnique({
          where: { id: current.usageLedgerId },
        });
        return { ledger, operation: current, idempotent: true };
      }
      throw new ConflictException({
        code: 'USAGE_OPERATION_STATE_CHANGED',
        message: 'Usage operation state changed concurrently',
      });
    }
    const ledger = await tx.usageLedger.create({ data: body as never });
    if (operation.walletReservationId) {
      if (!this.walletPoints) {
        throw new ServiceUnavailableException(
          'Wallet point service is unavailable',
        );
      }
      await this.walletPoints.confirmReservationInTransaction(
        tx,
        operation.walletReservationId,
      );
    }
    const response =
      typeof options.response === 'function'
        ? options.response(ledger)
        : options.response;
    const updated = await tx.usageOperation.update({
      where: { id: operation.id },
      data: {
        usageLedgerId: ledger.id,
        response:
          response === undefined
            ? undefined
            : (response as Prisma.InputJsonValue),
      },
    });
    return {
      ledger,
      operation: updated,
      idempotent: false,
    };
  }

  async failOperationInTransaction(
    tx: Prisma.TransactionClient,
    operationId: string,
    errorCode: string,
    options: {
      response?: unknown;
      status?: 'failed' | 'expired';
      httpStatus?: number;
    } = {},
  ) {
    const operation = await tx.usageOperation.findUnique({
      where: { id: operationId },
    });
    if (!operation) {
      throw new NotFoundException('Usage operation not found');
    }
    if (
      operation.status === 'failed' ||
      operation.status === 'expired'
    ) {
      return { operation, idempotent: true };
    }
    if (operation.status === 'succeeded') {
      throw new ConflictException({
        code: 'USAGE_OPERATION_ALREADY_SUCCEEDED',
        message: 'Usage operation already succeeded',
      });
    }
    const targetStatus = options.status ?? 'failed';
    const claimed = await tx.usageOperation.updateMany({
      where: { id: operation.id, status: 'pending' },
      data: {
        status: targetStatus,
        errorCode,
        httpStatus: options.httpStatus,
        completedAt: new Date(),
      },
    });
    if (claimed.count !== 1) {
      const current = await tx.usageOperation.findUnique({
        where: { id: operation.id },
      });
      if (
        current?.status === 'failed' ||
        current?.status === 'expired'
      ) {
        return { operation: current, idempotent: true };
      }
      throw new ConflictException({
        code: 'USAGE_OPERATION_STATE_CHANGED',
        message: 'Usage operation state changed concurrently',
      });
    }
    if (operation.quotaBucketId) {
      await this.releaseQuotaInTransaction(
        tx,
        operation.quotaBucketId,
        operation.quantity,
      );
    }
    if (operation.walletReservationId) {
      if (!this.walletPoints) {
        throw new ServiceUnavailableException(
          'Wallet point service is unavailable',
        );
      }
      await this.walletPoints.releaseReservationInTransaction(
        tx,
        operation.walletReservationId,
      );
    }
    const updated = await tx.usageOperation.update({
      where: { id: operation.id },
      data: {
        errorCode,
        response:
          options.response === undefined
            ? undefined
            : (options.response as Prisma.InputJsonValue),
      },
    });
    return { operation: updated, idempotent: false };
  }

  async failOperation(
    operationId: string,
    errorCode: string,
    response?: unknown,
  ) {
    return this.prisma.$transaction((tx) =>
      this.failOperationInTransaction(tx, operationId, errorCode, {
        response,
      }),
    );
  }

  async cleanupExpiredOperations(
    limit = 50,
    scope: UsageMaintenanceScope = {},
  ): Promise<UsageOperationCleanupResult> {
    const now = new Date();
    const operations = await this.prisma.usageOperation.findMany({
      where: {
        status: 'pending',
        expiresAt: { lte: now },
        ...omitUndefined({
          appId: scope.appId,
          tenantId: scope.tenantId,
        }),
      },
      select: { id: true },
      orderBy: { expiresAt: 'asc' },
      take: Math.min(Math.max(limit, 1), 200),
    });
    let expired = 0;
    let failed = 0;
    for (const operation of operations) {
      try {
        const result = await this.prisma.$transaction((tx) =>
          this.failOperationInTransaction(
            tx,
            operation.id,
            'USAGE_OPERATION_EXPIRED',
            { status: 'expired' },
          ),
        );
        if (!result.idempotent) {
          expired += 1;
        }
      } catch (error) {
        if (error instanceof ConflictException) continue;
        failed += 1;
        this.logger.warn(
          `Expired usage operation ${operation.id} could not be cleaned up`,
        );
      }
    }
    const walletReservations = this.walletPoints
      ? await this.walletPoints.cleanupExpiredReservations(limit, scope)
      : { scanned: 0, released: 0, failed: 0 };
    return {
      scanned: operations.length,
      expired,
      failed,
      walletReservations,
    };
  }

  private async reserveEntitlementInTransaction(
    tx: Prisma.TransactionClient,
    entitlement: UsageEntitlementSnapshot,
    body: CheckEntitlementDto,
    tenantContext: TenantContext | undefined,
    options: {
      operationId?: string;
      idempotencyKey: string;
      expiresAt: Date;
    },
  ): Promise<{
    entitlement: UsageEntitlementSnapshot;
    reservation?: UsageReservation;
  }> {
    const quantity = body.quantity ?? 1;
    const quota = 'quota' in entitlement ? entitlement.quota : undefined;
    let quotaReserved = false;
    if (quota) {
      const updated = await tx.quotaBucket.updateMany({
        where: {
          id: quota.id,
          used: { lte: quota.limit - quantity },
        },
        data: {
          used: { increment: quantity },
        },
      });
      if (updated.count !== 1) {
        return {
          entitlement: {
            ...entitlement,
            allowed: false,
            reason: 'quota_exceeded',
            requested: quantity,
            remaining: 0,
          },
        };
      }
      quotaReserved = true;
    }
    const appId =
      'appId' in entitlement && entitlement.appId
        ? entitlement.appId
        : tenantContext?.appId;
    if (!appId) {
      if (quotaReserved && quota) {
        await this.releaseQuotaInTransaction(tx, quota.id, quantity);
      }
      throw new ForbiddenException('Entitlement app scope is incomplete');
    }
    const pointCost =
      Number(
        (entitlement as { unitPricePoints?: number }).unitPricePoints ?? 0,
      ) * quantity;
    let walletReservation:
      | UsageReservation['walletReservation']
      | undefined;
    if (pointCost > 0) {
      if (!this.walletPoints) {
        throw new ServiceUnavailableException(
          'Wallet point service is unavailable',
        );
      }
      const result = await this.walletPoints.reservePointsInTransaction(tx, {
        appId,
        tenantId: body.tenantId,
        points: pointCost,
        idempotencyKey: options.idempotencyKey,
        referenceType: options.operationId
          ? 'usage_operation'
          : 'usage_reservation',
        referenceId: options.operationId ?? quota?.id,
        createdBy: tenantContext?.userId,
        expiresAt: options.expiresAt,
      });
      if (!result.reserved) {
        if (quotaReserved && quota) {
          await this.releaseQuotaInTransaction(tx, quota.id, quantity);
        }
        return {
          entitlement: {
            ...entitlement,
            allowed: false,
            reason: result.reason,
            requested: quantity,
            remaining: result.availableBalance,
          },
        };
      }
      walletReservation = result.reservation;
    }
    if (!quota && !walletReservation) {
      return { entitlement };
    }
    return {
      entitlement,
      reservation: {
        operationId: options.operationId,
        quotaId: quota?.id,
        appId,
        tenantId: body.tenantId,
        featureKey: quota?.featureKey ?? body.featureKey,
        metric: quota?.metric ?? body.metric ?? 'count',
        quantity,
        walletReservation,
      },
    };
  }

  private async resolveExistingOperation(
    operation: UsageOperation,
    input: BeginUsageOperationInput,
  ): Promise<BeginUsageOperationResult> {
    if (operation.requestHash !== input.requestHash) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_KEY_REUSED',
        message:
          'Idempotency-Key was already used with a different request payload',
      });
    }
    if (
      operation.status === 'succeeded' ||
      operation.status === 'failed'
    ) {
      return {
        replay: true,
        operationId: operation.id,
        status: operation.status,
        errorCode: operation.errorCode,
        httpStatus: operation.httpStatus,
        response:
          operation.response ??
          (operation.status === 'failed'
            ? {
                status: 'failed',
                errorCode: operation.errorCode,
              }
            : null),
      };
    }
    if (
      operation.status === 'pending' &&
      operation.expiresAt.getTime() <= Date.now()
    ) {
      try {
        await this.prisma.$transaction((tx) =>
          this.failOperationInTransaction(
            tx,
            operation.id,
            'USAGE_OPERATION_EXPIRED',
            { status: 'expired' },
          ),
        );
      } catch (error) {
        if (!(error instanceof ConflictException)) throw error;
      }
      throw new ConflictException({
        code: 'USAGE_OPERATION_EXPIRED',
        message: 'The previous operation expired; use a new Idempotency-Key',
      });
    }
    if (operation.status === 'pending') {
      throw new ConflictException({
        code: 'USAGE_OPERATION_IN_PROGRESS',
        message: 'An operation with this Idempotency-Key is still in progress',
      });
    }
    throw new ConflictException({
      code:
        operation.status === 'expired'
          ? 'USAGE_OPERATION_EXPIRED'
          : 'USAGE_OPERATION_FAILED',
      message: `The previous operation finished with status ${operation.status}`,
      errorCode: operation.errorCode,
    });
  }

  private async createFailedOperation(
    input: BeginUsageOperationInput,
    entitlement: UsageEntitlementSnapshot,
    expiresAt: Date,
  ): Promise<BeginUsageOperationResult> {
    try {
      const operation = await this.prisma.usageOperation.create({
        data: {
          appId: input.appId,
          tenantId: input.tenantId,
          idempotencyKey: input.idempotencyKey,
          requestHash: input.requestHash,
          featureKey: input.featureKey,
          metric: input.metric,
          quantity: input.quantity,
          status: 'failed',
          errorCode: entitlement.reason,
          httpStatus: 403,
          response: {
            allowed: false,
            reason: entitlement.reason,
          },
          expiresAt,
          completedAt: new Date(),
        },
      });
      return {
        replay: false,
        operation: {
          operationId: operation.id,
          requestHash: input.requestHash,
          entitlement,
        },
      };
    } catch (error) {
      if (!this.isUniqueConstraintError(error)) throw error;
      const raced = await this.prisma.usageOperation.findUnique({
        where: {
          appId_tenantId_idempotencyKey: {
            appId: input.appId,
            tenantId: input.tenantId,
            idempotencyKey: input.idempotencyKey,
          },
        },
      });
      if (!raced) throw error;
      return this.resolveExistingOperation(raced, input);
    }
  }

  private assertOperationInput(input: BeginUsageOperationInput) {
    if (
      !input.idempotencyKey.trim() ||
      input.idempotencyKey.trim().length < 8 ||
      input.idempotencyKey.trim().length > 128
    ) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_KEY_INVALID',
        message: 'Idempotency-Key must contain 8 to 128 characters',
      });
    }
    if (!input.requestHash.trim()) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_REQUEST_HASH_REQUIRED',
        message: 'A request hash is required for idempotent operations',
      });
    }
    if (!Number.isSafeInteger(input.quantity) || input.quantity < 1) {
      throw new ConflictException({
        code: 'USAGE_QUANTITY_INVALID',
        message: 'Usage quantity must be a positive integer',
      });
    }
  }

  private assertOperationUsage(
    operation: {
      appId: string;
      tenantId: string;
      featureKey: string;
      metric: string;
      quantity: number;
    },
    body: CreateUsageLedgerDto,
  ) {
    if (
      operation.appId !== body.appId ||
      operation.tenantId !== body.tenantId ||
      operation.featureKey !== body.featureKey ||
      operation.metric !== body.metric ||
      operation.quantity !== body.quantity
    ) {
      throw new ForbiddenException(
        'Usage does not match its idempotent operation',
      );
    }
  }

  private isUniqueConstraintError(error: unknown) {
    return Boolean(
      error &&
        typeof error === 'object' &&
        'code' in error &&
        (error as { code?: string }).code === 'P2002',
    );
  }

  private async releaseQuota(quotaId: string, quantity: number) {
    return this.releaseQuotaInTransaction(this.prisma, quotaId, quantity);
  }

  private async releaseQuotaInTransaction(
    tx: Pick<Prisma.TransactionClient, 'quotaBucket'> | PrismaService,
    quotaId: string,
    quantity: number,
  ) {
    const released = await tx.quotaBucket.updateMany({
      where: {
        id: quotaId,
        used: { gte: quantity },
      },
      data: {
        used: { decrement: quantity },
      },
    });
    if (released.count !== 1) {
      throw new ConflictException(
        'Quota reservation could not be released safely',
      );
    }
    return released;
  }
}
