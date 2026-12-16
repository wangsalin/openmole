import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { buildPagination, omitUndefined } from '../../common/prisma-list';
import {
  assertAllowedSecretRef,
  isAllowedSecretRef,
} from '../../common/secret-ref-policy';
import {
  assertTenantScopedAccess,
  tenantScopedQuery,
} from '../../common/tenant-scope';
import { TenantContext } from '../../common/types/authenticated-request';
import { WebhookDeliveryService } from '../developer/webhook-delivery.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreatePaymentChannelDto,
  ListPaymentChannelsDto,
  RefundOrderDto,
  RenewSubscriptionDto,
  UpdatePaymentChannelDto,
} from './dto/billing.dto';
import { revokeRefundedEntitlements } from './billing-entitlements';
import { RechargeCheckoutService } from './recharge-checkout.service';

const SENSITIVE_CONFIG_KEY =
  /(^|_)(secret|password|passwd|token|privatekey|private_key|apikey|api_key|clientsecret|client_secret|signingkey|signing_key|webhookkey|webhook_key)($|_)/i;

const PROVIDER_REQUIRED_CONFIG: Record<string, string[]> = {
  stripe: ['publishableKey'],
  wechat: ['merchantId', 'appId'],
  alipay: ['merchantId', 'appId'],
  offline: ['accountName'],
  custom: [],
};

@Injectable()
export class PaymentOperationsService {
  private readonly logger = new Logger(PaymentOperationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly webhookDelivery: WebhookDeliveryService,
    private readonly rechargeCheckout?: RechargeCheckoutService,
  ) {}

  async paymentChannels(
    query: ListPaymentChannelsDto,
    tenantContext?: TenantContext,
  ) {
    const { page, pageSize, skip, take } = this.pagination(query);
    const scope = tenantScopedQuery(query, tenantContext);
    const where: Prisma.PaymentChannelWhereInput = omitUndefined({
      appId: scope.appId,
      provider: query.provider,
      mode: query.mode,
      enabled: query.enabled,
    });
    const [items, total] = await Promise.all([
      this.prisma.paymentChannel.findMany({
        where,
        skip,
        take,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.paymentChannel.count({ where }),
    ]);
    return {
      items: items.map((item) => this.presentPaymentChannel(item)),
      page,
      pageSize,
      total,
      hasMore: skip + items.length < total,
    };
  }

  async paymentChannel(id: string, tenantContext?: TenantContext) {
    const channel = await this.findPaymentChannel(id, tenantContext);
    return this.presentPaymentChannel(channel);
  }

  async createPaymentChannel(
    body: CreatePaymentChannelDto,
    tenantContext?: TenantContext,
  ) {
    assertTenantScopedAccess(
      { appId: body.appId, tenantId: undefined },
      tenantContext,
      'Payment channel is outside tenant context',
    );
    const secretRef = assertAllowedSecretRef(body.secretRef, 'payment');
    const app = await this.prisma.app.findUnique({ where: { id: body.appId } });
    if (!app || app.status !== 'active') {
      throw new NotFoundException('Active app not found');
    }
    if (!body.displayName.trim()) {
      throw new BadRequestException('Payment channel display name is required');
    }
    this.assertConfigHasNoSecrets(body.config);
    const existing = await this.prisma.paymentChannel.findUnique({
      where: {
        appId_provider: {
          appId: body.appId,
          provider: body.provider,
        },
      },
    });
    if (existing) {
      throw new ConflictException(
        `Payment provider ${body.provider} is already configured for this app`,
      );
    }
    const webhookPath =
      body.webhookPath?.trim() || `/payment/webhook/${body.provider}`;
    this.assertWebhookPath(webhookPath);
    const channel = await this.prisma.paymentChannel.create({
      data: {
        appId: body.appId,
        provider: body.provider,
        displayName: body.displayName.trim(),
        enabled: body.enabled ?? false,
        mode: body.mode ?? 'sandbox',
        config: (body.config ?? {}) as never,
        secretRef: secretRef ?? null,
        webhookPath,
      },
    });
    await this.writeChannelAudit(
      'billing.payment_channel.create',
      channel,
      tenantContext,
      null,
      this.presentPaymentChannel(channel),
    );
    return this.presentPaymentChannel(channel);
  }

  async updatePaymentChannel(
    id: string,
    body: UpdatePaymentChannelDto,
    tenantContext?: TenantContext,
  ) {
    const secretRef =
      body.secretRef === undefined
        ? undefined
        : (assertAllowedSecretRef(body.secretRef, 'payment') ?? null);
    const current = await this.findPaymentChannel(id, tenantContext);
    if (body.displayName !== undefined && !body.displayName.trim()) {
      throw new BadRequestException('Payment channel display name is required');
    }
    this.assertConfigHasNoSecrets(body.config);
    if (body.webhookPath) this.assertWebhookPath(body.webhookPath);
    const channel = await this.prisma.paymentChannel.update({
      where: { id: current.id },
      data: omitUndefined({
        displayName: body.displayName?.trim(),
        enabled: body.enabled,
        mode: body.mode,
        config: body.config as never,
        secretRef,
        webhookPath: body.webhookPath?.trim(),
      }),
    });
    await this.writeChannelAudit(
      'billing.payment_channel.update',
      channel,
      tenantContext,
      this.presentPaymentChannel(current),
      this.presentPaymentChannel(channel),
    );
    return this.presentPaymentChannel(channel);
  }

  async checkPaymentChannel(id: string, tenantContext?: TenantContext) {
    const current = await this.findPaymentChannel(id, tenantContext);
    const completeness = this.paymentChannelCompleteness(current);
    const status = completeness.complete ? 'complete' : 'incomplete';
    const message = completeness.complete
      ? 'Payment channel configuration is complete'
      : `Missing configuration: ${completeness.missingFields.join(', ')}`;
    const channel = await this.prisma.paymentChannel.update({
      where: { id: current.id },
      data: {
        lastCheckedAt: new Date(),
        lastCheckStatus: status,
        lastCheckMessage: message,
      },
    });
    await this.writeChannelAudit(
      'billing.payment_channel.check',
      channel,
      tenantContext,
      {
        lastCheckedAt: current.lastCheckedAt,
        lastCheckStatus: current.lastCheckStatus,
      },
      {
        lastCheckedAt: channel.lastCheckedAt,
        lastCheckStatus: channel.lastCheckStatus,
        completeness,
      },
    );
    return this.presentPaymentChannel(channel);
  }

  async refundOrder(
    id: string,
    body: RefundOrderDto,
    tenantContext?: TenantContext,
  ) {
    const result = await this.prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "orders" WHERE "id" = ${id} FOR UPDATE
      `;
      if (!locked) throw new NotFoundException('Order not found');
      const order = await tx.order.findUnique({ where: { id: locked.id } });
      if (!order) throw new NotFoundException('Order not found');
      assertTenantScopedAccess(order, tenantContext, 'Order is outside tenant context');

      const existingRefund = await tx.paymentTransaction.findFirst({
        where: { orderId: order.id, status: 'refunded' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      if (order.status === 'refunded') {
        return {
          idempotent: true,
          order,
          transaction: existingRefund,
          rechargeRefund: null,
          entitlement: {
            subscriptionId: null,
            quotasClosed: 0,
          },
        };
      }
      if (order.status !== 'paid') {
        throw new BadRequestException('Only paid orders can be refunded');
      }

      const transaction = await tx.paymentTransaction.create({
        data: {
          appId: order.appId,
          tenantId: order.tenantId,
          orderId: order.id,
          provider: body.provider?.trim() || 'manual',
          providerTradeNo: body.providerTradeNo?.trim() || null,
          amount: order.amount,
          status: 'refunded',
          rawPayload: {
            operation: 'manual_refund',
            reason: body.reason.trim(),
          },
        },
      });
      const updatedOrder = await tx.order.update({
        where: { id: order.id },
        data: { status: 'refunded' },
      });
      const rechargeRefund =
        order.kind === 'recharge'
          ? await this.requireRechargeCheckout().reverseRefundInTransaction(
              tx,
              order,
              {
                createdBy: tenantContext?.userId,
                reason: body.reason.trim(),
              },
            )
          : null;
      const entitlement =
        order.kind === 'recharge'
          ? { subscriptionId: null, quotasClosed: 0 }
          : await revokeRefundedEntitlements(tx, order);
      await tx.auditLog.create({
        data: {
          appId: order.appId,
          tenantId: order.tenantId,
          userId: tenantContext?.userId,
          action: 'billing.order.refund',
          resource: 'order',
          resourceId: order.id,
          before: { status: order.status },
          after: {
            status: updatedOrder.status,
            transactionId: transaction.id,
            reason: body.reason.trim(),
            subscriptionId: entitlement.subscriptionId,
            quotasClosed: entitlement.quotasClosed,
            rechargeRefundClaimId: rechargeRefund?.claim.id ?? null,
            rechargeRecoveredPoints:
              rechargeRefund?.claim.recoveredPoints ?? null,
            rechargeOutstandingPoints:
              rechargeRefund?.claim.outstandingPoints ?? null,
          },
        },
      });
      return {
        idempotent: false,
        order: updatedOrder,
        transaction,
        rechargeRefund,
        entitlement,
      };
    });
    if (result.entitlement.subscriptionId) {
      try {
        await this.webhookDelivery.dispatch({
          appId: result.order.appId,
          tenantId: result.order.tenantId,
          eventType: 'subscription.refunded',
          payload: {
            orderId: result.order.id,
            subscriptionId: result.entitlement.subscriptionId,
            quotasClosed: result.entitlement.quotasClosed,
          },
        });
      } catch {
        this.logger.warn(
          `Could not dispatch subscription.refunded for order ${result.order.id}`,
        );
      }
    }
    return result;
  }

  async renewSubscription(
    id: string,
    body: RenewSubscriptionDto,
    tenantContext?: TenantContext,
  ) {
    const months = body.months ?? 1;
    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "subscriptions" WHERE "id" = ${id} FOR UPDATE
      `;
      if (!locked) throw new NotFoundException('Subscription not found');
      const subscription = await tx.subscription.findUnique({
        where: { id: locked.id },
      });
      if (!subscription) throw new NotFoundException('Subscription not found');
      assertTenantScopedAccess(
        subscription,
        tenantContext,
        'Subscription is outside tenant context',
      );

      const existingRenewal = await tx.subscriptionRenewal.findUnique({
        where: {
          subscriptionId_idempotencyKey: {
            subscriptionId: subscription.id,
            idempotencyKey: body.idempotencyKey,
          },
        },
      });
      if (existingRenewal) {
        return {
          idempotent: true,
          subscription,
          renewal: existingRenewal,
          quotasCreated: existingRenewal.quotasCreated,
        };
      }

      const [tenant, plan] = await Promise.all([
        tx.tenant.findUnique({ where: { id: subscription.tenantId } }),
        tx.plan.findUnique({ where: { id: subscription.planId } }),
      ]);
      if (!tenant) throw new NotFoundException('Tenant not found');
      if (!plan) throw new NotFoundException('Plan not found');
      if (
        tenant.appId !== subscription.appId ||
        plan.appId !== subscription.appId
      ) {
        throw new BadRequestException(
          'Subscription, tenant, and plan belong to different apps',
        );
      }
      if (plan.status !== 'active') {
        throw new BadRequestException('Cannot renew with an inactive plan');
      }

      const periodStart =
        subscription.endAt.getTime() > now.getTime()
          ? subscription.endAt
          : now;
      const newEndAt = this.addMonths(periodStart, months);
      const updatedSubscription = await tx.subscription.update({
        where: { id: subscription.id },
        data: {
          status: 'active',
          startAt: subscription.startAt,
          endAt: newEndAt,
        },
      });
      await tx.tenant.update({
        where: { id: tenant.id },
        data: {
          currentPlanId: plan.id,
          subscriptionStatus: 'active',
          expiredAt: newEndAt,
        },
      });

      const planFeatures = await tx.planFeature.findMany({
        where: { planId: plan.id, enabled: true },
      });
      const features = await tx.feature.findMany({
        where: { id: { in: planFeatures.map((item) => item.featureId) } },
      });
      const featureById = new Map(
        features.map((feature) => [feature.id, feature]),
      );
      const quotaRows: Prisma.QuotaBucketCreateManyInput[] = [];
      for (const item of planFeatures) {
        const feature = featureById.get(item.featureId);
        if (!feature || item.quotaLimit === null) continue;
        quotaRows.push({
          appId: subscription.appId,
          tenantId: subscription.tenantId,
          featureKey: feature.featureKey,
          metric: item.quotaType ?? 'count',
          periodStart,
          periodEnd: newEndAt,
          limit: item.quotaLimit,
          used: 0,
        });
      }
      const quotas = quotaRows.length
        ? await tx.quotaBucket.createMany({
            data: quotaRows,
            skipDuplicates: true,
          })
        : { count: 0 };
      const renewal = await tx.subscriptionRenewal.create({
        data: {
          appId: subscription.appId,
          tenantId: subscription.tenantId,
          subscriptionId: subscription.id,
          idempotencyKey: body.idempotencyKey,
          months,
          previousEndAt: subscription.endAt,
          newEndAt,
          quotasCreated: quotas.count,
        },
      });
      await tx.auditLog.create({
        data: {
          appId: subscription.appId,
          tenantId: subscription.tenantId,
          userId: tenantContext?.userId,
          action: 'billing.subscription.renew',
          resource: 'subscription',
          resourceId: subscription.id,
          before: {
            status: subscription.status,
            endAt: subscription.endAt,
          },
          after: {
            status: updatedSubscription.status,
            endAt: newEndAt,
            renewalId: renewal.id,
            quotasCreated: quotas.count,
          },
        },
      });
      return {
        idempotent: false,
        subscription: updatedSubscription,
        renewal,
        quotasCreated: quotas.count,
      };
    });

    if (!result.idempotent) {
      try {
        await this.webhookDelivery.dispatch({
          appId: result.subscription.appId,
          tenantId: result.subscription.tenantId,
          eventType: 'subscription.renewed',
          payload: {
            subscriptionId: result.subscription.id,
            planId: result.subscription.planId,
            startAt: result.subscription.startAt,
            endAt: result.subscription.endAt,
            months,
            quotasCreated: result.quotasCreated,
          },
        });
      } catch {
        this.logger.warn(
          `Could not dispatch subscription.renewed for ${result.subscription.id}`,
        );
      }
    }
    return result;
  }

  async updateAutoRenew(
    id: string,
    enabled: boolean,
    tenantContext?: TenantContext,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const scope = tenantScopedQuery({}, tenantContext);
      const subscription = await tx.subscription.findFirst({
        where: {
          id,
          appId: scope.appId,
          tenantId: scope.tenantId ?? undefined,
        },
      });
      if (!subscription) throw new NotFoundException('Subscription not found');
      assertTenantScopedAccess(
        subscription,
        tenantContext,
        'Subscription is outside tenant context',
      );
      const updated = await tx.subscription.update({
        where: { id: subscription.id },
        data: { autoRenew: enabled },
      });
      await tx.auditLog.create({
        data: {
          appId: subscription.appId,
          tenantId: subscription.tenantId,
          userId: tenantContext?.userId,
          action: 'billing.subscription.auto_renew',
          resource: 'subscription',
          resourceId: subscription.id,
          before: { autoRenew: subscription.autoRenew },
          after: { autoRenew: enabled },
        },
      });
      return updated;
    });
  }

  private async findPaymentChannel(
    id: string,
    tenantContext?: TenantContext,
  ) {
    const scope = tenantScopedQuery({}, tenantContext);
    const channel = await this.prisma.paymentChannel.findFirst({
      where: { id, appId: scope.appId },
    });
    if (!channel) throw new NotFoundException('Payment channel not found');
    assertTenantScopedAccess(
      { appId: channel.appId, tenantId: undefined },
      tenantContext,
      'Payment channel is outside tenant context',
    );
    return channel;
  }

  private presentPaymentChannel(
    channel: Prisma.PaymentChannelGetPayload<Record<string, never>>,
  ) {
    const allowedSecretRef = isAllowedSecretRef(channel.secretRef, 'payment')
      ? channel.secretRef?.trim()
      : undefined;
    const secretConfigured =
      channel.provider === 'offline'
        ? true
        : Boolean(allowedSecretRef && this.config.get<string>(allowedSecretRef));
    return {
      ...channel,
      config: this.sanitizeConfig(channel.config),
      secretRef: channel.secretRef,
      secretConfigured,
      completeness: this.paymentChannelCompleteness(channel),
    };
  }

  private paymentChannelCompleteness(
    channel: Pick<
      Prisma.PaymentChannelGetPayload<Record<string, never>>,
      'provider' | 'config' | 'secretRef' | 'webhookPath'
    >,
  ) {
    const missingFields: string[] = [];
    if (!channel.webhookPath?.trim()) missingFields.push('webhookPath');
    if (channel.provider !== 'offline') {
      const secretRef = isAllowedSecretRef(channel.secretRef, 'payment')
        ? channel.secretRef?.trim()
        : undefined;
      if (!secretRef) {
        missingFields.push('secretRef');
      } else if (!this.config.get<string>(secretRef)) {
        missingFields.push('secretRefValue');
      }
    }
    const config = this.configObject(channel.config);
    for (const field of PROVIDER_REQUIRED_CONFIG[channel.provider] ?? []) {
      const value = config[field];
      if (
        value === undefined ||
        value === null ||
        (typeof value === 'string' && !value.trim())
      ) {
        missingFields.push(`config.${field}`);
      }
    }
    return {
      complete: missingFields.length === 0,
      missingFields,
    };
  }

  private sanitizeConfig(config: Prisma.JsonValue | null) {
    const value = this.sanitizeJson(config);
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value
      : {};
  }

  private sanitizeJson(value: Prisma.JsonValue | null): unknown {
    if (value === null) return null;
    if (Array.isArray(value)) return value.map((item) => this.sanitizeJson(item));
    if (typeof value !== 'object') return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        SENSITIVE_CONFIG_KEY.test(key)
          ? '[REDACTED]'
          : this.sanitizeJson(item as Prisma.JsonValue),
      ]),
    );
  }

  private configObject(config: Prisma.JsonValue | null) {
    return config && typeof config === 'object' && !Array.isArray(config)
      ? (config as Record<string, unknown>)
      : {};
  }

  private assertConfigHasNoSecrets(config?: Record<string, unknown>) {
    if (!config) return;
    if (JSON.stringify(config).length > 16_384) {
      throw new BadRequestException('Payment channel config is too large');
    }
    const sensitivePaths: string[] = [];
    const walk = (value: unknown, path: string) => {
      if (Array.isArray(value)) {
        value.forEach((item, index) => walk(item, `${path}[${index}]`));
        return;
      }
      if (!value || typeof value !== 'object') return;
      for (const [key, item] of Object.entries(value)) {
        const nextPath = path ? `${path}.${key}` : key;
        if (SENSITIVE_CONFIG_KEY.test(key)) {
          sensitivePaths.push(nextPath);
        } else {
          walk(item, nextPath);
        }
      }
    };
    walk(config, '');
    if (sensitivePaths.length) {
      throw new BadRequestException(
        `Secrets must use secretRef, not config: ${sensitivePaths.join(', ')}`,
      );
    }
  }

  private assertWebhookPath(path: string) {
    if (!path.startsWith('/payment/webhook/')) {
      throw new BadRequestException(
        'webhookPath must start with /payment/webhook/',
      );
    }
  }

  private async writeChannelAudit(
    action: string,
    channel: { id: string; appId: string },
    tenantContext: TenantContext | undefined,
    before: unknown,
    after: unknown,
  ) {
    await this.prisma.auditLog?.create({
      data: {
        appId: channel.appId,
        tenantId: null,
        userId: tenantContext?.userId,
        action,
        resource: 'payment-channel',
        resourceId: channel.id,
        before: before as never,
        after: after as never,
      },
    });
  }

  private pagination(query: { page?: number; pageSize?: number }) {
    const { skip, take } = buildPagination(query);
    return {
      page: query.page ?? 1,
      pageSize: query.pageSize ?? 20,
      skip,
      take,
    };
  }

  private addMonths(date: Date, months: number) {
    const next = new Date(date);
    next.setUTCMonth(next.getUTCMonth() + months);
    return next;
  }

  private requireRechargeCheckout() {
    if (!this.rechargeCheckout) {
      throw new ConflictException('Recharge checkout service is unavailable');
    }
    return this.rechargeCheckout;
  }
}
