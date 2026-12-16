import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OrderStatus, Prisma } from '@prisma/client';
import { createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { resolveWhitelistedListSort } from '../../common/list-sort';
import {
  buildPaginatedResponse,
  buildPagination,
  omitUndefined,
} from '../../common/prisma-list';
import { assertAllowedSecretRef } from '../../common/secret-ref-policy';
import {
  assertTenantScopedAccess,
  tenantScopedQuery,
} from '../../common/tenant-scope';
import { TenantContext } from '../../common/types/authenticated-request';
import { WebhookDeliveryService } from '../developer/webhook-delivery.service';
import { WalletPointsService } from '../usage/wallet-points.service';
import { revokeRefundedEntitlements } from './billing-entitlements';
import { PrismaService } from '../prisma/prisma.service';
import {
  BillingOrderStatus,
  BillingSummaryResponse,
  CurrencyAmountBreakdown,
  DailyBillingTrend,
  ExportedOrderRow,
  OrdersExportResponse,
  PaginatedBillingResponse,
} from './billing.types';
import { RechargeCheckoutService } from './recharge-checkout.service';
import {
  AttachPlanFeatureDto,
  BillingSummaryQueryDto,
  CreateFeatureDto,
  CreateOrderDto,
  CreatePlanDto,
  CreateSubscriptionDto,
  CreateTenantOrderDto,
  ExportOrdersDto,
  ListFeaturesDto,
  ListOrdersDto,
  ListPlansDto,
  ListSubscriptionsDto,
  OpenSubscriptionDto,
  PaymentWebhookDto,
  StartOrderPaymentDto,
  UpdateFeatureDto,
  UpdatePlanDto,
} from './dto/billing.dto';

interface BillingScope {
  appId?: string;
  tenantId?: string;
}

interface BillingPeriod {
  from: Date;
  to: Date;
}

const ORDER_LIST_SORT_FIELDS = [
  'createdAt',
  'updatedAt',
  'orderNo',
  'amount',
  'status',
  'paidAt',
  'currency',
] as const;

interface RawOrderAggregate {
  date: string;
  currency: string;
  status: BillingOrderStatus;
  orderCount: number;
  amount: string | number | Prisma.Decimal | null;
}

interface RawUsageAggregate {
  _sum: {
    costAmount: Prisma.Decimal | null;
    chargeAmount: Prisma.Decimal | null;
    quantity: number | null;
  };
  _count: {
    _all: number;
  };
}

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly webhookDelivery: WebhookDeliveryService,
    private readonly config: ConfigService,
    @Optional()
    private readonly walletPoints?: WalletPointsService,
    @Optional()
    private readonly rechargeCheckout?: RechargeCheckoutService,
  ) {}

  async features(query: ListFeaturesDto) {
    const { skip, take } = buildPagination(query);
    const where = omitUndefined({ module: query.module, status: query.status });
    const [items, total] = await Promise.all([
      this.prisma.feature.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.feature.count({ where }),
    ]);
    return buildPaginatedResponse(items, query, total);
  }

  createFeature(body: CreateFeatureDto) {
    return this.prisma.feature.create({ data: body as never });
  }

  async updateFeature(id: string, body: UpdateFeatureDto) {
    await this.ensureFeature(id);
    return this.prisma.feature.update({
      where: { id },
      data: body as never,
    });
  }

  async plans(query: ListPlansDto, tenantContext?: TenantContext) {
    const { skip, take } = buildPagination(query);
    const scope = tenantScopedQuery(query, tenantContext);
    const where = omitUndefined({ appId: scope.appId, status: query.status });
    const [items, total] = await Promise.all([
      this.prisma.plan.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.plan.count({ where }),
    ]);
    return buildPaginatedResponse(items, query, total);
  }

  async createPlan(body: CreatePlanDto, tenantContext?: TenantContext) {
    assertTenantScopedAccess(
      { appId: body.appId, tenantId: undefined },
      tenantContext,
      'Plan is outside tenant context',
    );
    this.assertPlanPricing(
      body.priceMonthly ?? 0,
      body.priceYearly ?? 0,
    );
    return this.prisma.$transaction(async (tx) => {
      if (body.isRecommended) {
        await tx.plan.updateMany({
          where: { appId: body.appId, isRecommended: true },
          data: { isRecommended: false },
        });
      }
      return tx.plan.create({ data: body as never });
    });
  }

  async updatePlan(id: string, body: UpdatePlanDto, tenantContext?: TenantContext) {
    const plan = await this.ensurePlan(id);
    if ('appId' in body) {
      throw new BadRequestException('Plan appId cannot be changed');
    }
    assertTenantScopedAccess(
      { appId: plan.appId, tenantId: undefined },
      tenantContext,
      'Plan is outside tenant context',
    );
    this.assertPlanPricing(
      body.priceMonthly ?? Number(plan.priceMonthly),
      body.priceYearly ?? Number(plan.priceYearly),
    );
    return this.prisma.$transaction(async (tx) => {
      if (body.isRecommended) {
        await tx.plan.updateMany({
          where: {
            appId: plan.appId,
            id: { not: id },
            isRecommended: true,
          },
          data: { isRecommended: false },
        });
      }
      return tx.plan.update({
        where: { id },
        data: body as never,
      });
    });
  }

  async planFeatures(planId: string, tenantContext?: TenantContext) {
    const plan = await this.ensurePlan(planId);
    assertTenantScopedAccess(
      { appId: plan.appId, tenantId: undefined },
      tenantContext,
      'Plan is outside tenant context',
    );
    const planFeatures = await this.prisma.planFeature.findMany({
      where: { planId },
      orderBy: { createdAt: 'asc' },
    });
    const features = await this.prisma.feature.findMany({
      where: { id: { in: planFeatures.map((item) => item.featureId) } },
    });
    const featureById = new Map(features.map((feature) => [feature.id, feature]));
    return planFeatures.map((item) => ({
      ...item,
      feature: featureById.get(item.featureId),
    }));
  }

  async attachFeature(
    planId: string,
    body: AttachPlanFeatureDto,
    tenantContext?: TenantContext,
  ) {
    const plan = await this.ensurePlan(planId);
    assertTenantScopedAccess(
      { appId: plan.appId, tenantId: undefined },
      tenantContext,
      'Plan is outside tenant context',
    );
    await this.ensureFeature(body.featureId);
    return this.prisma.planFeature.upsert({
      where: {
        planId_featureId: {
          planId,
          featureId: body.featureId,
        },
      },
      update: {
        enabled: body.enabled ?? true,
        quotaType: body.quotaType,
        quotaLimit: body.quotaLimit,
        resetCycle: body.resetCycle,
      },
      create: {
        planId,
        featureId: body.featureId,
        enabled: body.enabled ?? true,
        quotaType: body.quotaType,
        quotaLimit: body.quotaLimit,
        resetCycle: body.resetCycle,
      },
    });
  }

  async subscriptions(
    query: ListSubscriptionsDto,
    tenantContext?: TenantContext,
  ): Promise<PaginatedBillingResponse<unknown>> {
    const { page, pageSize, skip, take } = this.pagination(query);
    const scope = this.resolveBillingScope(query, tenantContext);
    const where: Prisma.SubscriptionWhereInput = {
      ...scope,
      status: query.status as never,
      createdAt: this.createdAtFilter(query.from, query.to),
    };
    const [items, total] = await Promise.all([
      this.prisma.subscription.findMany({
        where,
        skip,
        take,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.subscription.count({ where }),
    ]);
    return {
      items,
      page,
      pageSize,
      total,
      hasMore: skip + items.length < total,
    };
  }

  async createSubscription(
    body: CreateSubscriptionDto,
    tenantContext?: TenantContext,
  ) {
    assertTenantScopedAccess(
      body,
      tenantContext,
      'Subscription is outside tenant context',
    );
    const status = body.status ?? 'active';
    if (!['active', 'trialing'].includes(status)) {
      throw new BadRequestException(
        'Subscriptions can only be opened as active or trialing; use lifecycle operations for other states',
      );
    }
    const result = await this.prisma.$transaction((tx) =>
      this.createSubscriptionForPlan(tx, body.tenantId, body.planId, 1, {
        appId: body.appId,
        status,
        startAt: body.startAt,
        endAt: body.endAt,
        autoRenew: body.autoRenew,
      }),
    );
    await this.dispatchSubscriptionOpened(result);
    return result;
  }

  async openSubscription(body: OpenSubscriptionDto, tenantContext?: TenantContext) {
    if (!tenantContext?.isSuperAdmin) {
      const tenant = await this.prisma.tenant.findUnique({
        where: { id: body.tenantId },
      });
      if (!tenant) throw new NotFoundException('Tenant not found');
      assertTenantScopedAccess(
        { appId: tenant.appId, tenantId: tenant.id },
        tenantContext,
        'Subscription is outside tenant context',
      );
    }
    const result = await this.prisma.$transaction((tx) =>
      this.createSubscriptionForPlan(tx, body.tenantId, body.planId, body.months ?? 1),
    );
    await this.dispatchSubscriptionOpened(result);
    return result;
  }

  private async createSubscriptionForPlan(
    tx: Prisma.TransactionClient,
    tenantId: string,
    planId: string,
    months: number,
    overrides: {
      appId?: string;
      status?: string;
      startAt?: Date;
      endAt?: Date;
      autoRenew?: boolean;
    } = {},
  ) {
    const [tenant, plan] = await Promise.all([
      tx.tenant.findUnique({ where: { id: tenantId } }),
      tx.plan.findUnique({ where: { id: planId } }),
    ]);
    if (!tenant) throw new NotFoundException('Tenant not found');
    if (!plan) throw new NotFoundException('Plan not found');
    if (plan.status !== 'active') {
      throw new BadRequestException('Cannot open an inactive plan');
    }
    if (tenant.appId !== plan.appId) {
      throw new BadRequestException('Tenant and plan belong to different apps');
    }
    if (overrides.appId && overrides.appId !== tenant.appId) {
      throw new ForbiddenException('Subscription is outside tenant context');
    }

    const startAt = overrides.startAt ?? new Date();
    const endAt = overrides.endAt ?? this.addMonths(startAt, months);
    if (endAt.getTime() <= startAt.getTime()) {
      throw new BadRequestException(
        'Subscription endAt must be after startAt',
      );
    }
    const planFeatures = await tx.planFeature.findMany({
      where: { planId: plan.id, enabled: true },
    });
    const features = await tx.feature.findMany({
      where: { id: { in: planFeatures.map((item) => item.featureId) } },
    });
    const featureById = new Map(features.map((feature) => [feature.id, feature]));

    const subscription = await tx.subscription.create({
      data: {
        appId: tenant.appId,
        tenantId: tenant.id,
        planId: plan.id,
        status: (overrides.status ?? 'active') as never,
        startAt,
        endAt,
        autoRenew: overrides.autoRenew ?? false,
      },
    });

    const giftCredit =
      Number(plan.giftPoints ?? 0) > 0 && this.walletPoints
        ? await this.walletPoints.creditPointsInTransaction(tx, {
            appId: tenant.appId,
            tenantId: tenant.id,
            points: Number(plan.giftPoints),
            type: 'gift',
            idempotencyKey: `subscription:${subscription.id}:gift`,
            referenceType: 'subscription',
            referenceId: subscription.id,
            note: `Gift points for plan ${plan.name}`,
          })
        : null;

    await tx.tenant.update({
      where: { id: tenant.id },
      data: {
        currentPlanId: plan.id,
        subscriptionStatus:
          overrides.status === 'trialing' ? 'trialing' : 'active',
        expiredAt: endAt,
      },
    });

    const quotaRows: Prisma.QuotaBucketCreateManyInput[] = [];
    for (const item of planFeatures) {
      const feature = featureById.get(item.featureId);
      if (feature && item.quotaLimit !== null) {
        quotaRows.push({
          appId: tenant.appId,
          tenantId: tenant.id,
          featureKey: feature.featureKey,
          metric: item.quotaType ?? 'count',
          periodStart: startAt,
          periodEnd: endAt,
          limit: item.quotaLimit,
          used: 0,
        });
      }
    }
    const quotas = quotaRows.length
      ? await tx.quotaBucket.createMany({ data: quotaRows, skipDuplicates: true })
      : { count: 0 };
    return {
      subscription,
      quotasCreated: quotas.count,
      giftPointsCredited: giftCredit?.transaction.points ?? 0,
    };
  }

  private async dispatchSubscriptionOpened(
    result: Awaited<ReturnType<BillingService['createSubscriptionForPlan']>>,
  ) {
    const { id, appId, tenantId, planId, startAt, endAt } = result.subscription;
    try {
      await this.webhookDelivery.dispatch({
        appId,
        tenantId,
        eventType: 'subscription.opened',
        payload: {
          subscriptionId: id,
          tenantId,
          planId,
          startAt,
          endAt,
          quotasCreated: result.quotasCreated,
          giftPointsCredited: result.giftPointsCredited,
        },
      });
    } catch {
      this.logger.warn(`Could not dispatch subscription.opened for subscription ${id}`);
    }
  }

  async orders(
    query: ListOrdersDto,
    tenantContext?: TenantContext,
  ): Promise<PaginatedBillingResponse<unknown>> {
    const { page, pageSize, skip, take } = this.pagination(query);
    const scope = this.resolveBillingScope(query, tenantContext);
    const where = this.orderWhere(query, scope);
    const orderBy = resolveWhitelistedListSort(
      query,
      ORDER_LIST_SORT_FIELDS,
      { field: 'createdAt', direction: 'desc' },
    ).map(({ field, direction }) => ({ [field]: direction })) as Prisma.OrderOrderByWithRelationInput[];
    const [items, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        skip,
        take,
        orderBy,
      }),
      this.prisma.order.count({ where }),
    ]);
    return {
      items,
      page,
      pageSize,
      total,
      hasMore: skip + items.length < total,
    };
  }

  async summary(
    query: BillingSummaryQueryDto,
    tenantContext?: TenantContext,
  ): Promise<BillingSummaryResponse> {
    const scope = this.resolveBillingScope(query, tenantContext);
    const now = new Date();
    const period = this.resolvePeriod(query.from, query.to, now);
    const expiringBefore = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const [orderRows, subscriptionGroups, expiring7dCount, usage] =
      await Promise.all([
        this.prisma.$queryRaw<RawOrderAggregate[]>(
          this.orderAggregateQuery(scope, period),
        ),
        this.prisma.subscription.groupBy({
          by: ['status'],
          where: scope,
          _count: { _all: true },
        }),
        this.prisma.subscription.count({
          where: {
            ...scope,
            status: { in: ['active', 'trialing'] },
            endAt: { gte: now, lte: expiringBefore },
          },
        }),
        this.prisma.usageLedger.aggregate({
          where: {
            ...scope,
            occurredAt: { gte: period.from, lte: period.to },
          },
          _sum: {
            costAmount: true,
            chargeAmount: true,
            quantity: true,
          },
          _count: { _all: true },
        }),
      ]);

    return this.buildSummary(
      scope,
      period,
      orderRows,
      subscriptionGroups,
      expiring7dCount,
      usage,
    );
  }

  async orderForAdmin(id: string, tenantContext?: TenantContext) {
    const scope = this.resolveBillingScope({}, tenantContext);
    const order = await this.prisma.order.findFirst({
      where: { id, ...scope },
    });
    if (!order) throw new NotFoundException('Order not found');

    const [tenant, plan, paymentTransactions, rechargeRefundClaim] = await Promise.all([
      this.prisma.tenant.findFirst({
        where: { id: order.tenantId, appId: order.appId },
        select: {
          id: true,
          appId: true,
          name: true,
          status: true,
          currentPlanId: true,
          subscriptionStatus: true,
          expiredAt: true,
        },
      }),
      order.planId
        ? this.prisma.plan.findFirst({
            where: { id: order.planId, appId: order.appId },
            select: {
              id: true,
              appId: true,
              name: true,
              status: true,
              priceMonthly: true,
              priceYearly: true,
            },
          })
        : null,
      this.prisma.paymentTransaction.findMany({
        where: { orderId: order.id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      order.kind === 'recharge'
        ? this.prisma.rechargeRefundClaim.findUnique({
            where: { orderId: order.id },
          })
        : null,
    ]);

    return {
      order,
      tenant,
      plan,
      paymentTransactions,
      rechargeRefundClaim,
    };
  }

  async exportOrders(
    query: ExportOrdersDto,
    tenantContext?: TenantContext,
  ): Promise<OrdersExportResponse> {
    const limit = query.limit ?? 5000;
    const scope = this.resolveBillingScope(query, tenantContext);
    const rows = await this.prisma.order.findMany({
      where: this.orderWhere(query, scope),
      take: limit + 1,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const truncated = rows.length > limit;
    const exportedRows: ExportedOrderRow[] = rows.slice(0, limit).map((order) => ({
      id: order.id,
      orderNo: order.orderNo,
      appId: order.appId,
      tenantId: order.tenantId,
      kind: order.kind,
      planId: order.planId,
      rechargePackageId: order.rechargePackageId,
      creditedPoints: this.snapshotTotalPoints(order.productSnapshot),
      amount: Number(order.amount),
      currency: order.currency,
      status: order.status,
      paidAt: order.paidAt?.toISOString() ?? null,
      createdAt: order.createdAt.toISOString(),
    }));
    const csv = this.ordersToCsv(exportedRows);
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    return {
      filename: `orders-${timestamp}.csv`,
      contentType: 'text/csv; charset=utf-8',
      rowCount: exportedRows.length,
      truncated,
      limit,
      csv,
      rows: exportedRows,
    };
  }

  async createOrder(body: CreateOrderDto) {
    await this.ensureOrderScope(body);
    return this.createOrderRecord(
      {
        appId: body.appId,
        tenantId: body.tenantId,
        planId: body.planId,
        amount: body.amount,
        currency: body.currency ?? 'CNY',
      },
      body.orderNo,
    );
  }

  async createTenantOrder(body: CreateTenantOrderDto, tenantContext?: TenantContext) {
    const scope = this.requireTenantScope(tenantContext);
    const [tenant, plan] = await Promise.all([
      this.prisma.tenant.findUnique({ where: { id: scope.tenantId } }),
      this.prisma.plan.findUnique({ where: { id: body.planId } }),
    ]);
    if (!tenant) throw new NotFoundException('Tenant not found');
    if (!plan) throw new NotFoundException('Plan not found');
    if (tenant.appId !== scope.appId || plan.appId !== scope.appId) {
      throw new ForbiddenException('Plan is outside tenant context');
    }
    const amount = Number(plan.priceMonthly ?? 0);
    return this.createOrderRecord(
      {
        appId: scope.appId,
        tenantId: scope.tenantId,
        planId: plan.id,
        amount,
        currency: body.currency ?? 'CNY',
      },
    );
  }

  private async createOrderRecord(
    data: {
      appId: string;
      tenantId: string;
      planId?: string;
      amount: number;
      currency: string;
    },
    requestedOrderNo?: string,
  ) {
    const attempts = requestedOrderNo ? 1 : 5;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const orderNo = requestedOrderNo ?? this.generateOrderNo();
      try {
        return await this.prisma.order.create({
          data: {
            ...data,
            orderNo,
            status: 'pending',
          },
        });
      } catch (error) {
        if (!this.isUniqueConstraintError(error)) throw error;
        if (requestedOrderNo || attempt === attempts - 1) {
          throw new ConflictException('Order number already exists');
        }
      }
    }
    throw new ConflictException('Could not allocate a unique order number');
  }

  async order(id: string) {
    const order = await this.prisma.order.findUnique({ where: { id } });
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  async orderForTenant(id: string, tenantContext?: TenantContext) {
    const order = await this.order(id);
    this.assertOrderTenantAccess(order, tenantContext);
    return order;
  }

  async markOrderPendingPayment(id: string, body: StartOrderPaymentDto) {
    const order = await this.order(id);
    return this.createPendingPaymentTransaction(order, body);
  }

  async markTenantOrderPendingPayment(
    id: string,
    body: StartOrderPaymentDto,
    tenantContext?: TenantContext,
  ) {
    const order = await this.order(id);
    this.assertOrderTenantAccess(order, tenantContext);
    return this.createPendingPaymentTransaction(order, body);
  }

  async handlePaymentWebhook(
    provider: string,
    body: PaymentWebhookDto,
    signature?: string,
  ) {
    await this.assertPaymentSignature(provider, body, signature);
    const result = await this.prisma.$transaction(async (tx) => {
      // Serialize callbacks for the same order before reading payment history.
      const [lockedOrder] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "orders" WHERE "order_no" = ${body.orderNo} FOR UPDATE
      `;
      if (!lockedOrder) throw new NotFoundException('Order not found');
      const order = await tx.order.findUniqueOrThrow({ where: { id: lockedOrder.id } });
      if (Number(order.amount) !== Number(body.amount)) {
        throw new BadRequestException('Payment amount does not match order amount');
      }
      if (body.currency && body.currency !== order.currency) {
        throw new BadRequestException('Payment currency does not match order currency');
      }

      const providerTradeNo = body.providerTradeNo ?? null;
      const providerEventId = body.providerEventId ?? null;
      const existingTransaction = providerEventId
        ? await tx.paymentTransaction.findFirst({
            where: {
              appId: order.appId,
              tenantId: order.tenantId,
              orderId: order.id,
              provider,
              providerEventId,
            },
            orderBy: { createdAt: 'desc' },
          })
        : await tx.paymentTransaction.findFirst({
            where: {
              appId: order.appId,
              tenantId: order.tenantId,
              provider,
              ...(providerTradeNo ? { providerTradeNo } : {}),
              orderId: order.id,
              status: body.status,
            },
            orderBy: { createdAt: 'desc' },
          });
      if (existingTransaction) {
        if (
          providerEventId &&
          existingTransaction.status !== body.status
        ) {
          throw new ConflictException(
            'Payment provider event was already recorded with a different status',
          );
        }
        return {
          idempotent: true,
          order,
          transaction: existingTransaction,
          subscription: null,
          rechargeCredit: null,
          rechargeRefund: null,
          entitlement: null,
        };
      }
      if (
        order.kind === 'recharge' &&
        body.status === 'refunded' &&
        order.status !== 'paid' &&
        order.status !== 'refunded'
      ) {
        throw new BadRequestException(
          'Only paid recharge orders can be refunded',
        );
      }
      let checkoutPayment: Awaited<
        ReturnType<typeof tx.paymentTransaction.findFirst>
      > = null;
      if (order.kind === 'recharge') {
        if (body.status === 'succeeded') {
          checkoutPayment = await tx.paymentTransaction.findFirst({
            where: {
              orderId: order.id,
              appId: order.appId,
              tenantId: order.tenantId,
              provider,
              status: { in: ['pending', 'cancelled', 'expired', 'failed'] },
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          });
        } else if (body.status === 'refunded') {
          checkoutPayment = await tx.paymentTransaction.findFirst({
            where: {
              orderId: order.id,
              appId: order.appId,
              tenantId: order.tenantId,
              provider,
              status: 'succeeded',
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          });
        } else {
          checkoutPayment = await tx.paymentTransaction.findFirst({
            where: {
              orderId: order.id,
              appId: order.appId,
              tenantId: order.tenantId,
              provider,
              status: 'pending',
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          });
        }
        if (!checkoutPayment && body.status === 'failed') {
          checkoutPayment = await tx.paymentTransaction.findFirst({
            where: {
              orderId: order.id,
              appId: order.appId,
              tenantId: order.tenantId,
              provider,
              status: { in: ['succeeded', 'cancelled', 'expired'] },
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          });
        }
        if (!checkoutPayment) {
          throw new BadRequestException(
            'No matching recharge checkout session exists for this provider',
          );
        }
      }

      const checkoutStatusBeforeCallback = checkoutPayment?.status;
      const payload = {
        ...body,
        currency: body.currency ?? order.currency,
        paidAt: body.paidAt?.toISOString(),
      };
      let transaction;
      if (
        checkoutPayment &&
        body.status !== 'refunded' &&
        (checkoutPayment.status === 'pending' ||
          (body.status === 'succeeded' &&
            checkoutPayment.status !== 'succeeded'))
      ) {
        transaction = await tx.paymentTransaction.update({
          where: { id: checkoutPayment.id },
          data: {
            providerTradeNo: providerTradeNo ?? checkoutPayment.providerTradeNo,
            providerEventId,
            amount: order.amount,
            status: body.status,
            rawPayload: payload as never,
          },
        });
      } else {
        transaction = await tx.paymentTransaction.create({
          data: {
            appId: order.appId,
            tenantId: order.tenantId,
            orderId: order.id,
            provider,
            providerTradeNo,
            providerEventId,
            amount: order.amount,
            status: body.status,
            rawPayload: payload as never,
          },
        });
      }

      const lateRechargeSuccess =
        order.kind === 'recharge' &&
        body.status === 'succeeded' &&
        (order.status === 'cancelled' ||
          checkoutStatusBeforeCallback === 'cancelled' ||
          checkoutStatusBeforeCallback === 'expired');
      const status = this.orderStatusAfterPayment(
        order.status,
        body.status,
        order.kind,
      );
      if (status === order.status) {
        return {
          idempotent: false,
          order,
          transaction,
          subscription: null,
          rechargeCredit: null,
          rechargeRefund: null,
          entitlement: null,
        };
      }
      const previousStatus = order.status;

      const updatedOrder = await tx.order.update({
        where: { id: order.id },
        data: {
          status,
          ...(status === 'paid'
            ? {
                paidAt: new Date(),
                ...(order.kind === 'recharge' ? { cancelledAt: null } : {}),
              }
            : {}),
        },
      });
      if (lateRechargeSuccess) {
        await tx.auditLog.create({
          data: {
            appId: order.appId,
            tenantId: order.tenantId,
            userId: order.createdBy ?? null,
            action: 'billing.recharge.late-success',
            resource: 'recharge-order',
            resourceId: order.id,
            before: {
              orderStatus: order.status,
              paymentStatus: checkoutStatusBeforeCallback ?? null,
            },
            after: {
              orderStatus: updatedOrder.status,
              paymentStatus: transaction.status,
              transactionId: transaction.id,
            },
          } as never,
        });
      }
      const rechargeCredit =
        status === 'paid' && order.kind === 'recharge'
          ? await this.requireRechargeCheckout().fulfillInTransaction(
              tx,
              order,
              order.createdBy ?? undefined,
            )
          : null;
      const subscription =
        status === 'paid' && order.kind !== 'recharge' && order.planId
          ? // Checkout currently charges one monthly period. Provider metadata cannot set entitlement length.
            await this.createSubscriptionForPlan(tx, order.tenantId, order.planId, 1)
          : null;
      const rechargeRefund =
        status === 'refunded' &&
        order.kind === 'recharge' &&
        previousStatus === 'paid'
          ? await this.requireRechargeCheckout().reverseRefundInTransaction(
              tx,
              order,
              {
                createdBy: order.createdBy ?? undefined,
                reason: 'Payment provider refund callback',
              },
            )
          : null;
      const entitlement =
        status === 'refunded' && order.kind !== 'recharge'
          ? await revokeRefundedEntitlements(tx, order)
          : null;
      return {
        idempotent: false,
        order: updatedOrder,
        transaction,
        subscription,
        rechargeCredit,
        rechargeRefund,
        entitlement,
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });

    if (result.subscription) await this.dispatchSubscriptionOpened(result.subscription);
    return result;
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

  private resolveBillingScope(
    query: { appId?: string; tenantId?: string },
    tenantContext?: TenantContext,
  ): BillingScope {
    if (tenantContext?.isSuperAdmin) {
      return {
        appId: query.appId,
        tenantId: query.tenantId,
      };
    }
    if (!tenantContext?.appId) {
      throw new ForbiddenException('Tenant context is required');
    }
    if (tenantContext.isPlatform) {
      return {
        appId: tenantContext.appId,
        tenantId: tenantContext.tenantId ?? query.tenantId,
      };
    }
    if (tenantContext.isAppScope) {
      return {
        appId: tenantContext.appId,
        tenantId: query.tenantId,
      };
    }
    if (!tenantContext.tenantId) {
      throw new ForbiddenException('Tenant context is required');
    }
    return {
      appId: tenantContext.appId,
      tenantId: tenantContext.tenantId,
    };
  }

  private resolvePeriod(from?: Date, to?: Date, now = new Date()): BillingPeriod {
    const periodTo = to ?? now;
    const periodFrom = from ?? new Date(periodTo.getTime() - 30 * 24 * 60 * 60 * 1000);
    if (periodFrom > periodTo) {
      throw new BadRequestException('from must be before or equal to to');
    }
    return { from: periodFrom, to: periodTo };
  }

  private createdAtFilter(from?: Date, to?: Date) {
    if (from && to && from > to) {
      throw new BadRequestException('from must be before or equal to to');
    }
    if (!from && !to) return undefined;
    return omitUndefined({ gte: from, lte: to });
  }

  private orderWhere(
    query: {
      status?: string;
      search?: string;
      orderNo?: string;
      from?: Date;
      to?: Date;
    },
    scope: BillingScope,
  ): Prisma.OrderWhereInput {
    const conditions: Prisma.OrderWhereInput[] = [];
    const search = query.search?.trim();
    const orderNo = query.orderNo?.trim();
    if (search) {
      conditions.push({
        OR: [
          { orderNo: { contains: search, mode: 'insensitive' } },
          { id: { contains: search, mode: 'insensitive' } },
        ],
      });
    }
    if (orderNo) {
      conditions.push({
        orderNo: { contains: orderNo, mode: 'insensitive' },
      });
    }
    return {
      ...scope,
      status: query.status as OrderStatus | undefined,
      createdAt: this.createdAtFilter(query.from, query.to),
      ...(conditions.length ? { AND: conditions } : {}),
    };
  }

  private orderAggregateQuery(scope: BillingScope, period: BillingPeriod) {
    const appId = scope.appId ?? null;
    const tenantId = scope.tenantId ?? null;
    return Prisma.sql`
      SELECT
        to_char(
          date_trunc('day', "created_at" AT TIME ZONE 'UTC'),
          'YYYY-MM-DD'
        ) AS "date",
        "currency",
        "status"::text AS "status",
        COUNT(*)::int AS "orderCount",
        COALESCE(SUM("amount"), 0)::text AS "amount"
      FROM "orders"
      WHERE (${appId}::text IS NULL OR "app_id" = ${appId})
        AND (${tenantId}::text IS NULL OR "tenant_id" = ${tenantId})
        AND "created_at" >= ${period.from}
        AND "created_at" <= ${period.to}
      GROUP BY 1, 2, 3
      ORDER BY 1, 2, 3
    `;
  }

  private buildSummary(
    scope: BillingScope,
    period: BillingPeriod,
    orderRows: RawOrderAggregate[],
    subscriptionGroups: Array<{
      status: string;
      _count: { _all: number };
    }>,
    expiring7dCount: number,
    usage: RawUsageAggregate,
  ): BillingSummaryResponse {
    const orderCountsByStatus = {
      paid: 0,
      pending: 0,
      failed: 0,
      refunded: 0,
      cancelled: 0,
      total: 0,
    };
    const byCurrency = new Map<string, CurrencyAmountBreakdown>();
    const daily = new Map<
      string,
      {
        orderCount: number;
        byCurrency: Map<
          string,
          {
            revenueAmount: number;
            refundAmount: number;
            orderCount: number;
          }
        >;
      }
    >();

    for (const row of orderRows) {
      const orderCount = Number(row.orderCount);
      const amount = Number(row.amount ?? 0);
      orderCountsByStatus[row.status] += orderCount;
      orderCountsByStatus.total += orderCount;

      const currency = byCurrency.get(row.currency) ?? this.emptyCurrency(row.currency);
      currency.orderCount += orderCount;
      if (row.status === 'paid') {
        currency.paidAmount += amount;
        currency.paidCount += orderCount;
      } else if (row.status === 'pending') {
        currency.pendingAmount += amount;
        currency.pendingCount += orderCount;
      } else if (row.status === 'failed') {
        currency.failedAmount += amount;
        currency.failedCount += orderCount;
      } else if (row.status === 'refunded') {
        currency.refundedAmount += amount;
        currency.refundedCount += orderCount;
      } else if (row.status === 'cancelled') {
        currency.cancelledAmount += amount;
        currency.cancelledCount += orderCount;
      }
      byCurrency.set(row.currency, currency);

      const day = daily.get(row.date) ?? {
        orderCount: 0,
        byCurrency: new Map(),
      };
      day.orderCount += orderCount;
      const dailyCurrency = day.byCurrency.get(row.currency) ?? {
        revenueAmount: 0,
        refundAmount: 0,
        orderCount: 0,
      };
      dailyCurrency.orderCount += orderCount;
      if (row.status === 'paid') dailyCurrency.revenueAmount += amount;
      if (row.status === 'refunded') dailyCurrency.refundAmount += amount;
      day.byCurrency.set(row.currency, dailyCurrency);
      daily.set(row.date, day);
    }

    const subscriptionCounts = {
      active: 0,
      trialing: 0,
      past_due: 0,
    };
    for (const group of subscriptionGroups) {
      if (group.status in subscriptionCounts) {
        subscriptionCounts[group.status as keyof typeof subscriptionCounts] =
          Number(group._count._all);
      }
    }

    return {
      scope: {
        appId: scope.appId ?? null,
        tenantId: scope.tenantId ?? null,
      },
      period: {
        from: period.from.toISOString(),
        to: period.to.toISOString(),
      },
      cash: {
        totalOrderCount: orderCountsByStatus.total,
        byCurrency: [...byCurrency.values()].sort((left, right) =>
          left.currency.localeCompare(right.currency),
        ),
        orderCountsByStatus,
      },
      subscriptions: {
        activeCount: subscriptionCounts.active,
        trialingCount: subscriptionCounts.trialing,
        pastDueCount: subscriptionCounts.past_due,
        expiring7dCount,
      },
      dailyTrend: this.fillDailyTrend(period, daily),
      usage: {
        costAmount: Number(usage._sum.costAmount ?? 0),
        chargeAmount: Number(usage._sum.chargeAmount ?? 0),
        quantity: Number(usage._sum.quantity ?? 0),
        recordCount: Number(usage._count._all),
      },
    };
  }

  private emptyCurrency(currency: string): CurrencyAmountBreakdown {
    return {
      currency,
      paidAmount: 0,
      pendingAmount: 0,
      failedAmount: 0,
      refundedAmount: 0,
      cancelledAmount: 0,
      paidCount: 0,
      pendingCount: 0,
      failedCount: 0,
      refundedCount: 0,
      cancelledCount: 0,
      orderCount: 0,
    };
  }

  private fillDailyTrend(
    period: BillingPeriod,
    daily: Map<
      string,
      {
        orderCount: number;
        byCurrency: Map<
          string,
          {
            revenueAmount: number;
            refundAmount: number;
            orderCount: number;
          }
        >;
      }
    >,
  ): DailyBillingTrend[] {
    const start = Date.UTC(
      period.from.getUTCFullYear(),
      period.from.getUTCMonth(),
      period.from.getUTCDate(),
    );
    const end = Date.UTC(
      period.to.getUTCFullYear(),
      period.to.getUTCMonth(),
      period.to.getUTCDate(),
    );
    const trend: DailyBillingTrend[] = [];
    for (let cursor = start; cursor <= end; cursor += 24 * 60 * 60 * 1000) {
      const date = new Date(cursor).toISOString().slice(0, 10);
      const entry = daily.get(date);
      trend.push({
        date,
        orderCount: entry?.orderCount ?? 0,
        byCurrency: [...(entry?.byCurrency.entries() ?? [])]
          .map(([currency, amount]) => ({
            currency,
            ...amount,
          }))
          .sort((left, right) => left.currency.localeCompare(right.currency)),
      });
    }
    return trend;
  }

  private ordersToCsv(rows: ExportedOrderRow[]) {
    const header = [
      'orderNo',
      'id',
      'appId',
      'tenantId',
      'kind',
      'planId',
      'rechargePackageId',
      'creditedPoints',
      'amount',
      'currency',
      'status',
      'paidAt',
      'createdAt',
    ];
    const csvRows = rows.map((row) =>
      this.csvRow([
        row.orderNo,
        row.id,
        row.appId,
        row.tenantId,
        row.kind,
        row.planId ?? '',
        row.rechargePackageId ?? '',
        row.creditedPoints ?? '',
        row.amount,
        row.currency,
        row.status,
        row.paidAt ?? '',
        row.createdAt,
      ]),
    );
    return [this.csvRow(header), ...csvRows].join('\r\n') + '\r\n';
  }

  private csvRow(values: unknown[]) {
    return values.map((value) => this.csvCell(value)).join(',');
  }

  private csvCell(value: unknown) {
    const raw = value === null || value === undefined ? '' : String(value);
    const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
    return `"${safe.replace(/"/g, '""')}"`;
  }

  private snapshotTotalPoints(value: Prisma.JsonValue | null) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const totalPoints = Number(
      (value as Record<string, unknown>).totalPoints,
    );
    return Number.isSafeInteger(totalPoints) && totalPoints > 0
      ? totalPoints
      : null;
  }

  private async ensurePlan(id: string) {
    const plan = await this.prisma.plan.findUnique({ where: { id } });
    if (!plan) throw new NotFoundException('Plan not found');
    return plan;
  }

  private async ensureFeature(id: string) {
    const feature = await this.prisma.feature.findUnique({ where: { id } });
    if (!feature) throw new NotFoundException('Feature not found');
    return feature;
  }

  private assertPlanPricing(monthly: number, yearly: number) {
    if (
      !Number.isFinite(monthly) ||
      !Number.isFinite(yearly) ||
      monthly < 0 ||
      yearly < 0
    ) {
      throw new BadRequestException('Plan prices must be non-negative');
    }
    if (yearly > monthly * 12) {
      throw new BadRequestException(
        'Plan yearly price cannot exceed twelve monthly payments',
      );
    }
  }

  private async ensureOrderScope(body: CreateOrderDto) {
    const [tenant, plan] = await Promise.all([
      this.prisma.tenant.findUnique({ where: { id: body.tenantId } }),
      body.planId ? this.prisma.plan.findUnique({ where: { id: body.planId } }) : null,
    ]);
    if (!tenant) throw new NotFoundException('Tenant not found');
    if (tenant.appId !== body.appId) {
      throw new BadRequestException('Tenant belongs to another app');
    }
    if (!body.planId) return;
    if (!plan) throw new NotFoundException('Plan not found');
    if (plan.appId !== body.appId) {
      throw new BadRequestException('Plan belongs to another app');
    }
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

  private assertOrderTenantAccess(
    order: { appId: string; tenantId: string },
    tenantContext?: TenantContext,
  ) {
    if (tenantContext?.isSuperAdmin) {
      return;
    }
    if (tenantContext?.isPlatform) {
      if (
        tenantContext.appId &&
        tenantContext.tenantId &&
        order.appId === tenantContext.appId &&
        order.tenantId === tenantContext.tenantId
      ) {
        return;
      }
      throw new ForbiddenException('Tenant context is required');
    }
    const scope = this.requireTenantScope(tenantContext);
    if (order.appId !== scope.appId || order.tenantId !== scope.tenantId) {
      throw new ForbiddenException('Order is outside tenant context');
    }
  }

  private async createPendingPaymentTransaction(
    order: { id: string; appId: string; tenantId: string; amount: unknown },
    body: StartOrderPaymentDto,
  ) {
    const transaction = await this.prisma.paymentTransaction.create({
      data: {
        appId: order.appId,
        tenantId: order.tenantId,
        orderId: order.id,
        provider: body.provider ?? 'manual',
        amount: order.amount as never,
        status: 'pending',
        rawPayload: body as never,
      },
    });
    return { order, transaction };
  }

  private addMonths(date: Date, months: number) {
    const next = new Date(date);
    next.setMonth(next.getMonth() + months);
    return next;
  }

  private generateOrderNo() {
    const timestamp = Date.now().toString(36).toUpperCase();
    const suffix = randomUUID()
      .replace(/-/g, '')
      .slice(0, 12)
      .toUpperCase();
    return `ORD-${timestamp}-${suffix}`;
  }

  private isUniqueConstraintError(error: unknown) {
    return Boolean(
      error &&
        typeof error === 'object' &&
        'code' in error &&
        (error as { code?: string }).code === 'P2002',
    );
  }

  private orderStatusAfterPayment(
    orderStatus: OrderStatus,
    paymentStatus: PaymentWebhookDto['status'],
    orderKind?: string,
  ): OrderStatus {
    if (
      orderKind === 'recharge' &&
      orderStatus === 'cancelled' &&
      paymentStatus === 'succeeded'
    ) {
      return 'paid';
    }
    if (orderStatus === 'refunded' || orderStatus === 'cancelled') return orderStatus;
    if (paymentStatus === 'refunded') return 'refunded';
    if (orderStatus === 'paid' || paymentStatus === 'succeeded') return 'paid';
    return 'failed';
  }

  private async assertPaymentSignature(
    provider: string,
    body: PaymentWebhookDto,
    signature?: string,
  ) {
    const orderDelegate = this.prisma.order as unknown as
      | {
          findUnique?: (args: {
            where: { orderNo: string };
            select: { appId: true; kind: true };
          }) => Promise<{ appId: string; kind: string } | null>;
        }
      | undefined;
    const channelDelegate = this.prisma.paymentChannel as unknown as
      | {
          findFirst?: (args: {
            where: { appId: string; provider: string };
            select: { secretRef: true; enabled: true };
          }) => Promise<{ secretRef: string | null; enabled: boolean } | null>;
        }
      | undefined;
    const order = orderDelegate?.findUnique
      ? await orderDelegate.findUnique({
          where: { orderNo: body.orderNo },
          select: { appId: true, kind: true },
        })
      : null;
    const channel =
      order && channelDelegate?.findFirst
        ? await channelDelegate.findFirst({
            where: { appId: order.appId, provider },
            select: { secretRef: true, enabled: true },
          })
        : null;
    if (channel && !channel.enabled) {
      throw new ForbiddenException('Payment channel is disabled');
    }
    const channelSecretRef = channel?.secretRef
      ? assertAllowedSecretRef(channel.secretRef, 'payment')
      : undefined;
    const channelSecret = channelSecretRef
      ? this.config.get<string>(channelSecretRef)
      : undefined;
    const secret = channel?.secretRef
      ? channelSecret
      : this.paymentWebhookSecret(provider);
    if (!secret) {
      if (
        this.config.get<string>('NODE_ENV') === 'production' ||
        order?.kind === 'recharge'
      ) {
        throw new ForbiddenException('Payment webhook is not configured');
      }
      return;
    }
    if (!signature) throw new ForbiddenException('Missing payment signature');
    const expected = createHmac('sha256', secret)
      .update(this.paymentSignaturePayload(provider, body))
      .digest('hex');
    const actual = signature.startsWith('sha256=')
      ? signature.slice('sha256='.length)
      : signature;
    if (!/^[0-9a-f]{64}$/i.test(actual)) {
      throw new ForbiddenException('Invalid payment signature');
    }
    const expectedBuffer = Buffer.from(expected, 'hex');
    const actualBuffer = Buffer.from(actual, 'hex');
    if (
      expectedBuffer.length !== actualBuffer.length ||
      !timingSafeEqual(expectedBuffer, actualBuffer)
    ) {
      throw new ForbiddenException('Invalid payment signature');
    }
  }

  private paymentWebhookSecret(provider: string) {
    const normalized = provider.toUpperCase().replace(/[^A-Z0-9]/g, '_');
    const providerSecret = this.config.get<string>(`PAYMENT_${normalized}_WEBHOOK_SECRET`);
    if (providerSecret?.trim()) return providerSecret;
    const defaultSecret = this.config.get<string>('PAYMENT_WEBHOOK_SECRET');
    return defaultSecret?.trim() ? defaultSecret : undefined;
  }

  private paymentSignaturePayload(provider: string, body: PaymentWebhookDto) {
    return [
      provider,
      body.orderNo,
      body.providerTradeNo ?? '',
      body.status,
      Number(body.amount).toFixed(2),
      body.currency ?? '',
      body.providerEventId ?? '',
    ].join(':');
  }

  private requireRechargeCheckout() {
    if (!this.rechargeCheckout) {
      throw new ConflictException('Recharge checkout service is unavailable');
    }
    return this.rechargeCheckout;
  }
}
