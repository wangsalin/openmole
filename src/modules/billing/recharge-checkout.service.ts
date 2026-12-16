import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { TenantContext } from '../../common/types/authenticated-request';
import { PrismaService } from '../prisma/prisma.service';
import { WalletPointsService } from '../usage/wallet-points.service';
import {
  CancelRechargeOrderDto,
  CreateRechargeOrderDto,
  StartRechargeCheckoutDto,
} from './dto/recharge-checkout.dto';

const MOCK_PROVIDER = 'mock';
const CHECKOUT_TTL_MS = 30 * 60 * 1000;

export interface RechargeProductSnapshot {
  version: 1;
  packageId: string;
  name: string;
  amount: string;
  currency: string;
  basePoints: number;
  giftRate: number;
  giftPoints: number;
  totalPoints: number;
  capturedAt: string;
}

interface RechargeOrderRecord {
  id: string;
  appId: string;
  tenantId: string;
  kind: string;
  orderNo: string;
  amount: Prisma.Decimal;
  currency: string;
  status: string;
  paidAt: Date | null;
  paymentExpiresAt: Date | null;
  cancelledAt: Date | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  productSnapshot: Prisma.JsonValue | null;
}

@Injectable()
export class RechargeCheckoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly walletPoints: WalletPointsService,
  ) {}

  async packages(tenantContext?: TenantContext) {
    const scope = this.requireTenantScope(tenantContext);
    await this.ensureTenant(scope.appId, scope.tenantId);
    const items = await this.prisma.rechargePackage.findMany({
      where: {
        appId: scope.appId,
        enabled: true,
        status: 'active',
      },
      orderBy: [
        { sortOrder: 'asc' },
        { amount: 'asc' },
        { createdAt: 'desc' },
      ],
    });
    return {
      items: items.map((item) => this.presentPackage(item)),
      total: items.length,
    };
  }

  async createOrder(
    body: CreateRechargeOrderDto,
    tenantContext?: TenantContext,
  ) {
    const scope = this.requireTenantScope(tenantContext);
    const [tenant, rechargePackage] = await Promise.all([
      this.ensureTenant(scope.appId, scope.tenantId),
      this.prisma.rechargePackage.findFirst({
        where: {
          id: body.rechargePackageId,
          appId: scope.appId,
          enabled: true,
          status: 'active',
        },
      }),
    ]);
    if (!rechargePackage) {
      throw new NotFoundException('Active recharge package not found');
    }

    const snapshot = this.snapshotPackage(rechargePackage);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const order = await tx.order.create({
          data: {
            appId: tenant.appId,
            tenantId: tenant.id,
            kind: 'recharge',
            rechargePackageId: rechargePackage.id,
            productSnapshot: snapshot as never,
            orderNo: this.generateOrderNo(),
            amount: rechargePackage.amount,
            currency: snapshot.currency,
            status: 'pending',
            createdBy: tenantContext?.userId,
          },
        });
        await tx.auditLog.create({
          data: {
            appId: order.appId,
            tenantId: order.tenantId,
            userId: tenantContext?.userId,
            action: 'billing.recharge.order.create',
            resource: 'recharge-order',
            resourceId: order.id,
            after: {
              orderNo: order.orderNo,
              rechargePackageId: rechargePackage.id,
              amount: snapshot.amount,
              currency: snapshot.currency,
              totalPoints: snapshot.totalPoints,
            } as never,
          },
        });
        return this.presentOrder(order);
      });
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException('Could not allocate a recharge order number');
      }
      throw error;
    }
  }

  async order(id: string, tenantContext?: TenantContext) {
    const scope = this.requireTenantScope(tenantContext);
    const order = await this.prisma.order.findFirst({
      where: {
        id,
        appId: scope.appId,
        tenantId: scope.tenantId,
        kind: 'recharge',
      },
    });
    if (!order) throw new NotFoundException('Recharge order not found');
    const [transactions, refundClaim] = await Promise.all([
      this.prisma.paymentTransaction.findMany({
        where: {
          orderId: order.id,
          appId: order.appId,
          tenantId: order.tenantId,
        },
        select: {
          id: true,
          provider: true,
          providerTradeNo: true,
          amount: true,
          status: true,
          createdAt: true,
          updatedAt: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.rechargeRefundClaim.findUnique({
        where: { orderId: order.id },
      }),
    ]);
    return {
      ...this.presentOrder(order),
      transactions: transactions.map((transaction) => ({
        ...transaction,
        amount: Number(transaction.amount),
      })),
      refundClaim,
    };
  }

  async checkout(
    id: string,
    body: StartRechargeCheckoutDto,
    tenantContext?: TenantContext,
  ) {
    const scope = this.requireTenantScope(tenantContext);
    const provider = body.provider ?? MOCK_PROVIDER;
    if (provider !== MOCK_PROVIDER) {
      throw new BadRequestException(
        'Only the mock payment provider is available for recharge checkout',
      );
    }
    const result = await this.prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "orders"
        WHERE "id" = ${id}
          AND "app_id" = ${scope.appId}
          AND "tenant_id" = ${scope.tenantId}
          AND "kind" = 'recharge'
        FOR UPDATE
      `;
      if (!locked) throw new NotFoundException('Recharge order not found');
      const order = await tx.order.findUnique({ where: { id: locked.id } });
      if (!order || order.kind !== 'recharge') {
        throw new NotFoundException('Recharge order not found');
      }
      this.assertTenantAccess(order, tenantContext);
      if (order.status !== 'pending') {
        throw new BadRequestException(
          'Only pending recharge orders can start checkout',
        );
      }

      const existing = await tx.paymentTransaction.findFirst({
        where: {
          orderId: order.id,
          appId: order.appId,
          tenantId: order.tenantId,
          provider,
          status: 'pending',
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      if (existing) {
        const expiresAt = order.paymentExpiresAt;
        if (!expiresAt || expiresAt.getTime() > Date.now()) {
          return {
            idempotent: true,
            order,
            transaction: existing,
          };
        }
        const expired = await tx.paymentTransaction.update({
          where: { id: existing.id },
          data: { status: 'expired' },
        });
        await tx.auditLog.create({
          data: {
            appId: order.appId,
            tenantId: order.tenantId,
            userId: tenantContext?.userId,
            action: 'billing.recharge.checkout.expire',
            resource: 'recharge-order',
            resourceId: order.id,
            after: {
              provider,
              transactionId: expired.id,
              paymentExpiresAt: expiresAt,
            } as never,
          },
        });
      }

      const paymentExpiresAt = new Date(Date.now() + CHECKOUT_TTL_MS);
      const transaction = await tx.paymentTransaction.create({
        data: {
          appId: order.appId,
          tenantId: order.tenantId,
          orderId: order.id,
          provider,
          providerTradeNo: `MOCK-${order.orderNo}`,
          amount: order.amount,
          status: 'pending',
          rawPayload: {
            operation: 'mock_checkout',
            paymentExpiresAt: paymentExpiresAt.toISOString(),
          } as never,
        },
      });
      const updatedOrder = await tx.order.update({
        where: { id: order.id },
        data: { paymentExpiresAt },
      });
      await tx.auditLog.create({
        data: {
          appId: order.appId,
          tenantId: order.tenantId,
          userId: tenantContext?.userId,
          action: 'billing.recharge.checkout.start',
          resource: 'recharge-order',
          resourceId: order.id,
          after: {
            provider,
            transactionId: transaction.id,
            paymentExpiresAt,
          } as never,
        },
      });
      return {
        idempotent: false,
        order: updatedOrder,
        transaction,
      };
    });

    const snapshot = this.parseSnapshot(result.order.productSnapshot);
    return {
      ...result,
      order: this.presentOrder(result.order),
      transaction: this.presentTransaction(result.transaction),
      checkout: {
        provider,
        mode: 'mock',
        orderNo: result.order.orderNo,
        amount: Number(result.order.amount),
        currency: result.order.currency,
        totalPoints: snapshot.totalPoints,
        paymentExpiresAt: (
          result.order.paymentExpiresAt ??
          new Date(result.transaction.createdAt.getTime() + CHECKOUT_TTL_MS)
        ).toISOString(),
        webhookPath: `/payment/webhook/${provider}`,
        signatureHeader: 'x-payment-signature',
      },
    };
  }

  async cancel(
    id: string,
    body: CancelRechargeOrderDto,
    tenantContext?: TenantContext,
  ) {
    const scope = this.requireTenantScope(tenantContext);
    return this.prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "orders"
        WHERE "id" = ${id}
          AND "app_id" = ${scope.appId}
          AND "tenant_id" = ${scope.tenantId}
          AND "kind" = 'recharge'
        FOR UPDATE
      `;
      if (!locked) throw new NotFoundException('Recharge order not found');
      const order = await tx.order.findUnique({ where: { id: locked.id } });
      if (!order || order.kind !== 'recharge') {
        throw new NotFoundException('Recharge order not found');
      }
      this.assertTenantAccess(order, tenantContext);
      if (order.status === 'cancelled') {
        return {
          idempotent: true,
          order: this.presentOrder(order),
          cancelledPendingPayments: 0,
        };
      }
      if (order.status !== 'pending') {
        throw new BadRequestException(
          'Only pending recharge orders can be cancelled',
        );
      }
      const reason = body.reason?.trim() || 'Cancelled by tenant';
      const cancelledAt = new Date();
      const updated = await tx.order.update({
        where: { id: order.id },
        data: { status: 'cancelled', cancelledAt },
      });
      const payments = await tx.paymentTransaction.updateMany({
        where: {
          orderId: order.id,
          appId: order.appId,
          tenantId: order.tenantId,
          status: 'pending',
        },
        data: { status: 'cancelled' },
      });
      await tx.auditLog.create({
        data: {
          appId: order.appId,
          tenantId: order.tenantId,
          userId: tenantContext?.userId,
          action: 'billing.recharge.order.cancel',
          resource: 'recharge-order',
          resourceId: order.id,
          before: { status: order.status },
          after: {
            status: updated.status,
            cancelledAt,
            cancelledPendingPayments: payments.count,
            reason,
          } as never,
        },
      });
      return {
        idempotent: false,
        order: this.presentOrder(updated),
        cancelledPendingPayments: payments.count,
      };
    });
  }

  async fulfillInTransaction(
    tx: Prisma.TransactionClient,
    order: RechargeOrderRecord,
    createdBy?: string,
  ) {
    if (order.kind !== 'recharge') {
      throw new BadRequestException('Order is not a recharge order');
    }
    const snapshot = this.parseSnapshot(order.productSnapshot);
    const credit = await this.walletPoints.creditPointsInTransaction(tx, {
      appId: order.appId,
      tenantId: order.tenantId,
      points: snapshot.totalPoints,
      type: 'recharge',
      idempotencyKey: `recharge-order:${order.id}:credit`,
      referenceType: 'recharge_order',
      referenceId: order.id,
      note: `Recharge ${order.orderNo}: ${snapshot.name}`,
      createdBy,
    });
    if (!credit.idempotent) {
      await tx.auditLog.create({
        data: {
          appId: order.appId,
          tenantId: order.tenantId,
          userId: createdBy,
          action: 'billing.recharge.credit',
          resource: 'recharge-order',
          resourceId: order.id,
          after: {
            transactionId: credit.transaction.id,
            points: snapshot.totalPoints,
            balanceBefore: credit.transaction.balanceBefore,
            balanceAfter: credit.transaction.balanceAfter,
          } as never,
        },
      });
    }
    return {
      snapshot,
      walletTransaction: credit.transaction,
      wallet: credit.wallet,
      idempotent: credit.idempotent,
    };
  }

  async reverseRefundInTransaction(
    tx: Prisma.TransactionClient,
    order: RechargeOrderRecord,
    input: { createdBy?: string; reason?: string },
  ) {
    if (order.kind !== 'recharge') {
      throw new BadRequestException('Order is not a recharge order');
    }
    const snapshot = this.parseSnapshot(order.productSnapshot);
    const existing = await tx.rechargeRefundClaim.findUnique({
      where: { orderId: order.id },
    });
    if (existing) {
      return {
        claim: existing,
        walletTransaction: null,
        idempotent: true,
      };
    }

    const reversal = await this.walletPoints.reversePointsInTransaction(tx, {
      appId: order.appId,
      tenantId: order.tenantId,
      points: snapshot.totalPoints,
      idempotencyKey: `recharge-order:${order.id}:refund`,
      referenceType: 'recharge_order',
      referenceId: order.id,
      note: `Recharge refund ${order.orderNo}`,
      createdBy: input.createdBy,
    });
    const settled = reversal.outstandingPoints === 0;
    const claim = await tx.rechargeRefundClaim.create({
      data: {
        appId: order.appId,
        tenantId: order.tenantId,
        orderId: order.id,
        requestedPoints: snapshot.totalPoints,
        recoveredPoints: reversal.recoveredPoints,
        outstandingPoints: reversal.outstandingPoints,
        status: settled ? 'settled' : 'pending',
        settledAt: settled ? new Date() : null,
      },
    });
    await tx.auditLog.create({
      data: {
        appId: order.appId,
        tenantId: order.tenantId,
        userId: input.createdBy,
        action: 'billing.recharge.refund',
        resource: 'recharge-order',
        resourceId: order.id,
        after: {
          claimId: claim.id,
          requestedPoints: snapshot.totalPoints,
          recoveredPoints: reversal.recoveredPoints,
          outstandingPoints: reversal.outstandingPoints,
          status: claim.status,
          walletTransactionId: reversal.transaction?.id ?? null,
          reason: input.reason?.trim() || null,
        } as never,
      },
    });
    return {
      claim,
      walletTransaction: reversal.transaction,
      idempotent: false,
    };
  }

  private requireTenantScope(tenantContext?: TenantContext) {
    if (!tenantContext?.appId || !tenantContext.tenantId) {
      throw new ForbiddenException('Tenant context is required');
    }
    return {
      appId: tenantContext.appId,
      tenantId: tenantContext.tenantId,
    };
  }

  private async ensureTenant(appId: string, tenantId: string) {
    const tenant = await this.prisma.tenant.findFirst({
      where: { id: tenantId, appId, deletedAt: null },
    });
    if (!tenant) throw new NotFoundException('Tenant not found');
    if (tenant.status !== 'active') {
      throw new BadRequestException('Recharge requires an active tenant');
    }
    return tenant;
  }

  private assertTenantAccess(
    order: { appId: string; tenantId: string },
    tenantContext?: TenantContext,
  ) {
    const scope = this.requireTenantScope(tenantContext);
    if (order.appId !== scope.appId || order.tenantId !== scope.tenantId) {
      throw new ForbiddenException('Recharge order is outside tenant context');
    }
  }

  private snapshotPackage(item: {
    id: string;
    name: string;
    amount: Prisma.Decimal;
    currency: string;
    basePoints: number;
    giftRate: Prisma.Decimal;
  }): RechargeProductSnapshot {
    const giftRate = Number(item.giftRate);
    const giftPoints = Math.floor((item.basePoints * giftRate) / 100);
    return {
      version: 1,
      packageId: item.id,
      name: item.name,
      amount: item.amount.toFixed(2),
      currency: item.currency,
      basePoints: item.basePoints,
      giftRate,
      giftPoints,
      totalPoints: item.basePoints + giftPoints,
      capturedAt: new Date().toISOString(),
    };
  }

  private parseSnapshot(value: Prisma.JsonValue | null): RechargeProductSnapshot {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new ConflictException('Recharge order snapshot is invalid');
    }
    const snapshot = value as Record<string, unknown>;
    const basePoints = Number(snapshot.basePoints);
    const giftPoints = Number(snapshot.giftPoints);
    const totalPoints = Number(snapshot.totalPoints);
    if (
      snapshot.version !== 1 ||
      typeof snapshot.packageId !== 'string' ||
      typeof snapshot.name !== 'string' ||
      typeof snapshot.amount !== 'string' ||
      typeof snapshot.currency !== 'string' ||
      !Number.isSafeInteger(basePoints) ||
      basePoints <= 0 ||
      !Number.isSafeInteger(giftPoints) ||
      giftPoints < 0 ||
      !Number.isSafeInteger(totalPoints) ||
      totalPoints !== basePoints + giftPoints
    ) {
      throw new ConflictException('Recharge order snapshot is invalid');
    }
    return {
      version: 1,
      packageId: snapshot.packageId,
      name: snapshot.name,
      amount: snapshot.amount,
      currency: snapshot.currency,
      basePoints,
      giftRate: Number(snapshot.giftRate ?? 0),
      giftPoints,
      totalPoints,
      capturedAt:
        typeof snapshot.capturedAt === 'string'
          ? snapshot.capturedAt
          : new Date(0).toISOString(),
    };
  }

  private presentPackage(item: {
    id: string;
    appId: string;
    name: string;
    amount: Prisma.Decimal;
    currency: string;
    basePoints: number;
    giftRate: Prisma.Decimal;
    enabled: boolean;
    status: string;
    sortOrder: number;
    note: string | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    const giftRate = Number(item.giftRate);
    const giftPoints = Math.floor((item.basePoints * giftRate) / 100);
    return {
      ...item,
      amount: Number(item.amount),
      giftRate,
      giftPoints,
      totalPoints: item.basePoints + giftPoints,
    };
  }

  private presentOrder(order: RechargeOrderRecord) {
    return {
      ...order,
      amount: Number(order.amount),
      productSnapshot: this.parseSnapshot(order.productSnapshot),
    };
  }

  private presentTransaction(transaction: {
    id: string;
    appId: string;
    tenantId: string;
    orderId: string;
    provider: string;
    providerTradeNo: string | null;
    amount: Prisma.Decimal;
    status: string;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: transaction.id,
      appId: transaction.appId,
      tenantId: transaction.tenantId,
      orderId: transaction.orderId,
      provider: transaction.provider,
      providerTradeNo: transaction.providerTradeNo,
      amount: Number(transaction.amount),
      status: transaction.status,
      createdAt: transaction.createdAt,
      updatedAt: transaction.updatedAt,
    };
  }

  private generateOrderNo() {
    return `RCG-${Date.now().toString(36).toUpperCase()}-${randomUUID()
      .replace(/-/g, '')
      .slice(0, 12)
      .toUpperCase()}`;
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
